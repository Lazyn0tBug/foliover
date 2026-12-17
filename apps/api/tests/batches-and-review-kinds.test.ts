import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { SEED_PROJ1_ID, SEED_PROJ2_ID, SEED_BATCH1_ID } from './support/seed.ts';

describe('project batches and review kinds', () => {
  let api: ApiHarness;
  let pmo: string;
  let chen: string;

  beforeAll(async () => {
    api = await createApiHarness('batches');
    pmo = await api.login('pmo');
    chen = await api.login('chen_dev');
  });

  afterAll(async () => {
    await api.close();
  });

  test('seed has four review kinds; only the initiation kind allows late joining', async () => {
    const res = await api.call(chen, 'GET', '/review-kinds');
    expect(res.status).toBe(200);
    const kinds = res.json.data.kinds as any[];
    expect(kinds.map((k) => k.kindCode)).toEqual([
      'INIT_REVIEW',
      'DESIGN_REVIEW',
      'PRE_ACCEPT_REVIEW',
      'FINAL_ACCEPT_REVIEW',
    ]);
    expect(kinds.filter((k) => k.allowLateJoin).map((k) => k.kindCode)).toEqual(['INIT_REVIEW']);
    // v7.4：种类只管阶段与能否中途加入，不再带默认评分模型与再评约定
    expect(kinds[0].defaultRetryPolicy).toBeUndefined();
    expect(kinds[0].defaultRubricCode).toBeUndefined();
  });

  test('seed batch holds both seed projects and filters the project list', async () => {
    const list = await api.call(chen, 'GET', '/batches');
    expect(list.status).toBe(200);
    const seedBatch = (list.json.data.batches as any[]).find((b) => b.id === SEED_BATCH1_ID);
    expect(seedBatch.projectCount).toBe(2);

    const projects = await api.call(pmo, 'GET', `/projects?batchId=${SEED_BATCH1_ID}`);
    expect(projects.status).toBe(200);
    expect((projects.json.data as any[]).length).toBe(2);
    expect((projects.json.data as any[])[0].batchName).toBe(seedBatch.name);
  });

  test('only business admins maintain batches and kinds', async () => {
    const res = await api.call(chen, 'POST', '/batches', { batchCode: 'X1', name: 'x' });
    expect(res.status).toBe(403);
    const kinds = await api.call(chen, 'PUT', '/review-kinds', { kinds: [] });
    expect(kinds.status).toBe(403);
  });

  test('batches have no status: create, rename, bulk set, delete only when empty', async () => {
    const created = await api.call(pmo, 'POST', '/batches', {
      batchCode: 'b2026_02',
      name: '26 年第二批',
    });
    expect(created.status).toBe(200);
    const batch = created.json.data;
    expect(batch.batchCode).toBe('B2026_02');
    expect(batch.status).toBeUndefined();

    const dup = await api.call(pmo, 'POST', '/batches', { batchCode: 'B2026_02', name: '重复' });
    expect(dup.status).toBe(400);

    const renamed = await api.call(pmo, 'PATCH', `/batches/${batch.id}`, {
      name: '26 年第二批（补充）',
    });
    expect(renamed.status).toBe(200);
    expect(renamed.json.data.name).toBe('26 年第二批（补充）');

    // 在项目列表里勾选后批量设置批次
    const bulk = await api.call(pmo, 'PUT', '/projects/batch', {
      projectIds: [SEED_PROJ1_ID, SEED_PROJ2_ID],
      batchId: batch.id,
    });
    expect(bulk.status).toBe(200);
    expect(bulk.json.data.updated).toBe(2);
    const inNew = await api.call(pmo, 'GET', `/projects?batchId=${batch.id}`);
    expect((inNew.json.data as any[]).length).toBe(2);

    const busy = await api.call(pmo, 'DELETE', `/batches/${batch.id}`);
    expect(busy.status).toBe(409);
    expect(busy.json.code).toBe('INVALID_STATE_TRANSITION');

    const ownerBulk = await api.call(chen, 'PUT', '/projects/batch', {
      projectIds: [SEED_PROJ2_ID],
      batchId: null,
    });
    expect(ownerBulk.status).toBe(403);

    const badBatch = await api.call(pmo, 'PUT', '/projects/batch', {
      projectIds: [SEED_PROJ2_ID],
      batchId: '00000000-0000-4000-8000-000000000000',
    });
    expect(badBatch.status).toBe(400);

    const back = await api.call(pmo, 'PUT', '/projects/batch', {
      projectIds: [SEED_PROJ1_ID, SEED_PROJ2_ID],
      batchId: SEED_BATCH1_ID,
    });
    expect(back.status).toBe(200);

    const removed = await api.call(pmo, 'DELETE', `/batches/${batch.id}`);
    expect(removed.status).toBe(200);
    const list = await api.call(pmo, 'GET', '/batches');
    expect((list.json.data.batches as any[]).some((b) => b.id === batch.id)).toBe(false);

    // 单个项目移出批次再放回
    const cleared = await api.call(pmo, 'PATCH', `/projects/${SEED_PROJ2_ID}`, { batchId: null });
    expect(cleared.status).toBe(200);
    expect(cleared.json.data.batchId ?? null).toBeNull();
    const restored = await api.call(pmo, 'PATCH', `/projects/${SEED_PROJ2_ID}`, {
      batchId: SEED_BATCH1_ID,
    });
    expect(restored.status).toBe(200);
  });

  test('project status follows passed stage reviews, not a manual field', async () => {
    const list = (await api.call(pmo, 'GET', '/projects')).json.data as any[];
    const p1 = list.find((p) => p.id === SEED_PROJ1_ID);
    const p2 = list.find((p) => p.id === SEED_PROJ2_ID);
    expect(p1.status).toBeUndefined();
    expect(p1.progress).toEqual({ stageCode: 'INITIATION', label: '开始' });
    expect(p2.progress).toEqual({ stageCode: null, label: '未开始' });

    const started = (await api.call(pmo, 'GET', '/projects?progress=INITIATION')).json
      .data as any[];
    expect(started.map((p) => p.id)).toEqual([SEED_PROJ1_ID]);
    const notStarted = (await api.call(pmo, 'GET', '/projects?progress=NONE')).json.data as any[];
    expect(notStarted.map((p) => p.id)).toEqual([SEED_PROJ2_ID]);

    const detail = await api.call(pmo, 'GET', `/projects/${SEED_PROJ1_ID}`);
    expect(detail.json.data.progress.label).toBe('开始');

    // 一个手工状态字段会被忽略，状态不变
    const manual = await api.call(pmo, 'PATCH', `/projects/${SEED_PROJ2_ID}`, {
      status: 'ARCHIVED',
    });
    expect(manual.status).toBe(200);
    const p2After = (await api.call(pmo, 'GET', `/projects/${SEED_PROJ2_ID}`)).json.data;
    expect(p2After.progress.label).toBe('未开始');

    // 阶段目录里改名，项目状态随之改名
    const flow = (await api.call(pmo, 'GET', '/stages?includeInactive=true')).json.data;
    const stages = (flow.stages as any[]).map((s) => ({
      stageCode: s.stageCode,
      name: s.name,
      sortOrder: s.sortOrder,
      isActive: s.isActive,
      projectStatusLabel: s.stageCode === 'INITIATION' ? '已立项' : s.projectStatusLabel,
    }));
    const saved = await api.call(pmo, 'PUT', '/stages', { stages });
    expect(saved.status).toBe(200);
    const p1After = (await api.call(pmo, 'GET', `/projects/${SEED_PROJ1_ID}`)).json.data;
    expect(p1After.progress.label).toBe('已立项');
  });

  test('project owner cannot move a project between batches', async () => {
    const res = await api.call(chen, 'PATCH', `/projects/${SEED_PROJ2_ID}`, { batchId: null });
    expect(res.status).toBe(403);
    // 不改批次时，负责人照常保存其他字段
    const same = await api.call(chen, 'PATCH', `/projects/${SEED_PROJ2_ID}`, {
      batchId: SEED_BATCH1_ID,
    });
    expect(same.status).toBe(200);
  });

  test('review kinds: add, deactivate by omission, and reject bad references', async () => {
    const current = (await api.call(pmo, 'GET', '/review-kinds?includeInactive=true')).json.data;
    const keep = (current.kinds as any[]).filter((k) => k.kindCode !== 'FINAL_ACCEPT_REVIEW');
    const saved = await api.call(pmo, 'PUT', '/review-kinds', {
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
    expect(all.find((k) => k.kindCode === 'SECURITY_REVIEW').stageCode).toBe('DEVELOPMENT');

    const activeOnly = (await api.call(chen, 'GET', '/review-kinds')).json.data.kinds as any[];
    expect(activeOnly.some((k) => k.kindCode === 'FINAL_ACCEPT_REVIEW')).toBe(false);

    const badStage = await api.call(pmo, 'PUT', '/review-kinds', {
      kinds: [{ kindCode: 'X_REVIEW', name: 'x', stageCode: 'NO_SUCH_STAGE' }],
    });
    expect(badStage.status).toBe(400);
  });
});
