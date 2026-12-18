import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiApp, type ApiHarness } from './support/api-harness.ts';
import { SEED_PASSWORD, SEED_RUBRIC_INIT_ID } from './support/seed.ts';
import { pollJobUntilDone, type PolledJob } from './support/jobs.ts';

describe('Hono gateway: health, CSRF, login, auth, logout and long jobs', () => {
  let api: ApiHarness;
  let app: ApiApp;

  beforeAll(async () => {
    api = await createApiHarness('gateway');
    app = api.app;
  });

  afterAll(async () => {
    await api.close();
  });

  test('healthz, Origin CSRF guard, Argon2id login, Bearer/Cookie auth, and logout work on Hono', async () => {
    const healthz = await app.request('http://localhost:3000/api/v1/healthz');
    expect(healthz.status).toBe(200);
    const hzJson = (await healthz.json()) as { data: { status: string; runtime: string } };
    expect(hzJson.data.status).toBe('UP');
    expect(hzJson.data.runtime).toBe('bun');

    // Cross-origin POST must be rejected by Origin CSRF guard
    const csrfBlocked = await app.request('http://localhost:3000/api/v1/auth/login', {
      method: 'POST',
      headers: {
        Host: 'localhost:3000',
        Origin: 'https://evil.example.com',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ username: 'admin', password: SEED_PASSWORD }),
    });
    expect(csrfBlocked.status).toBe(403);

    // Same-origin login succeeds and issues HttpOnly cookie + sessionToken
    const loginRes = await app.request('http://localhost:3000/api/v1/auth/login', {
      method: 'POST',
      headers: {
        Host: 'localhost:3000',
        Origin: 'http://localhost:3000',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ username: 'admin', password: SEED_PASSWORD }),
    });
    expect(loginRes.status).toBe(200);
    const setCookieHeader = loginRes.headers.get('set-cookie') ?? '';
    expect(setCookieHeader).toContain('foliover_session=');
    expect(setCookieHeader.toLowerCase()).toContain('httponly');

    const loginJson = (await loginRes.json()) as { data: { sessionToken: string } };
    const token = loginJson.data.sessionToken;
    expect(token.length).toBeGreaterThan(20);

    // Cookie header works on /admin/health for SYS_ADMIN
    const cookieValue = setCookieHeader.split(';')[0];
    const adminHealth = await app.request('http://localhost:3000/api/v1/admin/health', {
      headers: { Cookie: cookieValue },
    });
    expect(adminHealth.status).toBe(200);
    const ahJson = (await adminHealth.json()) as {
      data: { dbStatus: string; backupClientAligned: boolean };
    };
    expect(ahJson.data.dbStatus).toBe('OK');
    expect(ahJson.data.backupClientAligned).toBe(true);

    // Logout revokes session
    const logoutRes = await app.request('http://localhost:3000/api/v1/auth/logout', {
      method: 'POST',
      headers: {
        Host: 'localhost:3000',
        Origin: 'http://localhost:3000',
        Authorization: `Bearer ${token}`,
      },
    });
    expect(logoutRes.status).toBe(200);

    const afterLogout = await app.request('http://localhost:3000/api/v1/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(afterLogout.status).toBe(401);
  });

  test('Hono review rubric copilot job returns a proposal without writing', async () => {
    const loginRes = await app.request('http://localhost:3000/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'pmo', password: SEED_PASSWORD }),
    });
    expect(loginRes.status).toBe(200);
    const { data: authData } = (await loginRes.json()) as { data: { sessionToken: string } };
    const authHeader = { Authorization: `Bearer ${authData.sessionToken}` };

    // 建评审时明确选用一个已完成的评分模型版本（种子立项评分模型 v1）
    const createReviewRes = await app.request('http://localhost:3000/api/v1/reviews', {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '评分模型助手任务测试',
        kindCode: 'INIT_REVIEW',
        rubricId: SEED_RUBRIC_INIT_ID,
      }),
    });
    expect(createReviewRes.status).toBe(200);
    const reviewJson = (await createReviewRes.json()) as { data: { review: { id: string } } };
    const reviewId = reviewJson.data.review.id;
    const rubricUrl = `http://localhost:3000/api/v1/reviews/${reviewId}/rubric`;
    const before = (await (await app.request(rubricUrl, { headers: authHeader })).json()) as {
      data: { rubric: { id: string; schemaJson: unknown } };
    };

    // 助手也要先持有修改锁
    const noLock = await app.request(`${rubricUrl}/copilot/chat`, {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '把合格线调整为 85 分' }),
    });
    expect(noLock.status).toBe(409);
    const lockRes = await app.request(`${rubricUrl}/lock`, { method: 'POST', headers: authHeader });
    expect(lockRes.status).toBe(200);

    // 发起后立即返回执行中的任务，结果经 GET /jobs/:jobId 取回
    const started = await app.request(`${rubricUrl}/copilot/chat`, {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '把合格线调整为 85 分，最多允许 3 次评审' }),
    });
    expect(started.status).toBe(200);
    const startedJob = ((await started.json()) as { data: { job: PolledJob } }).data.job;
    expect(startedJob.kind).toBe('RUBRIC_COPILOT');
    expect(startedJob.status).toBe('RUNNING');
    const job = await pollJobUntilDone(
      (jobId) => app.request(`http://localhost:3000/api/v1/jobs/${jobId}`, { headers: authHeader }),
      startedJob.id,
    );
    expect(job.status).toBe('SUCCEEDED');
    expect(job.result.status).toBe('SUCCEEDED');
    expect(job.result.schemaJson).toBeTruthy();

    // 助手只给方案，不写入：评审仍指向原版本，内容不变
    const after = (await (await app.request(rubricUrl, { headers: authHeader })).json()) as {
      data: { rubric: { id: string; schemaJson: unknown }; owned: boolean };
    };
    expect(after.data.rubric.id).toBe(before.data.rubric.id);
    expect(after.data.rubric.schemaJson).toEqual(before.data.rubric.schemaJson);
    expect(after.data.owned).toBe(false);
  });
});
