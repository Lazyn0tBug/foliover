import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { LOGIN_RATE_LIMIT } from '../src/routes-auth-admin.ts';
import { createApiHarness, type ApiApp, type ApiHarness } from './support/api-harness.ts';
import { SEED_PASSWORD } from './support/seed.ts';
import { ARGON2_HEAVY_TIMEOUT_MS } from '../../../packages/infrastructure/tests/support/timeouts.ts';

// 本文件的用例多次登录、改密，Argon2id 每次约 0.2 秒，单独放宽超时
setDefaultTimeout(ARGON2_HEAVY_TIMEOUT_MS);

/**
 * 安全加固（代码审查第 5~7 项）：Cookie SameSite=Lax、靠 Cookie 的修改请求须带来源、
 * 安全响应头、未知接口 404、登录失败原子计数、改密码吊销其他会话。
 */
describe('security hardening', () => {
  const BASE = 'http://localhost:3000/api/v1';
  let api: ApiHarness;
  let app: ApiApp;

  beforeAll(async () => {
    api = await createApiHarness('security');
    app = api.app;
  });

  afterAll(async () => {
    await api.close();
  });

  function login(username: string, password = SEED_PASSWORD, extra: Record<string, string> = {}) {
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
    for (const headers of [{}, { 'X-Forwarded-Proto': 'https' }] as Record<string, string>[]) {
      const res = await login('pmo', SEED_PASSWORD, headers);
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
    const missingJson = (await missing.json()) as { code: string; message: string };
    const wrongJson = (await wrong.json()) as { code: string; message: string };
    expect(missingJson.code).toBe(wrongJson.code);
    expect(missingJson.message).toBe(wrongJson.message);
  });

  test('X-Forwarded-Proto and X-Forwarded-Host are ignored unless TRUST_PROXY_HOPS > 0', async () => {
    const prev = process.env.TRUST_PROXY_HOPS;
    try {
      delete process.env.TRUST_PROXY_HOPS;
      const directRes = await login('pmo', SEED_PASSWORD, { 'X-Forwarded-Proto': 'https' });
      expect(directRes.status).toBe(200);
      const directCookie = (directRes.headers.get('set-cookie') ?? '').toLowerCase();
      expect(directCookie).not.toContain('secure');
      const cookiePair = (directRes.headers.get('set-cookie') ?? '').split(';')[0];

      // Spoofed X-Forwarded-Host must not allow cross-origin write when TRUST_PROXY_HOPS=0
      const spoofed = await app.request(`${BASE}/notifications/read-all`, {
        method: 'POST',
        headers: {
          Cookie: cookiePair,
          Host: 'localhost:3000',
          'X-Forwarded-Host': 'evil.example',
          Origin: 'http://evil.example',
        },
      });
      expect(spoofed.status).toBe(403);

      // Behind a trusted proxy (TRUST_PROXY_HOPS=1), both forwarded headers take effect
      process.env.TRUST_PROXY_HOPS = '1';
      const proxiedRes = await login('pmo', SEED_PASSWORD, { 'X-Forwarded-Proto': 'https' });
      expect(proxiedRes.status).toBe(200);
      expect((proxiedRes.headers.get('set-cookie') ?? '').toLowerCase()).toContain('secure');

      const proxiedWrite = await app.request(`${BASE}/notifications/read-all`, {
        method: 'POST',
        headers: {
          Cookie: cookiePair,
          Host: '127.0.0.1:3000',
          'X-Forwarded-Host': 'app.example',
          Origin: 'https://app.example',
        },
      });
      expect(proxiedWrite.status).toBe(200);
    } finally {
      if (prev === undefined) delete process.env.TRUST_PROXY_HOPS;
      else process.env.TRUST_PROXY_HOPS = prev;
    }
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
      body: JSON.stringify({ oldPassword: SEED_PASSWORD, newPassword: 'NewPassword@2026' }),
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

  test('login endpoint rate-limits excessive requests per client IP', async () => {
    const isolated = await createApiHarness('security-login-rl');
    try {
      for (let i = 0; i < LOGIN_RATE_LIMIT.max; i++) {
        const res = await isolated.app.request(`${BASE}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: '', password: '' }),
        });
        expect(res.status).toBe(400);
      }
      const blocked = await isolated.app.request(`${BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: '', password: '' }),
      });
      expect(blocked.status).toBe(429);
      const json = (await blocked.json()) as { code: string };
      expect(json.code).toBe('RATE_LIMITED');
    } finally {
      await isolated.close();
    }
  });
});
