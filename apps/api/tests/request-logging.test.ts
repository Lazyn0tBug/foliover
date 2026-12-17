import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import { Hono } from 'hono';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { onLogEvent, type LogRecord } from '../../../packages/infrastructure/src/logger.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { createApiApp } from '../src/app.ts';
import {
  acceptTraceId,
  type AppEnv,
  reportStreamError,
  sendError,
  traceMiddleware,
} from '../src/middleware.ts';

const BASE = 'http://localhost:3000/api/v1';
const SAME_ORIGIN = { Host: 'localhost:3000', Origin: 'http://localhost:3000' };

/** 收集一段操作期间记下的日志事件。 */
async function capture(fn: () => Promise<unknown>): Promise<LogRecord[]> {
  const got: LogRecord[] = [];
  const off = onLogEvent((r) => got.push(r));
  try {
    await fn();
  } finally {
    off();
  }
  return got;
}

function login(app: Hono<any>, username: string, password: string) {
  return app.request(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { ...SAME_ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
}

describe('请求与安全事件日志', () => {
  let tmpDir: string;
  let repos: RepositoryContext;
  let app: ReturnType<typeof createApiApp>;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-logging-test-'));
    repos = await createRepositoryContext({
      driver: 'sqlite',
      dbPath: path.join(tmpDir, 'test.sqlite'),
    });
    app = createApiApp(repos);
  });

  afterAll(async () => {
    await repos.maintenance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('追踪号：合法的沿用，过长或含特殊字符的重新生成', () => {
    expect(acceptTraceId('abc-123_DEF.456')).toBe('abc-123_DEF.456');
    for (const bad of [undefined, '', 'short', 'x'.repeat(65), 'has space here', 'a\nforged=1x']) {
      const id = acceptTraceId(bad);
      expect(id).not.toBe(bad);
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  test('登录失败、账号不存在记 warn auth.login_failed，不记录输入的账号与密码；成功记 info', async () => {
    const records = await capture(async () => {
      expect((await login(app, 'no-such-user', 'whatever')).status).toBe(401);
      expect((await login(app, 'admin', 'wrong-password')).status).toBe(401);
      expect((await login(app, 'admin', 'Foliover@2026')).status).toBe(200);
    });
    const failed = records.filter((r) => r.event === 'auth.login_failed');
    expect(failed.map((r) => r.fields.reason)).toEqual(['unknown_account', 'wrong_password']);
    expect(failed.every((r) => r.level === 'warn')).toBe(true);
    expect(failed[1].fields.attempts).toBe(1);
    expect(typeof failed[1].fields.userId).toBe('string');
    const text = JSON.stringify(records);
    expect(text).not.toContain('no-such-user');
    expect(text).not.toContain('wrong-password');

    const ok = records.find((r) => r.event === 'auth.login_succeeded');
    expect(ok?.level).toBe('info');

    // 每个请求一条 http.request（info），带接口模板、状态码、错误码与耗时
    const requests = records.filter((r) => r.event === 'http.request');
    expect(requests).toHaveLength(3);
    expect(requests.every((r) => r.level === 'info')).toBe(true);
    expect(requests[0].fields).toMatchObject({
      method: 'POST',
      route: '/api/v1/auth/login',
      status: 401,
      code: 'UNAUTHORIZED',
    });
    expect(requests[2].fields).toMatchObject({ status: 200, code: null });
    expect(typeof requests[2].fields.durationMs).toBe('number');
  });

  test('来源校验拦截记 warn security.forbidden', async () => {
    const records = await capture(async () => {
      const res = await app.request(`${BASE}/auth/login`, {
        method: 'POST',
        headers: {
          Host: 'localhost:3000',
          Origin: 'https://evil.example.com',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ username: 'admin', password: 'x' }),
      });
      expect(res.status).toBe(403);
    });
    const forbidden = records.find((r) => r.event === 'security.forbidden');
    expect(forbidden?.level).toBe('warn');
    expect(String(forbidden?.fields.reason)).toContain('Origin');
  });

  test('未预期的异常记 error http.unhandled_error（带异常对象），响应只给通用提示与追踪号', async () => {
    const mini = new Hono<AppEnv>().basePath('/api/v1');
    mini.use('*', traceMiddleware);
    mini.onError((err, c) => sendError(c, err));
    mini.get('/boom/:id', () => {
      throw new TypeError('database exploded');
    });
    mini.get('/stream', (c) => c.text(reportStreamError(c, new Error('stream broke'), '失败了')));
    mini.get('/stream-domain', (c) =>
      c.text(reportStreamError(c, new DomainError('NOT_FOUND', '评审不存在'), '失败了')),
    );
    // 与生产一致：外层 root 挂载接口 app，后面还有 /api/* 兜底 404（method ALL），不能被当成接口模板
    const root = new Hono();
    root.route('/', mini);
    root.all('/api/*', (c) => c.json({ code: 'NOT_FOUND' }, 404));

    let res!: Response;
    const records = await capture(async () => {
      res = await root.request(`${BASE}/boom/42`, { headers: { 'x-trace-id': 'trace-boom-0001' } });
    });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { code: string; message: string; traceId: string };
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(body.message).not.toContain('database exploded');
    expect(body.traceId).toBe('trace-boom-0001');

    const unhandled = records.find((r) => r.event === 'http.unhandled_error');
    expect(unhandled?.level).toBe('error');
    expect((unhandled!.fields.err as Error).message).toBe('database exploded');
    expect(unhandled?.fields.route).toBe('/api/v1/boom/:id');
    const request = records.find((r) => r.event === 'http.request');
    expect(request?.level).toBe('info');
    expect(request?.fields).toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });
    // 一次失败只有一条 error
    expect(records.filter((r) => r.level === 'error')).toHaveLength(1);

    // 没有命中接口的路径：接口模板退回实际路径
    const missRecords = await capture(async () => {
      expect((await mini.request(`${BASE}/nope`)).status).toBe(404);
    });
    expect(missRecords.find((r) => r.event === 'http.request')?.fields.route).toBe('/api/v1/nope');

    const streamRecords = await capture(async () => {
      expect(await (await mini.request(`${BASE}/stream`)).text()).toBe('stream broke');
      expect(await (await mini.request(`${BASE}/stream-domain`)).text()).toBe('评审不存在');
    });
    const streamFailed = streamRecords.filter((r) => r.event === 'http.stream_failed');
    expect(streamFailed.map((r) => r.level)).toEqual(['error', 'warn']);
    expect(streamFailed[1].fields.code).toBe('NOT_FOUND');
  });
});
