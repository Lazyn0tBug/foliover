import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { createApiApp } from '../src/app.ts';

const PASSWORD = 'Foliover@2026';
// 与种子数据一致（测试不直接引用 packages/db）。
const SEED_BATCH1_ID = '66666666-6666-4666-8666-666666666601';
const SEED_PROJ1_ID = '44444444-4444-4444-8444-444444444401';
const SEED_PROJ2_ID = '44444444-4444-4444-8444-444444444402';

describe('v6 step 2: project batches and review kinds', () => {
  let tmpDir: string;
  let repos: RepositoryContext;
  let app: ReturnType<typeof createApiApp>;
  let pmo: string;
  let chen: string;

  const call = async (token: string, method: string, apiPath: string, body?: unknown) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await app.request(`http://localhost:3000/api/v1${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as { code: string; data: any } };
  };

  const login = async (username: string) => {
    const res = await app.request('http://localhost:3000/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: PASSWORD }),
    });
    const json = (await res.json()) as { data: { sessionToken: string } };
    return json.data.sessionToken;
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-v6-batch-'));
    repos = await createRepositoryContext({
      driver: 'sqlite',
      dbPath: path.join(tmpDir, 'v6.sqlite'),
    });
    app = createApiApp(repos);
    pmo = await login('pmo');
    chen = await login('chen_dev');
  });

  afterAll(async () => {
    await repos.maintenance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('seed has four review kinds; only the initiation kind allows late joining', async () => {
    const res = await call(chen, 'GET', '/review-kinds');
    expect(res.status).toBe(200);
    const kinds = res.json.data.kinds as any[];
    expect(kinds.map((k) => k.kindCode)).toEqual([
      'INIT_REVIEW',
      'DESIGN_REVIEW',
      'PRE_ACCEPT_REVIEW',
      'FINAL_ACCEPT_REVIEW',
    ]);
    expect(kinds.filter((k) => k.allowLateJoin).map((k) => k.kindCode)).toEqual(['INIT_REVIEW']);
    expect(kinds[0].defaultRetryPolicy.maxAttempts).toBe(3);
  });

  test('seed batch holds both seed projects and filters the project list', async () => {
    const list = await call(chen, 'GET', '/batches');
    expect(list.status).toBe(200);
    const seedBatch = (list.json.data.batches as any[]).find((b) => b.id === SEED_BATCH1_ID);
    expect(seedBatch.projectCount).toBe(2);

    const projects = await call(pmo, 'GET', `/projects?batchId=${SEED_BATCH1_ID}`);
    expect(projects.status).toBe(200);
    expect((projects.json.data as any[]).length).toBe(2);
    expect((projects.json.data as any[])[0].batchName).toBe(seedBatch.name);
  });

  test('only business admins maintain batches and kinds', async () => {
    const res = await call(chen, 'POST', '/batches', { batchCode: 'X1', name: 'x' });
    expect(res.status).toBe(403);
    const kinds = await call(chen, 'PUT', '/review-kinds', { kinds: [] });
    expect(kinds.status).toBe(403);
  });

  test('batches have no status: create, rename, bulk set, delete only when empty', async () => {
    const created = await call(pmo, 'POST', '/batches', {
      batchCode: 'b2026_02',
      name: '26 年第二批',
    });
    expect(created.status).toBe(200);
    const batch = created.json.data;
    expect(batch.batchCode).toBe('B2026_02');
    expect(batch.status).toBeUndefined();

    const dup = await call(pmo, 'POST', '/batches', { batchCode: 'B2026_02', name: '重复' });
    expect(dup.status).toBe(400);

    const renamed = await call(pmo, 'PATCH', `/batches/${batch.id}`, {
      name: '26 年第二批（补充）',
    });
    expect(renamed.status).toBe(200);
    expect(renamed.json.data.name).toBe('26 年第二批（补充）');

    // 在项目列表里勾选后批量设置批次
    const bulk = await call(pmo, 'PUT', '/projects/batch', {
      projectIds: [SEED_PROJ1_ID, SEED_PROJ2_ID],
      batchId: batch.id,
    });
    expect(bulk.status).toBe(200);
    expect(bulk.json.data.updated).toBe(2);
    const inNew = await call(pmo, 'GET', `/projects?batchId=${batch.id}`);
    expect((inNew.json.data as any[]).length).toBe(2);

    const busy = await call(pmo, 'DELETE', `/batches/${batch.id}`);
    expect(busy.status).toBe(409);
    expect(busy.json.code).toBe('INVALID_STATE_TRANSITION');

    const ownerBulk = await call(chen, 'PUT', '/projects/batch', {
      projectIds: [SEED_PROJ2_ID],
      batchId: null,
    });
    expect(ownerBulk.status).toBe(403);

    const badBatch = await call(pmo, 'PUT', '/projects/batch', {
      projectIds: [SEED_PROJ2_ID],
      batchId: '00000000-0000-4000-8000-000000000000',
    });
    expect(badBatch.status).toBe(400);

    const back = await call(pmo, 'PUT', '/projects/batch', {
      projectIds: [SEED_PROJ1_ID, SEED_PROJ2_ID],
      batchId: SEED_BATCH1_ID,
    });
    expect(back.status).toBe(200);

    const removed = await call(pmo, 'DELETE', `/batches/${batch.id}`);
    expect(removed.status).toBe(200);
    const list = await call(pmo, 'GET', '/batches');
    expect((list.json.data.batches as any[]).some((b) => b.id === batch.id)).toBe(false);

    // 单个项目移出批次再放回
    const cleared = await call(pmo, 'PATCH', `/projects/${SEED_PROJ2_ID}`, { batchId: null });
    expect(cleared.status).toBe(200);
    expect(cleared.json.data.batchId ?? null).toBeNull();
    const restored = await call(pmo, 'PATCH', `/projects/${SEED_PROJ2_ID}`, {
      batchId: SEED_BATCH1_ID,
    });
    expect(restored.status).toBe(200);
  });

  test('project status follows passed stage reviews, not a manual field', async () => {
    const list = (await call(pmo, 'GET', '/projects')).json.data as any[];
    const p1 = list.find((p) => p.id === SEED_PROJ1_ID);
    const p2 = list.find((p) => p.id === SEED_PROJ2_ID);
    expect(p1.status).toBeUndefined();
    expect(p1.progress).toEqual({ stageCode: 'INITIATION', label: '开始' });
    expect(p2.progress).toEqual({ stageCode: null, label: '未开始' });

    const started = (await call(pmo, 'GET', '/projects?progress=INITIATION')).json.data as any[];
    expect(started.map((p) => p.id)).toEqual([SEED_PROJ1_ID]);
    const notStarted = (await call(pmo, 'GET', '/projects?progress=NONE')).json.data as any[];
    expect(notStarted.map((p) => p.id)).toEqual([SEED_PROJ2_ID]);

    const detail = await call(pmo, 'GET', `/projects/${SEED_PROJ1_ID}`);
    expect(detail.json.data.progress.label).toBe('开始');

    // 一个手工状态字段会被忽略，状态不变
    const manual = await call(pmo, 'PATCH', `/projects/${SEED_PROJ2_ID}`, { status: 'ARCHIVED' });
    expect(manual.status).toBe(200);
    const p2After = (await call(pmo, 'GET', `/projects/${SEED_PROJ2_ID}`)).json.data;
    expect(p2After.progress.label).toBe('未开始');

    // 阶段目录里改名，项目状态随之改名
    const flow = (await call(pmo, 'GET', '/stages?includeInactive=true')).json.data;
    const stages = (flow.stages as any[]).map((s) => ({
      stageCode: s.stageCode,
      name: s.name,
      sortOrder: s.sortOrder,
      isActive: s.isActive,
      projectStatusLabel: s.stageCode === 'INITIATION' ? '已立项' : s.projectStatusLabel,
    }));
    const saved = await call(pmo, 'PUT', '/stages', { stages });
    expect(saved.status).toBe(200);
    const p1After = (await call(pmo, 'GET', `/projects/${SEED_PROJ1_ID}`)).json.data;
    expect(p1After.progress.label).toBe('已立项');
  });

  test('project owner cannot move a project between batches', async () => {
    const res = await call(chen, 'PATCH', `/projects/${SEED_PROJ2_ID}`, { batchId: null });
    expect(res.status).toBe(403);
    // 不改批次时，负责人照常保存其他字段
    const same = await call(chen, 'PATCH', `/projects/${SEED_PROJ2_ID}`, {
      batchId: SEED_BATCH1_ID,
    });
    expect(same.status).toBe(200);
  });

  test('review kinds: add, deactivate by omission, and reject bad references', async () => {
    const current = (await call(pmo, 'GET', '/review-kinds?includeInactive=true')).json.data;
    const keep = (current.kinds as any[]).filter((k) => k.kindCode !== 'FINAL_ACCEPT_REVIEW');
    const saved = await call(pmo, 'PUT', '/review-kinds', {
      kinds: [
        ...keep,
        {
          kindCode: 'SECURITY_REVIEW',
          name: '安全专项评审',
          stageCode: 'DEVELOPMENT',
          allowLateJoin: false,
        },
      ],
    });
    expect(saved.status).toBe(200);
    expect(saved.json.data.revision).toBe(current.revision + 1);
    const all = saved.json.data.kinds as any[];
    expect(all.find((k) => k.kindCode === 'FINAL_ACCEPT_REVIEW').isActive).toBe(false);
    expect(all.find((k) => k.kindCode === 'SECURITY_REVIEW').defaultRetryPolicy.maxAttempts).toBe(
      3,
    );

    const activeOnly = (await call(chen, 'GET', '/review-kinds')).json.data.kinds as any[];
    expect(activeOnly.some((k) => k.kindCode === 'FINAL_ACCEPT_REVIEW')).toBe(false);

    const badStage = await call(pmo, 'PUT', '/review-kinds', {
      kinds: [{ kindCode: 'X_REVIEW', name: 'x', stageCode: 'NO_SUCH_STAGE' }],
    });
    expect(badStage.status).toBe(400);

    const badRubric = await call(pmo, 'PUT', '/review-kinds', {
      kinds: [
        {
          kindCode: 'X_REVIEW',
          name: 'x',
          stageCode: 'INITIATION',
          defaultRubricId: '00000000-0000-4000-8000-000000000000',
        },
      ],
    });
    expect(badRubric.status).toBe(400);
  });
});
