import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { SEED_PROJ1_ID, SEED_PROJ2_ID, SEED_PROJECT_SET1_ID } from './support/seed.ts';

describe('project projectSets and review kinds', () => {
  let api: ApiHarness;
  let pmo: string;
  let chen: string;

  beforeAll(async () => {
    api = await createApiHarness('projectSets');
    pmo = await api.login('pmo');
    chen = await api.login('chen_dev');
  });

  afterAll(async () => {
    await api.close();
  });

  test('review kinds are the review task templates, with their stage and default model', async () => {
    const res = await api.call(chen, 'GET', '/review-kinds');
    expect(res.status).toBe(200);
    const kinds = res.json.data.kinds as any[];
    expect(kinds.map((k) => [k.kindCode, k.stageCode])).toEqual([
      ['INIT_TECH_REVIEW', 'INITIATION'],
      ['INIT_BIZ_REVIEW', 'INITIATION'],
      ['INIT_REVIEW', 'INITIATION'],
      ['DESIGN_REVIEW', 'DAILY'],
      ['PRE_ACCEPT_REVIEW', 'INITIAL_ACCEPTANCE'],
      ['FINAL_ACCEPT_REVIEW', 'FINAL_ACCEPTANCE'],
    ]);
    expect(kinds.filter((k) => k.allowLateJoin).map((k) => k.kindCode)).toEqual(['INIT_REVIEW']);
    // 技术、商务评审默认用建议性评审模型，系统设计评审用文档评审模型，其余用验收评审模型
    expect(kinds.map((k) => k.defaultReviewModelId.slice(-2))).toEqual([
      '03',
      '03',
      '01',
      '02',
      '01',
      '01',
    ]);
    // 评审种类只读：维护在任务模板
    const put = await api.call(pmo, 'PUT', '/review-kinds', { kinds: [] });
    expect(put.status).toBe(404);
  });

  test('seed projectSet holds both seed projects and filters the project list', async () => {
    const list = await api.call(chen, 'GET', '/project-sets');
    expect(list.status).toBe(200);
    const seedProjectSet = (list.json.data.projectSets as any[]).find(
      (b) => b.id === SEED_PROJECT_SET1_ID,
    );
    expect(seedProjectSet.projectCount).toBe(2);

    const projects = await api.call(pmo, 'GET', `/projects?projectSetId=${SEED_PROJECT_SET1_ID}`);
    expect(projects.status).toBe(200);
    expect((projects.json.data as any[]).length).toBe(2);
    expect((projects.json.data as any[])[0].projectSetName).toBe(seedProjectSet.name);
  });

  test('only business admins maintain projectSets', async () => {
    const res = await api.call(chen, 'POST', '/project-sets', { code: 'X1', name: 'x' });
    expect(res.status).toBe(403);
  });

  test('project sets: create, rename, move projects, delete only when empty', async () => {
    const created = await api.call(pmo, 'POST', '/project-sets', {
      code: 'b2026_02',
      name: '26 年第二批',
    });
    expect(created.status).toBe(200);
    const projectSet = created.json.data;
    expect(projectSet.code).toBe('B2026_02');
    expect(projectSet.status).toBeUndefined();

    const dup = await api.call(pmo, 'POST', '/project-sets', { code: 'B2026_02', name: '重复' });
    expect(dup.status).toBe(400);

    const renamed = await api.call(pmo, 'PATCH', `/project-sets/${projectSet.id}`, {
      name: '26 年第二批（补充）',
    });
    expect(renamed.status).toBe(200);
    expect(renamed.json.data.name).toBe('26 年第二批（补充）');

    // 在项目列表里勾选后批量移到另一个项目集
    const bulk = await api.call(pmo, 'PUT', '/projects/project-set', {
      projectIds: [SEED_PROJ1_ID, SEED_PROJ2_ID],
      projectSetId: projectSet.id,
    });
    expect(bulk.status).toBe(200);
    expect(bulk.json.data.updated).toBe(2);
    const inNew = await api.call(pmo, 'GET', `/projects?projectSetId=${projectSet.id}`);
    expect((inNew.json.data as any[]).length).toBe(2);

    const busy = await api.call(pmo, 'DELETE', `/project-sets/${projectSet.id}`);
    expect(busy.status).toBe(409);
    expect(busy.json.code).toBe('INVALID_STATE_TRANSITION');

    const ownerBulk = await api.call(chen, 'PUT', '/projects/project-set', {
      projectIds: [SEED_PROJ2_ID],
      projectSetId: SEED_PROJECT_SET1_ID,
    });
    expect(ownerBulk.status).toBe(403);
    // 不能移出项目集
    const outOfSet = await api.call(pmo, 'PUT', '/projects/project-set', {
      projectIds: [SEED_PROJ2_ID],
      projectSetId: null,
    });
    expect(outOfSet.status).toBe(400);

    const badProjectSet = await api.call(pmo, 'PUT', '/projects/project-set', {
      projectIds: [SEED_PROJ2_ID],
      projectSetId: '00000000-0000-4000-8000-000000000000',
    });
    expect(badProjectSet.status).toBe(400);

    const back = await api.call(pmo, 'PUT', '/projects/project-set', {
      projectIds: [SEED_PROJ1_ID, SEED_PROJ2_ID],
      projectSetId: SEED_PROJECT_SET1_ID,
    });
    expect(back.status).toBe(200);

    const removed = await api.call(pmo, 'DELETE', `/project-sets/${projectSet.id}`);
    expect(removed.status).toBe(200);
    const list = await api.call(pmo, 'GET', '/project-sets');
    expect((list.json.data.projectSets as any[]).some((b) => b.id === projectSet.id)).toBe(false);

    // 单个项目不能移出项目集；新建项目必须指定项目集
    const cleared = await api.call(pmo, 'PATCH', `/projects/${SEED_PROJ2_ID}`, {
      projectSetId: null,
    });
    expect(cleared.status).toBe(400);
    const noSet = await api.call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-NO-SET',
      name: '没有项目集的项目',
      deptCode: 'DEPT_RD',
      industryCode: 'IND_MFG',
    });
    expect(noSet.status).toBe(400);
  });

  test('current stage and outcome are derived from review results, not a manual field', async () => {
    const list = (await api.call(pmo, 'GET', '/projects')).json.data as any[];
    const p1 = list.find((p) => p.id === SEED_PROJ1_ID);
    const p2 = list.find((p) => p.id === SEED_PROJ2_ID);
    expect(p1.status).toBeUndefined();
    expect(p1.currentStageCode).toBeUndefined();
    // 项目一的立项评审已通过，进入日常管理；项目二还在立项
    expect(p1.progress).toEqual({ stageCode: 'DAILY', outcome: 'ONGOING', label: '日常管理' });
    expect(p2.progress).toEqual({ stageCode: 'INITIATION', outcome: 'ONGOING', label: '立项' });

    const daily = (await api.call(pmo, 'GET', '/projects?progress=DAILY')).json.data as any[];
    expect(daily.map((p) => p.id)).toEqual([SEED_PROJ1_ID]);
    const initiation = (await api.call(pmo, 'GET', '/projects?progress=INITIATION')).json
      .data as any[];
    expect(initiation.map((p) => p.id)).toEqual([SEED_PROJ2_ID]);
    const terminated = (await api.call(pmo, 'GET', '/projects?progress=TERMINATED')).json
      .data as any[];
    expect(terminated).toEqual([]);

    const detail = await api.call(pmo, 'GET', `/projects/${SEED_PROJ1_ID}`);
    expect(detail.json.data.progress.label).toBe('日常管理');
    expect(detail.json.data.stages).toHaveLength(5);

    // 手工的状态或当前环节字段会被忽略，项目进展不变
    const manual = await api.call(pmo, 'PATCH', `/projects/${SEED_PROJ2_ID}`, {
      status: 'ARCHIVED',
      currentStageCode: 'FINAL_ACCEPTANCE',
    });
    expect(manual.status).toBe(200);
    const p2After = (await api.call(pmo, 'GET', `/projects/${SEED_PROJ2_ID}`)).json.data;
    expect(p2After.progress.label).toBe('立项');
  });

  test('project owner cannot move a project between projectSets', async () => {
    const other = await api.call(pmo, 'POST', '/project-sets', { code: 'B_OWNER', name: '另一批' });
    const res = await api.call(chen, 'PATCH', `/projects/${SEED_PROJ2_ID}`, {
      projectSetId: other.json.data.id,
    });
    expect(res.status).toBe(403);
    // 不改项目集时，负责人照常保存其他字段
    const same = await api.call(chen, 'PATCH', `/projects/${SEED_PROJ2_ID}`, {
      projectSetId: SEED_PROJECT_SET1_ID,
    });
    expect(same.status).toBe(200);
  });
});
