import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { API_BASE, createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { SEED_PROJECT_SET1_ID, SEED_USER_IDS } from './support/seed.ts';

describe('initiation confirmation, return, and owner withdraw', () => {
  let api: ApiHarness;
  let pmo: string;
  let chen: string;
  let zhang: string;

  beforeAll(async () => {
    api = await createApiHarness('initiation-confirmation');
    pmo = await api.login('pmo');
    chen = await api.login('chen_dev');
    zhang = await api.login('zhang_arch');
  });

  afterAll(async () => {
    await api.close();
  });

  const makeProject = async (code: string, memberIds: string[] = []) => {
    const res = await api.call(pmo, 'POST', '/projects', {
      projectCode: code,
      projectSetId: SEED_PROJECT_SET1_ID,
      name: `立项测试 ${code}`,
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: SEED_USER_IDS.chen_dev,
      visibilityScope: 'PUBLIC_INTERNAL',
      memberIds,
    });
    expect(res.status).toBe(200);
    return res.json.data.id as string;
  };

  const addProjectLinkMaterial = async (projectId: string, title: string) => {
    const kinds = await api.call(pmo, 'GET', '/material-kinds');
    expect(kinds.status).toBe(200);
    const kindCode = (kinds.json.data.materialKinds as any[])[0].code as string;
    const form = new FormData();
    form.set('materialKindCode', kindCode);
    form.set('form', 'LINK');
    form.set('title', title);
    form.set('url', 'https://intranet.foliover.local/approval/001');
    const res = await api.app.request(`${API_BASE}/projects/${projectId}/materials`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pmo}` },
      body: form,
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    const copies = (json.data.groups as any[]).flatMap((g) => g.copies as any[]);
    return copies[0].latest.id as string;
  };

  test('initiation confirmation requires material for INITIATED and moves project to DAILY', async () => {
    const projectId = await makeProject('PRJ-INIT-OK');
    const before = await api.call(pmo, 'GET', `/projects/${projectId}`);
    expect(before.json.data.progress.stageCode).toBe('INITIATION');
    expect(before.json.data.progress.outcome).toBe('ONGOING');

    // 未选依据资料不能登记已立项
    const noMat = await api.call(pmo, 'POST', `/projects/${projectId}/initiation/confirm`, {
      result: 'INITIATED',
      materialIds: [],
    });
    expect(noMat.status).toBe(400);

    const matId = await addProjectLinkMaterial(projectId, '立项批复文件');
    const ok = await api.call(pmo, 'POST', `/projects/${projectId}/initiation/confirm`, {
      result: 'INITIATED',
      materialIds: [matId],
      note: '批复通过',
    });
    expect(ok.status).toBe(200);

    const after = await api.call(pmo, 'GET', `/projects/${projectId}`);
    expect(after.json.data.progress.stageCode).toBe('DAILY');
    expect(after.json.data.progress.outcome).toBe('ONGOING');

    // 重复登记被拒绝
    const dup = await api.call(pmo, 'POST', `/projects/${projectId}/initiation/confirm`, {
      result: 'NOT_INITIATED',
      note: '重复登记',
    });
    expect(dup.status).toBe(409);
  });

  test('business admin return sets NOT_INITIATED and excludes project from new tasks', async () => {
    const projectId = await makeProject('PRJ-INIT-RET');
    const ret = await api.call(pmo, 'POST', `/projects/${projectId}/initiation/return`, {
      reason: '预算与范围不符合年度计划',
    });
    expect(ret.status).toBe(200);

    const after = await api.call(pmo, 'GET', `/projects/${projectId}`);
    expect(after.json.data.progress.outcome).toBe('NOT_INITIATED');
    expect(after.json.data.progress.stageCode).toBeNull();

    // 查询立项记录可见
    const hist = await api.call(chen, 'GET', `/projects/${projectId}/initiation`);
    expect(hist.status).toBe(200);
    expect(hist.json.data.records).toHaveLength(1);
    expect(hist.json.data.records[0].result).toBe('RETURNED');

    // 此后项目集新建任务不再包含该未立项项目
    const tree = await api.call(pmo, 'GET', `/project-sets/${SEED_PROJECT_SET1_ID}/tasks`);
    const initStage = (tree.json.data.tasks as any[]).find((t) => t.templateCode === 'INITIATION');
    const added = await api.call(pmo, 'POST', `/project-sets/${SEED_PROJECT_SET1_ID}/tasks`, {
      templateCode: 'INIT_REVIEW',
      parentId: initStage.id,
      name: '退回后新建的立项评审',
    });
    expect(added.status).toBe(200);
    const afterTree = await api.call(pmo, 'GET', `/project-sets/${SEED_PROJECT_SET1_ID}/tasks`);
    const inNewTask = (afterTree.json.data.taskItems as any[]).some(
      (i) => i.taskId === added.json.data.id && i.projectId === projectId,
    );
    expect(inNewTask).toBe(false);
  });

  test('only project OWNER can withdraw; non-owner member is rejected with 403', async () => {
    const projectId = await makeProject('PRJ-INIT-WD', [SEED_USER_IDS.zhang_arch]);

    // 普通成员不能撤回
    const forbidden = await api.call(zhang, 'POST', `/projects/${projectId}/initiation/withdraw`, {
      reason: '非负责人尝试撤回',
    });
    expect(forbidden.status).toBe(403);

    // 项目负责人（chen_dev）可以主动撤回
    const wd = await api.call(chen, 'POST', `/projects/${projectId}/initiation/withdraw`, {
      reason: '团队调整，主动撤回立项申请',
    });
    expect(wd.status).toBe(200);

    const after = await api.call(pmo, 'GET', `/projects/${projectId}`);
    expect(after.json.data.progress.outcome).toBe('NOT_INITIATED');
    expect(after.json.data.progress.stageCode).toBeNull();
  });
});
