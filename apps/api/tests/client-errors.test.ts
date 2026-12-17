import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { onLogEvent, type LogRecord } from '../../../packages/infrastructure/src/logger.ts';
import { createTestRepositoryContext } from '../../../packages/infrastructure/tests/support/test-repos.ts';
import { createApiApp } from '../src/app.ts';
import { createRateLimiter } from '../src/rate-limit.ts';
import { CLIENT_ERROR_RATE_LIMIT } from '../src/routes-client-errors.ts';

const BASE = 'http://localhost:3000/api/v1';
const SAME_ORIGIN = { Host: 'localhost:3000', Origin: 'http://localhost:3000' };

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

describe('前端错误回报接口 POST /client-errors', () => {
  let tmpDir: string;
  let repos: RepositoryContext;
  let app: ReturnType<typeof createApiApp>;

  const post = (body: unknown, headers: Record<string, string> = {}) =>
    app.request(`${BASE}/client-errors`, {
      method: 'POST',
      headers: { ...SAME_ORIGIN, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-client-errors-test-'));
    repos = await createTestRepositoryContext(path.join(tmpDir, 'test.sqlite'));
    app = createApiApp(repos);
  });

  afterAll(async () => {
    await repos.maintenance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('未登录也能回报；日志的 traceId 就是前端给的错误编号；超长文本被截断', async () => {
    let res!: Response;
    const records = await capture(async () => {
      res = await post(
        {
          kind: 'unhandledrejection',
          message: 'x'.repeat(900),
          stack: 'TypeError: boom\n    at f (app.js:1:1)',
          path: '/reviews/abc',
          apiTraceId: 'trace-api-0001',
          apiCode: 'INTERNAL_ERROR',
        },
        { 'x-trace-id': 'report-0001-abcdef', 'User-Agent': 'TestBrowser/1.0' },
      );
    });
    expect(res.status).toBe(204);
    const rec = records.find((r) => r.event === 'client.error');
    expect(rec?.level).toBe('warn');
    expect(rec?.fields).toMatchObject({
      kind: 'unhandledrejection',
      path: '/reviews/abc',
      apiTraceId: 'trace-api-0001',
      apiCode: 'INTERNAL_ERROR',
      userId: null,
      userAgent: 'TestBrowser/1.0',
    });
    expect(String(rec?.fields.message)).toHaveLength(501);
    expect(res.headers.get('X-Trace-Id')).toBe('report-0001-abcdef');
  });

  test('渲染崩溃记 error client.render_failed；有会话时带用户编号', async () => {
    const login = await app.request(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { ...SAME_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Foliover@2026' }),
    });
    const { data } = (await login.json()) as {
      data: { sessionToken: string; user: { id: string } };
    };

    const records = await capture(async () => {
      const res = await post(
        {
          kind: 'render',
          message: 'Cannot read properties of undefined',
          componentStack: '\n    at ReviewsView',
        },
        { Authorization: `Bearer ${data.sessionToken}` },
      );
      expect(res.status).toBe(204);
    });
    const rec = records.find((r) => r.event === 'client.render_failed');
    expect(rec?.level).toBe('error');
    expect(rec?.fields.userId).toBe(data.user.id);
    expect(rec?.fields.componentStack).toContain('ReviewsView');
    // 会话令牌不会出现在日志字段里
    expect(JSON.stringify(records)).not.toContain(data.sessionToken);
  });

  test('内容不合法回 400，不记 client.error', async () => {
    const records = await capture(async () => {
      expect((await post({ kind: 'nope', message: 'x' })).status).toBe(400);
      expect((await post({ kind: 'error' })).status).toBe(400);
    });
    expect(records.some((r) => r.event.startsWith('client.'))).toBe(false);
  });

  test('同一来源超出限额后丢弃，只记一条限流告警', async () => {
    // 模拟部署在一层反向代理之后：代理把它看到的客户端地址追加在最右边
    process.env.TRUST_PROXY_HOPS = '1';
    const ip = { 'X-Forwarded-For': '203.0.113.77' };
    let records: LogRecord[];
    try {
      records = await capture(async () => {
        for (let i = 0; i < CLIENT_ERROR_RATE_LIMIT.max + 5; i++) {
          expect((await post({ kind: 'error', message: `e${i}` }, ip)).status).toBe(204);
        }
      });
    } finally {
      delete process.env.TRUST_PROXY_HOPS;
    }
    expect(records.filter((r) => r.event === 'client.error')).toHaveLength(
      CLIENT_ERROR_RATE_LIMIT.max,
    );
    const limited = records.filter((r) => r.event === 'client.error_rate_limited');
    expect(limited).toHaveLength(1);
    expect(limited[0].fields.ip).toBe('203.0.113.77');
  });
});

describe('createRateLimiter', () => {
  test('按窗口计数，窗口过后重新放行；键太多时清空', () => {
    let t = 0;
    const limiter = createRateLimiter({ windowMs: 1000, max: 2, maxKeys: 3, now: () => t });
    expect([limiter.allow('a'), limiter.allow('a'), limiter.allow('a')]).toEqual([
      true,
      true,
      false,
    ]);
    t = 1000;
    expect(limiter.allow('a')).toBe(true);
    expect(limiter.allow('b')).toBe(true);
    expect(limiter.allow('c')).toBe(true);
    // 第 4 个键触发清空，a 的计数也随之归零
    expect(limiter.allow('d')).toBe(true);
    expect([limiter.allow('a'), limiter.allow('a'), limiter.allow('a')]).toEqual([
      true,
      true,
      false,
    ]);
  });
});
