import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { API_BASE, createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { SEED_USER_IDS } from './support/seed.ts';

describe('tasks split by project: meta tasks, project tasks and my todos', () => {
  let api: ApiHarness;
  let pmo: string;
  let chen: string;
  let li: string;
  let setId: string;
  let p1: string;
  let p2: string;

  beforeAll(async () => {
    api = await createApiHarness('taskProgress');
    pmo = await api.login('pmo');
    chen = await api.login('chen_dev');
    li = await api.login('li_sec');
    const set = await api.call(pmo, 'POST', '/project-sets', { code: 'T_RUN', name: '执行测试' });
    setId = set.json.data.id;
    p1 = await createProject('PRJ-RUN-1', 'chen_dev');
    p2 = await createProject('PRJ-RUN-2', 'li_sec');
  });

  afterAll(async () => {
    await api.close();
  });

  async function createProject(code: string, owner: 'chen_dev' | 'li_sec') {
    const res = await api.call(pmo, 'POST', '/projects', {
      projectCode: code,
      name: `执行测试 ${code}`,
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: SEED_USER_IDS[owner],
      visibilityScope: 'PUBLIC_INTERNAL',
      memberIds: [SEED_USER_IDS[owner]],
      projectSetId: setId,
    });
    expect(res.status).toBe(200);
    return res.json.data.id as string;
  }

  const board = async (token = pmo) =>
    (await api.call(token, 'GET', `/project-sets/${setId}/tasks`)).json.data as any;
  const task = (b: any, code: string) => b.tasks.find((t: any) => t.templateCode === code);
  const metaOf = (b: any, code: string, metaCode: string) =>
    b.metaTasks.find((m: any) => m.taskId === task(b, code).id && m.templateCode === metaCode);
  const url = (b: any, code: string) => `/project-sets/${setId}/tasks/${task(b, code).id}`;
  // 只看本测试的项目集（种子项目集里已开评的评审任务也有待办）
  const todos = async (token: string) =>
    ((await api.call(token, 'GET', '/todos/tasks')).json.data as any[]).filter(
      (g) => g.projectSetId === setId,
    );
  const titles = async (token: string) =>
    ((await api.call(token, 'GET', '/notifications?pageSize=50')).json.data.items as any[]).map(
      (n) => n.title as string,
    );

  test('projects join every task; the board counts per project', async () => {
    const b = await board();
    expect(b.projects).toHaveLength(2);
    expect(b.summaries[task(b, 'INIT_PREP').id]).toEqual({ status: 'READY', done: 0, total: 2 });
    expect(b.summaries[task(b, 'INIT_REVIEW').id].status).toBe('WAITING');
    expect(b.projectStatuses[task(b, 'INITIATION').id][p1]).toBe('READY');
    // 项目人员只看到本人所在项目的那一份
    const mine = await board(chen);
    expect(mine.projects.map((p: any) => p.id)).toEqual([p1]);
    expect(mine.taskItems.every((r: any) => r.projectId === p1)).toBe(true);
  });

  test('business admins start a task; project members wait until then', async () => {
    let b = await board();
    // 任务都没开始：待办为空，开始任务由业务管理员在任务树上办理第一项元任务
    expect(await todos(chen)).toEqual([]);
    expect(await todos(pmo)).toEqual([]);

    const notice = metaOf(b, 'INIT_PREP', 'INIT_NOTICE');
    const path = `${url(b, 'INIT_PREP')}/meta-tasks/${notice.id}/complete`;
    expect((await api.call(chen, 'POST', path, { note: 'x' })).status).toBe(403);
    const noNote = await api.call(pmo, 'POST', path, {});
    expect(noNote.status).toBe(400);
    expect(noNote.json.message).toContain('请填写提供的资料说明');
    expect((await api.call(pmo, 'POST', path, { note: '通知已发出' })).status).toBe(200);

    b = await board();
    expect(task(b, 'INIT_PREP').startedAt).toBeTruthy();
    // 开始后，其余的业务管理员元任务进待办
    const prep = (await todos(pmo)).find((g) => g.taskId === task(b, 'INIT_PREP').id);
    expect(prep.items.map((i: any) => i.name)).toEqual(['立项要求']);
    expect(b.summaries[task(b, 'INIT_PREP').id].status).toBe('IN_PROGRESS');
    // 立项通知完成时通知项目人员
    expect(await titles(chen)).toContain('已完成：立项准备 · 立项通知');
    expect(await titles(li)).toContain('已完成：立项准备 · 立项通知');
  });

  test('predecessors are checked per project; members act only on their own project', async () => {
    let b = await board();
    // 项目一的立项准备完成；项目二还没有
    expect(
      (await api.call(pmo, 'POST', `${url(b, 'INIT_PREP')}/projects/${p1}/complete`, {})).status,
    ).toBe(200);
    const publish = metaOf(b, 'INIT_TECH_REVIEW', 'PUBLISH_MATERIAL_REQ');
    expect(
      (
        await api.call(
          pmo,
          'POST',
          `${url(b, 'INIT_TECH_REVIEW')}/meta-tasks/${publish.id}/complete`,
          { note: '材料要求已发布' },
        )
      ).status,
    ).toBe(200);

    b = await board();
    expect(b.summaries[task(b, 'INIT_PREP').id]).toEqual({
      status: 'IN_PROGRESS',
      done: 1,
      total: 2,
    });
    expect(b.projectStatuses[task(b, 'INIT_TECH_REVIEW').id]).toEqual({
      [p1]: 'IN_PROGRESS',
      [p2]: 'WAITING',
    });
    const chenTodos = await todos(chen);
    const group = chenTodos.find((g) => g.taskId === task(b, 'INIT_TECH_REVIEW').id);
    expect(group.items).toEqual([expect.objectContaining({ name: '提交评审材料', projectId: p1 })]);
    expect(await todos(li)).toEqual([]);

    const submit = metaOf(b, 'INIT_TECH_REVIEW', 'SUBMIT_REVIEW_MATERIALS');
    const path = `${url(b, 'INIT_TECH_REVIEW')}/meta-tasks/${submit.id}/complete`;
    expect((await api.call(chen, 'POST', path, { projectId: p2, note: 'x' })).status).toBe(403);
    const blocked = await api.call(li, 'POST', path, { projectId: p2, note: 'x' });
    expect(blocked.status).toBe(400);
    expect(blocked.json.message).toContain('本项目的前置任务「立项准备」还没有完成');
    // 按材料清单提交：本项目还没有立项申报书，不能完成；提交后即可（不必另填说明）
    const missing = await api.call(chen, 'POST', path, { projectId: p1 });
    expect(missing.status).toBe(400);
    expect(missing.json.message).toContain('本项目还缺 1 项必需的材料：「立项申报书」');
    const form = new FormData();
    for (const [k, v] of Object.entries({
      materialKindCode: 'APPLICATION',
      form: 'LINK',
      url: 'https://docs.example/apply',
    })) {
      form.set(k, v);
    }
    const provided = await api.app.request(`${API_BASE}/projects/${p1}/materials`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chen}` },
      body: form,
    });
    expect(provided.status).toBe(200);
    expect((await api.call(chen, 'POST', path, { projectId: p1 })).status).toBe(200);
    expect(await titles(pmo)).toContain(
      '已完成：立项技术评审 · 提交评审材料（执行测试 PRJ-RUN-1）',
    );

    // 后续任务在项目一已经有进展，立项准备在项目一不能撤回
    const undo = await api.call(pmo, 'POST', `${url(b, 'INIT_PREP')}/projects/${p1}/undo`, {
      reason: '点错',
    });
    expect(undo.status).toBe(400);
    expect(undo.json.message).toContain('后续任务「立项技术评审」在本项目已经开始');

    // 撤回项目人员的完成：须填原因，审计留痕
    const undoMeta = await api.call(
      pmo,
      'POST',
      `${url(b, 'INIT_TECH_REVIEW')}/meta-tasks/${submit.id}/undo`,
      { projectId: p1, reason: '材料不全，退回重交' },
    );
    expect(undoMeta.status).toBe(200);
    const audit = await api.call(
      pmo,
      'GET',
      `/admin/audit-logs?action=META_TASK_UNDONE&targetId=${submit.id}&pageSize=10`,
    );
    expect(audit.json.data.items[0].reason).toBe('材料不全，退回重交');
  });

  test('removed projects do not count; new projects join only unfinished tasks', async () => {
    let b = await board();
    const removed = await api.call(pmo, 'POST', `${url(b, 'INIT_PREP')}/projects/${p2}/remove`, {
      reason: '形式审查未通过',
    });
    expect(removed.status).toBe(200);
    b = await board();
    expect(b.summaries[task(b, 'INIT_PREP').id]).toEqual({ status: 'DONE', done: 1, total: 1 });
    expect(b.projectStatuses[task(b, 'INIT_PREP').id][p2]).toBe('REMOVED');

    const p3 = await createProject('PRJ-RUN-3', 'chen_dev');
    b = await board();
    const joined = (code: string) =>
      b.taskItems.some((r: any) => r.taskId === task(b, code).id && r.projectId === p3);
    expect(joined('INIT_PREP')).toBe(false);
    expect(joined('INIT_TECH_REVIEW')).toBe(true);
    expect(b.summaries[task(b, 'INIT_TECH_REVIEW').id].total).toBe(3);

    // 放回之后又计入
    expect(
      (await api.call(pmo, 'POST', `${url(b, 'INIT_PREP')}/projects/${p2}/restore`, {})).status,
    ).toBe(200);
    b = await board();
    expect(b.summaries[task(b, 'INIT_PREP').id]).toEqual({
      status: 'IN_PROGRESS',
      done: 1,
      total: 2,
    });
  });

  test('meta tasks can be adjusted until they have a completion record', async () => {
    const b = await board();
    const base = `${url(b, 'INIT_TECH_REVIEW')}/meta-tasks`;
    const noPhase = await api.call(pmo, 'POST', base, { name: '补充答辩' });
    expect(noPhase.status).toBe(400);
    const added = await api.call(pmo, 'POST', base, {
      name: '补充答辩',
      phase: 'EXECUTE',
      actor: 'PROJECT_MEMBER',
      notifyRoles: ['PROJECT_MEMBER'],
      notifyMemberScope: 'OWNER',
    });
    expect(added.status).toBe(200);
    const id = added.json.data.id as string;
    expect(added.json.data).toMatchObject({ notifyAt: 'DONE', notifyMemberScope: 'OWNER' });

    const badAdmin = await api.call(pmo, 'PATCH', `${base}/${id}`, {
      notifyRoles: ['BIZ_ADMIN'],
      notifyAdminIds: [SEED_USER_IDS.chen_dev],
    });
    expect(badAdmin.status).toBe(400);
    expect((await api.call(pmo, 'PATCH', `${base}/${id}`, { isRequired: true })).status).toBe(200);
    const required = await api.call(pmo, 'DELETE', `${base}/${id}`);
    expect(required.status).toBe(400);
    expect(required.json.message).toContain('改为不必要');
    expect((await api.call(pmo, 'PATCH', `${base}/${id}`, { isRequired: false })).status).toBe(200);
    expect((await api.call(pmo, 'DELETE', `${base}/${id}`)).status).toBe(200);

    // 已经完成的元任务不能再改
    const publish = metaOf(b, 'INIT_TECH_REVIEW', 'PUBLISH_MATERIAL_REQ');
    const locked = await api.call(pmo, 'PATCH', `${base}/${publish.id}`, { name: '改名' });
    expect(locked.status).toBe(400);
    expect(locked.json.message).toContain('已经有完成记录');
    // 项目人员不能调整元任务
    expect((await api.call(chen, 'POST', base, { name: 'x', phase: 'EXECUTE' })).status).toBe(403);
  });
});
