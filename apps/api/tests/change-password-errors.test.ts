/**
 * 改密码时原密码填错：回 400（填写错误），不回 401。
 * 前端把 401 一律当作登录失效并切回登录页；原密码填错若回 401，用户会被直接登出。
 * 同时确认会话没有因此失效、密码没有被改。
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { SEED_PASSWORD } from './support/seed.ts';

describe('change-password with a wrong old password', () => {
  let api: ApiHarness;

  beforeAll(async () => {
    api = await createApiHarness('change-password-errors');
  });

  afterAll(() => api.close());

  test('answers 400 VALIDATION_ERROR and keeps the session and the old password', async () => {
    const token = await api.login('chen_dev');

    const wrong = await api.call<any>(token, 'POST', '/auth/change-password', {
      oldPassword: 'not-the-password',
      newPassword: 'Another@2026',
    });
    expect(wrong.status).toBe(400);
    expect(wrong.json.code).toBe('VALIDATION_ERROR');
    expect(wrong.json.message).toBe('原密码不正确');

    // 会话仍然有效
    const me = await api.call<any>(token, 'GET', '/auth/me');
    expect(me.status).toBe(200);

    // 密码没变：旧密码仍能登录
    const again = await api.loginSession('chen_dev', SEED_PASSWORD);
    expect(again.token).toBeTruthy();
  });

  test('an expired or missing session still answers 401', async () => {
    const res = await api.call<any>('no-such-token', 'POST', '/auth/change-password', {
      oldPassword: SEED_PASSWORD,
      newPassword: 'Another@2026',
    });
    expect(res.status).toBe(401);
  });
});
