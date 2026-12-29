import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { SEED_PROJECT_SET1_ID } from './support/seed.ts';

describe('task trees of project sets', () => {
  let api: ApiHarness;
  let pmo: string;
  let chen: string;

  beforeAll(async () => {
    api = await createApiHarness('projectTasks');
    pmo = await api.login('pmo');
    chen = await api.login('chen_dev');
  });

  afterAll(async () => {
    await api.close();
  });

  const treeOf = async (projectSetId: string) =>
    (await api.call(pmo, 'GET', `/project-sets/${projectSetId}/tasks`)).json.data as {
      tasks: any[];
      metaTasks: any[];
      materialLists: any[];
    };
  const byCode = (tasks: any[], code: string) => tasks.find((t) => t.templateCode === code);

  test('the seed project set has the task tree copied from the templates', async () => {
    const res = await api.call(chen, 'GET', `/project-sets/${SEED_PROJECT_SET1_ID}/tasks`);
    expect(res.status).toBe(200);
    const { tasks, metaTasks, materialLists } = res.json.data;
    expect(tasks).toHaveLength(20);
    // 上级在前：研发管理第一个，立项及其下的任务依次排开
    expect(tasks[0].templateCode).toBe('RD_MANAGEMENT');
    expect(tasks.slice(1, 7).map((t: any) => t.templateCode)).toEqual([
      'INITIATION',
      'INIT_PREP',
      'INIT_TECH_REVIEW',
      'INIT_BIZ_REVIEW',
      'INIT_REVIEW',
      'INIT_CONFIRM',
    ]);
    expect(byCode(tasks, 'INITIATION')).toMatchObject({ isRequired: true, taskKind: 'STAGE' });
    expect(byCode(tasks, 'INIT_REVIEW').predecessorIds).toEqual([byCode(tasks, 'INIT_PREP').id]);
    expect(byCode(tasks, 'INITIATION').exitTaskIds).toEqual([byCode(tasks, 'INIT_CONFIRM').id]);
    const review = byCode(tasks, 'DESIGN_REVIEW');
    expect(metaTasks.filter((m: any) => m.taskId === review.id).length).toBeGreaterThan(5);
    // 种子里已开评的系统设计评审，材料清单已发布，项目人员看得到；
    // 还在编辑中的清单（如终验评审）只有业务管理员看得到
    const list = materialLists.find((l: any) => l.taskId === review.id);
    expect(list).toMatchObject({ sourceSetCode: 'DESIGN_REVIEW_SET', status: 'PUBLISHED' });
    const finalReview = byCode(tasks, 'FINAL_ACCEPT_REVIEW');
    expect(materialLists.find((l: any) => l.taskId === finalReview.id)).toBeUndefined();
    const adminView = await treeOf(SEED_PROJECT_SET1_ID);
    expect(adminView.materialLists.find((l: any) => l.taskId === finalReview.id)).toMatchObject({
      sourceSetCode: 'FINAL_ACCEPT_SET',
      status: 'EDITING',
    });
    expect(list.entries.map((e: any) => e.materialKindCode)).toEqual([
      'REQUIREMENTS',
      'SYSTEM_DESIGN',
      'SIGNED_SHEET',
    ]);
  });

  test('creating a project set copies the current templates; later template edits do not change it', async () => {
    const created = await api.call(pmo, 'POST', '/project-sets', {
      code: 'T_TREE',
      name: '任务树',
    });
    expect(created.status).toBe(200);
    const id = created.json.data.id as string;
    const before = await treeOf(id);
    expect(before.tasks).toHaveLength(20);

    // 停用一个模板：已建的项目集不变，之后新建的不再复制它
    const off = await api.call(pmo, 'PATCH', '/task-templates/INCOME_AUDIT', { isActive: false });
    expect(off.status).toBe(400); // 收入稽核是终验评审的前置任务，停用前要先去掉
    const unlink = await api.call(pmo, 'PATCH', '/task-templates/FINAL_ACCEPT_REVIEW', {
      predecessorCodes: ['OUTCOME_CHECK'],
    });
    expect(unlink.status).toBe(200);
    expect(
      (await api.call(pmo, 'PATCH', '/task-templates/INCOME_AUDIT', { isActive: false })).status,
    ).toBe(200);
    expect((await treeOf(id)).tasks).toHaveLength(20);
    const next = await api.call(pmo, 'POST', '/project-sets', {
      code: 'T_TREE2',
      name: '任务树二',
    });
    const after = await treeOf(next.json.data.id);
    expect(after.tasks).toHaveLength(19);
    expect(byCode(after.tasks, 'INCOME_AUDIT')).toBeUndefined();
    expect(byCode(after.tasks, 'FINAL_ACCEPT_REVIEW').predecessorIds).toEqual([
      byCode(after.tasks, 'OUTCOME_CHECK').id,
    ]);
    // 恢复，免得影响其他用例
    await api.call(pmo, 'PATCH', '/task-templates/INCOME_AUDIT', { isActive: true });
    await api.call(pmo, 'PATCH', '/task-templates/FINAL_ACCEPT_REVIEW', {
      predecessorCodes: ['OUTCOME_CHECK', 'INCOME_AUDIT'],
    });

    const audit = await api.call(
      pmo,
      'GET',
      `/admin/audit-logs?action=PROJECT_SET_CREATED&targetId=${id}&pageSize=50`,
    );
    expect(audit.json.data.items[0].diffSnapshot.taskCount).toBe(20);
  });

  test('business admins add, edit and discard tasks', async () => {
    const id = SEED_PROJECT_SET1_ID;
    const forbidden = await api.call(chen, 'POST', `/project-sets/${id}/tasks`, {
      templateCode: 'INIT_REVIEW',
    });
    expect(forbidden.status).toBe(403);

    const added = await api.call(pmo, 'POST', `/project-sets/${id}/tasks`, {
      templateCode: 'init_review',
      name: '立项评审（补评）',
    });
    expect(added.status).toBe(200);
    const extra = added.json.data;
    let tasks = (await treeOf(id)).tasks;
    expect(tasks).toHaveLength(21);
    expect(extra).toMatchObject({
      name: '立项评审（补评）',
      parentId: byCode(tasks, 'INITIATION').id,
      predecessorIds: [byCode(tasks, 'INIT_PREP').id],
      isRequired: false,
    });

    const edited = await api.call(pmo, 'PATCH', `/project-sets/${id}/tasks/${extra.id}`, {
      sortOrder: 6,
      predecessorIds: [byCode(tasks, 'INIT_PREP').id, byCode(tasks, 'INIT_REVIEW').id],
    });
    expect(edited.status).toBe(200);
    expect(edited.json.data.predecessorIds).toHaveLength(2);
    const loop = await api.call(
      pmo,
      'PATCH',
      `/project-sets/${id}/tasks/${byCode(tasks, 'INIT_PREP').id}`,
      { predecessorIds: [extra.id] },
    );
    expect(loop.status).toBe(400);
    expect(loop.json.message).toContain('成环');

    // 必要的环节先改为不必要才能废弃；有前置关系的也不能
    const stage = byCode(tasks, 'INITIATION');
    const required = await api.call(pmo, 'POST', `/project-sets/${id}/tasks/${stage.id}/discard`, {
      reason: '不需要',
    });
    expect(required.status).toBe(400);
    expect(required.json.message).toContain('请先改为不必要');
    const prep = byCode(tasks, 'INIT_PREP');
    const depended = await api.call(pmo, 'POST', `/project-sets/${id}/tasks/${prep.id}/discard`, {
      reason: '不需要',
    });
    expect(depended.status).toBe(400);
    expect(depended.json.message).toContain('立项评审');

    const noReason = await api.call(pmo, 'POST', `/project-sets/${id}/tasks/${extra.id}/discard`, {
      reason: ' ',
    });
    expect(noReason.status).toBe(400);
    const discarded = await api.call(pmo, 'POST', `/project-sets/${id}/tasks/${extra.id}/discard`, {
      reason: '补评取消',
    });
    expect(discarded.status).toBe(200);
    expect(discarded.json.data.discarded).toBe(1);
    const left = await treeOf(id);
    tasks = left.tasks;
    expect(tasks).toHaveLength(20);
    expect(left.metaTasks.some((m: any) => m.taskId === extra.id)).toBe(false);

    const audit = await api.call(
      pmo,
      'GET',
      `/admin/audit-logs?action=PROJECT_SET_TASK_DISCARDED&targetId=${extra.id}&pageSize=50`,
    );
    expect(audit.json.data.items[0].reason).toBe('补评取消');
  });

  test('task templates carry the required flag and predecessors', async () => {
    const list = (await api.call(pmo, 'GET', '/task-templates')).json.data.taskTemplates as any[];
    expect(list.find((t) => t.code === 'DAILY')).toMatchObject({
      isRequired: true,
      predecessorCodes: [],
    });
    expect(list.find((t) => t.code === 'INIT_CONFIRM').predecessorCodes).toEqual(['INIT_REVIEW']);
    const stagePred = await api.call(pmo, 'PATCH', '/task-templates/DAILY', {
      predecessorCodes: ['INIT_CONFIRM'],
    });
    expect(stagePred.status).toBe(400);
  });
});
