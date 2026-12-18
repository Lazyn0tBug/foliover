// 登录与账号安全：会话 Cookie 属性、Origin / Referer 防跨站、角色能力表、AI 模型管理、
// 新建用户强制改密码、改资料与重置密码后会话立即失效、连续输错 5 次锁定。
// 不依赖其他场景的数据，单独起一套环境。
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { CookieHttpClient } from './support/http-client.ts';
import { startE2eEnv, type E2eEnv } from './support/env.ts';
import { ARGON2_HEAVY_TIMEOUT_MS } from '../../packages/infrastructure/tests/support/timeouts.ts';

// 本文件的用例多次登录、改密，Argon2id 每次约 0.2 秒，单独放宽超时
setDefaultTimeout(ARGON2_HEAVY_TIMEOUT_MS);

describe('auth security and admin management', () => {
  let env: E2eEnv;
  let baseUrl: string;
  let adminClient: CookieHttpClient;
  let pmoClient: CookieHttpClient;

  beforeAll(async () => {
    env = await startE2eEnv();
    baseUrl = env.baseUrl;
    adminClient = env.clients.admin;
    pmoClient = env.clients.pmo;
  });

  afterAll(async () => {
    await env.close();
  });

  test('Scenario 1: Auth security, CSRF, roles matrix, user edit/disable revocation & model management', async () => {
    expect(pmoClient.lastSetCookie.toLowerCase()).toContain('httponly');
    expect(pmoClient.lastSetCookie.toLowerCase()).toContain('samesite=lax');

    // Origin & Referer CSRF protection
    const badOrigin = await adminClient.json('/api/v1/admin/configs/upload.maxSizeMb', {
      method: 'PUT',
      headers: { Origin: 'https://evil.invalid' },
      jsonBody: { value: 60 },
    });
    expect(badOrigin.status).toBe(403);

    const badReferer = await adminClient.json('/api/v1/admin/configs/upload.maxSizeMb', {
      method: 'PUT',
      headers: { Referer: 'https://evil.invalid/page' },
      omitDefaultOrigin: true,
      jsonBody: { value: 60 },
    });
    expect(badReferer.status).toBe(403);

    // Roles matrix endpoint
    const rolesRes =
      await adminClient.json<Array<{ role: string; capabilities: string[] }>>(
        '/api/v1/admin/roles',
      );
    expect(rolesRes.status).toBe(200);
    expect(rolesRes.body.data.map((r) => r.role)).toEqual(['SYS_ADMIN', 'BIZ_ADMIN', 'USER']);

    // Model management (one prioritized list)
    const modelsBefore =
      await adminClient.json<Array<{ id: string; modelName: string }>>('/api/v1/admin/models');
    expect(modelsBefore.status).toBe(200);
    expect(modelsBefore.body.data.length).toBeGreaterThanOrEqual(1);

    const newModel = await adminClient.json<{ id: string; apiKeyMask: string }>(
      '/api/v1/admin/models',
      {
        jsonBody: {
          displayName: 'E2E Mock Chat Endpoint',
          baseUrl: 'mock://intranet-e2e',
          apiKey: 'sk-e2e-secret-9999',
          modelName: 'foliover-mock-v5',
        },
      },
    );
    expect(newModel.status).toBe(200);
    expect(newModel.body.data.apiKeyMask).not.toContain('secret');
    expect(newModel.body.data.apiKeyMask).toContain('****');

    const probe = await adminClient.json<{ status: string }>(
      `/api/v1/admin/models/${newModel.body.data.id}/test`,
      {
        jsonBody: {},
      },
    );
    expect(probe.status).toBe(200);
    expect(probe.body.data.status).toBe('OK');

    // SYS_ADMIN creates user -> forced password change -> admin edits & disables -> instant 401 revocation
    const secCreate = await adminClient.json<{ id: string }>('/api/v1/admin/users', {
      jsonBody: {
        username: 'e2e_v5_sec',
        displayName: 'E2E 权限测试员',
        deptCode: 'DEPT_QA',
        industryCode: 'IND_ENERGY',
        platformRole: 'USER',
        isExpert: false,
        initPassword: 'InitPass@2026',
      },
    });
    expect(secCreate.status).toBe(200);
    const secUserId = secCreate.body.data.id;

    const secClient = new CookieHttpClient(baseUrl);
    const login1 = await secClient.login('e2e_v5_sec', 'InitPass@2026');
    expect(login1.status).toBe(200);
    expect(login1.body.data.mustChangePwd).toBe(true);
    expect((await secClient.json('/api/v1/projects')).body.code).toBe('MUST_CHANGE_PASSWORD');

    expect(
      (
        await secClient.json('/api/v1/auth/change-password', {
          jsonBody: { oldPassword: 'InitPass@2026', newPassword: 'NewPass@2026' },
        })
      ).status,
    ).toBe(200);
    expect((await secClient.json('/api/v1/projects')).status).toBe(200);
    expect((await secClient.json('/api/v1/projects', { authMode: 'bearer' })).status).toBe(200);

    // Edit user role/expert & reset password -> immediate revocation
    const patchUser = await adminClient.json<{ isExpert: boolean }>(
      `/api/v1/admin/users/${secUserId}`,
      {
        method: 'PATCH',
        jsonBody: { isExpert: true, deptCode: 'DEPT_ARCH' },
      },
    );
    expect(patchUser.status).toBe(200);
    expect(patchUser.body.data.isExpert).toBe(true);

    expect(
      (
        await adminClient.json(`/api/v1/admin/users/${secUserId}/reset-password`, {
          jsonBody: { newPassword: 'ResetPass@2026' },
        })
      ).status,
    ).toBe(200);
    expect((await secClient.json('/api/v1/auth/me', { authMode: 'cookie' })).status).toBe(401);
    expect((await secClient.json('/api/v1/auth/me', { authMode: 'bearer' })).status).toBe(401);

    // Lockout after 5 failed attempts (423)
    const lockUser = await adminClient.json('/api/v1/admin/users', {
      jsonBody: {
        username: 'e2e_v5_lock',
        displayName: 'E2E 锁定账号',
        deptCode: 'DEPT_RD',
        industryCode: 'IND_GOV',
        platformRole: 'USER',
        isExpert: false,
        initPassword: 'ValidPass@2026',
      },
    });
    expect(lockUser.status).toBe(200);
    const lockClient = new CookieHttpClient(baseUrl);
    for (let i = 0; i < 4; i++) {
      expect((await lockClient.login('e2e_v5_lock', 'Wrong@123')).status).toBe(401);
    }
    const fifth = await lockClient.login('e2e_v5_lock', 'Wrong@123');
    expect(fifth.status).toBe(423);
    expect(fifth.body.code).toBe('ACCOUNT_LOCKED');
    expect((await lockClient.login('e2e_v5_lock', 'ValidPass@2026')).status).toBe(423);
  });
});
