import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { createApiApp } from '../src/app.ts';

/**
 * 安全加固（代码审查第 5~7 项）：Cookie SameSite=Lax、靠 Cookie 的修改请求须带来源、
 * 安全响应头、未知接口 404、登录失败原子计数、改密码吊销其他会话。
 */
describe('security hardening', () => {
  const BASE = 'http://localhost:3000/api/v1';
  const PASSWORD = 'Foliover@2026';
  let tmpDir: string;
  let repos: RepositoryContext;
  let app: ReturnType<typeof createApiApp>;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-security-test-'));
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

  function login(username: string, password = PASSWORD, extra: Record<string, string> = {}) {
    return app.request(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...extra },
      body: JSON.stringify({ username, password }),
    });
  }

  async function tokenOf(username: string): Promise<string> {
    const res = await login(username);
    expect(res.status).toBe(200);
    return ((await res.json()) as { data: { sessionToken: string } }).data.sessionToken;
  }

  test('session cookie is SameSite=Lax over both HTTP and HTTPS', async () => {
    for (const headers of [{}, { 'X-Forwarded-Proto': 'https' }]) {
      const res = await login('pmo', PASSWORD, headers);
      expect(res.status).toBe(200);
      const cookie = (res.headers.get('set-cookie') ?? '').toLowerCase();
      expect(cookie).toContain('samesite=lax');
      expect(cookie).not.toContain('samesite=none');
    }
  });

  test('cookie-authenticated writes need Origin or Referer; Bearer writes do not', async () => {
    const res = await login('pmo');
    const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0];
    const token = ((await res.json()) as { data: { sessionToken: string } }).data.sessionToken;

    const noSource = await app.request(`${BASE}/notifications/read-all`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(noSource.status).toBe(403);

    const sameOrigin = await app.request(`${BASE}/notifications/read-all`, {
      method: 'POST',
      headers: { Cookie: cookie, Host: 'localhost:3000', Origin: 'http://localhost:3000' },
    });
    expect(sameOrigin.status).toBe(200);

    const bearer = await app.request(`${BASE}/notifications/read-all`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(bearer.status).toBe(200);
  });

  test('responses carry security headers and unknown API paths return 404 JSON', async () => {
    const health = await app.request(`${BASE}/healthz`);
    expect(health.headers.get('x-content-type-options')).toBe('nosniff');
    expect(health.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(health.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");

    const unknown = await app.request(`${BASE}/no-such-endpoint`);
    expect(unknown.status).toBe(404);
    const json = (await unknown.json()) as { code: string };
    expect(json.code).toBe('NOT_FOUND');
  });

  test('unknown usernames and wrong passwords get the same answer', async () => {
    const missing = await login('no_such_user', 'whatever-123');
    const wrong = await login('chen_dev', 'wrong-password');
    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
  });

  test('concurrent wrong passwords are all counted and lock the account', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => login('zhao_mfg', 'wrong-password')),
    );
    const statuses = results.map((r) => r.status).sort();
    // 5 次失败各自累加：前 4 次 401，第 5 次锁定 423。
    expect(statuses).toEqual([401, 401, 401, 401, 423]);

    const locked = await login('zhao_mfg');
    expect(locked.status).toBe(423);
    const json = (await locked.json()) as { message: string };
    expect(json.message).toMatch(/请 1[45] 分钟后再试/);
  });

  test('changing the password signs out other sessions but keeps the current one', async () => {
    const current = await tokenOf('wang_qa');
    const other = await tokenOf('wang_qa');

    const changed = await app.request(`${BASE}/auth/change-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${current}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPassword: PASSWORD, newPassword: 'NewPassword@2026' }),
    });
    expect(changed.status).toBe(200);

    const meCurrent = await app.request(`${BASE}/auth/me`, {
      headers: { Authorization: `Bearer ${current}` },
    });
    expect(meCurrent.status).toBe(200);
    const meOther = await app.request(`${BASE}/auth/me`, {
      headers: { Authorization: `Bearer ${other}` },
    });
    expect(meOther.status).toBe(401);
  });
});
