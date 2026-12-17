import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createTestRepositoryContext } from '../../../packages/infrastructure/tests/support/test-repos.ts';
import { maybeEnqueueDailyMaintenance, runWorkerTick } from '../../worker/src/worker.ts';
import { createApiApp } from '../src/app.ts';

describe('v5.3 Hono gateway & standalone Worker cron', () => {
  let tmpDir: string;
  let prevBackup: string | undefined;
  let prevCronHour: string | undefined;
  let repos: RepositoryContext;
  let app: ReturnType<typeof createApiApp>;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-hono-v5-test-'));
    prevBackup = process.env.BACKUP_DIR;
    prevCronHour = process.env.MAINTENANCE_CRON_HOUR;

    process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
    process.env.MAINTENANCE_CRON_HOUR = '2';

    const dbPath = path.join(tmpDir, 'test.sqlite');
    repos = await createTestRepositoryContext(dbPath);
    app = createApiApp(repos);
  });

  afterAll(async () => {
    await repos.maintenance.close();
    if (prevBackup === undefined) delete process.env.BACKUP_DIR;
    else process.env.BACKUP_DIR = prevBackup;
    if (prevCronHour === undefined) delete process.env.MAINTENANCE_CRON_HOUR;
    else process.env.MAINTENANCE_CRON_HOUR = prevCronHour;
    fs.rmSync(tmpDir, { recursive: true, force: true });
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
      body: JSON.stringify({ username: 'admin', password: 'Foliover@2026' }),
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
      body: JSON.stringify({ username: 'admin', password: 'Foliover@2026' }),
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

  test('Hono review rubric copilot SSE streams a proposal without writing', async () => {
    const loginRes = await app.request('http://localhost:3000/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'pmo', password: 'Foliover@2026' }),
    });
    expect(loginRes.status).toBe(200);
    const { data: authData } = (await loginRes.json()) as { data: { sessionToken: string } };
    const authHeader = { Authorization: `Bearer ${authData.sessionToken}` };

    // v7.4：建评审时明确选用一个已完成的评分模型版本（种子立项评分模型 v1）
    const createReviewRes = await app.request('http://localhost:3000/api/v1/reviews', {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'SSE 评分模型助手测试',
        kindCode: 'INIT_REVIEW',
        rubricId: '33333333-3333-4333-8333-333333333301',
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

    const sseRes = await app.request(`${rubricUrl}/copilot/chat`, {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '把合格线调整为 85 分，最多允许 3 次评审' }),
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    const sseText = await sseRes.text();
    expect(sseText).toContain('event: progress');
    expect(sseText).toContain('event: done');

    // 助手只给方案，不写入：评审仍指向原版本，内容不变
    const after = (await (await app.request(rubricUrl, { headers: authHeader })).json()) as {
      data: { rubric: { id: string; schemaJson: unknown }; owned: boolean };
    };
    expect(after.data.rubric.id).toBe(before.data.rubric.id);
    expect(after.data.rubric.schemaJson).toEqual(before.data.rubric.schemaJson);
    expect(after.data.owned).toBe(false);
  });

  test('worker daily maintenance cron executes backup snapshot idempotently per day', async () => {
    const beforeHour = new Date(2026, 10, 27, 1, 30, 0);
    const earlyRes = await maybeEnqueueDailyMaintenance(repos, beforeHour);
    expect(earlyRes.backupEnqueued).toBe(false);
    expect(earlyRes.backupRan).toBe(false);

    const afterHour = new Date(2026, 10, 27, 2, 15, 0);
    const firstRun = await maybeEnqueueDailyMaintenance(repos, afterHour);
    expect(firstRun.backupEnqueued).toBe(true);
    expect(firstRun.backupRan).toBe(true);
    expect(firstRun.scheduledDate).toBe('2026-11-27');

    // Second tick same day must NOT duplicate backup
    const laterSameDay = new Date(2026, 10, 27, 11, 0, 0);
    const secondRun = await maybeEnqueueDailyMaintenance(repos, laterSameDay);
    expect(secondRun.backupEnqueued).toBe(false);
    expect(secondRun.backupRan).toBe(false);

    await runWorkerTick(repos);

    const backupDbDir = path.join(tmpDir, 'backups', 'db');
    expect(fs.existsSync(backupDbDir)).toBe(true);
    const backupFiles = fs
      .readdirSync(backupDbDir)
      .filter((f) => f.endsWith(repos.maintenance.backupFileExtension));
    expect(backupFiles.length).toBeGreaterThanOrEqual(1);
  });
});
