import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repositories.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { maybeEnqueueDailyMaintenance, runWorkerTick } from '../../worker/src/worker.ts';
import { createApiApp } from '../src/app.ts';

describe('Phase 3 Hono gateway & standalone Worker cron', () => {
  let tmpDir: string;
  let prevStorage: string | undefined;
  let prevBackup: string | undefined;
  let prevCronHour: string | undefined;
  let repos: RepositoryContext;
  let app: ReturnType<typeof createApiApp>;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-hono-test-'));
    prevStorage = process.env.STORAGE_ROOT;
    prevBackup = process.env.BACKUP_DIR;
    prevCronHour = process.env.MAINTENANCE_CRON_HOUR;

    process.env.STORAGE_ROOT = path.join(tmpDir, 'artifacts');
    process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
    process.env.MAINTENANCE_CRON_HOUR = '2';

    const dbPath = path.join(tmpDir, 'test.sqlite');
    repos = await createRepositoryContext({ driver: 'sqlite', dbPath });
    app = createApiApp(repos);
  });

  afterAll(async () => {
    await repos.maintenance.close();
    if (prevStorage === undefined) delete process.env.STORAGE_ROOT;
    else process.env.STORAGE_ROOT = prevStorage;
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

    // Cookie header works on /admin/health
    const cookieValue = setCookieHeader.split(';')[0];
    const adminHealth = await app.request('http://localhost:3000/api/v1/admin/health', {
      headers: { Cookie: cookieValue },
    });
    expect(adminHealth.status).toBe(200);
    const ahJson = (await adminHealth.json()) as { data: { dbStatus: string; backupClientAligned: boolean } };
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

  test('Hono multipart artifact upload/download and copilot SSE chat stream properly', async () => {
    const loginRes = await app.request('http://localhost:3000/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'pmo', password: 'Foliover@2026' }),
    });
    expect(loginRes.status).toBe(200);
    const { data: authData } = (await loginRes.json()) as { data: { sessionToken: string } };
    const authHeader = { Authorization: `Bearer ${authData.sessionToken}` };

    // Fetch a project & a draft or cloned skill
    const projRes = await app.request('http://localhost:3000/api/v1/projects', { headers: authHeader });
    const projJson = (await projRes.json()) as { data: { items: Array<{ id: string }> } };
    const projectId = projJson.data.items[0].id;

    // Upload a valid PDF file with Chinese filename
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'ascii');
    const form = new FormData();
    form.set('projectId', projectId);
    form.set('file', new File([pdfBytes], '技术方案说明书_V1.pdf', { type: 'application/pdf' }));

    const uploadRes = await app.request('http://localhost:3000/api/v1/artifacts/upload', {
      method: 'POST',
      headers: authHeader,
      body: form,
    });
    expect(uploadRes.status).toBe(200);
    const upJson = (await uploadRes.json()) as { data: { artifactId: string; fileName: string } };
    expect(upJson.data.fileName).toBe('技术方案说明书_V1.pdf');

    const dlRes = await app.request(`http://localhost:3000/api/v1/artifacts/${upJson.data.artifactId}/download`, {
      headers: authHeader,
    });
    expect(dlRes.status).toBe(200);
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    expect(dlBuf.equals(pdfBytes)).toBe(true);

    // Create a draft skill and verify SSE copilot stream
    const createSkillRes = await app.request('http://localhost:3000/api/v1/skills', {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        packageCode: 'HONO_SSE_TEST',
        name: 'SSE 测试模板',
        version: 'v1.0',
      }),
    });
    expect(createSkillRes.status).toBe(200);
    const skillJson = (await createSkillRes.json()) as { data: { id: string } };

    const sseRes = await app.request(`http://localhost:3000/api/v1/skills/${skillJson.data.id}/copilot/chat`, {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '把合格线调整为 80 分' }),
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    const sseText = await sseRes.text();
    expect(sseText).toContain('event: stage');
    expect(sseText).toContain('event: done');
  });

  test('worker daily maintenance cron enqueues BACKUP_RUN and ARTIFACT_GC idempotently per day', async () => {
    const beforeHour = new Date(2026, 10, 27, 1, 30, 0);
    const earlyRes = await maybeEnqueueDailyMaintenance(repos, beforeHour);
    expect(earlyRes.backupEnqueued).toBe(false);
    expect(earlyRes.gcEnqueued).toBe(false);

    const afterHour = new Date(2026, 10, 27, 2, 15, 0);
    const firstRun = await maybeEnqueueDailyMaintenance(repos, afterHour);
    expect(firstRun.backupEnqueued).toBe(true);
    expect(firstRun.gcEnqueued).toBe(true);
    expect(firstRun.scheduledDate).toBe('2026-11-27');

    // Second tick same day must NOT duplicate jobs
    const laterSameDay = new Date(2026, 10, 27, 11, 0, 0);
    const secondRun = await maybeEnqueueDailyMaintenance(repos, laterSameDay);
    expect(secondRun.backupEnqueued).toBe(false);
    expect(secondRun.gcEnqueued).toBe(false);

    // Execute both enqueued jobs via worker tick
    await runWorkerTick(repos);
    await runWorkerTick(repos);

    const backupDbDir = path.join(tmpDir, 'backups', 'db');
    expect(fs.existsSync(backupDbDir)).toBe(true);
    const backupFiles = fs.readdirSync(backupDbDir).filter((f) => f.endsWith('.sqlite'));
    expect(backupFiles.length).toBeGreaterThanOrEqual(1);
  });
});
