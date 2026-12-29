import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { API_BASE, createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { SEED_USER_IDS } from './support/seed.ts';

describe('material lists: edit, publish, missing materials and the submit check', () => {
  let api: ApiHarness;
  let pmo: string;
  let chen: string;
  let setId: string;
  let p1: string;
  let p2: string;

  beforeAll(async () => {
    api = await createApiHarness('materialLists');
    pmo = await api.login('pmo');
    chen = await api.login('chen_dev');
    const set = await api.call(pmo, 'POST', '/project-sets', { code: 'T_ML', name: '清单测试' });
    setId = set.json.data.id;
    p1 = await createProject('PRJ-ML-1', 'chen_dev');
    p2 = await createProject('PRJ-ML-2', 'li_sec');
  });

  afterAll(async () => {
    await api.close();
  });

  async function createProject(code: string, owner: 'chen_dev' | 'li_sec') {
    const res = await api.call(pmo, 'POST', '/projects', {
      projectCode: code,
      name: `清单测试 ${code}`,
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
  const listOf = (b: any, code: string) =>
    b.materialLists.find((l: any) => l.taskId === task(b, code).id);
  const metaOf = (b: any, code: string, metaCode: string) =>
    b.metaTasks.find((m: any) => m.taskId === task(b, code).id && m.templateCode === metaCode);
  const url = (b: any, code: string) => `/project-sets/${setId}/tasks/${task(b, code).id}`;
  const gapNames = (b: any, code: string, projectId: string) =>
    ((b.materialGaps[task(b, code).id]?.[projectId] ?? []) as any[]).map((m) => m.name);
  const entry = (code: string, submitter = 'PROJECT_MEMBER', required = true) => ({
    materialKindCode: code,
    submitter,
    required,
    note: null,
  });
  const titles = async (token: string) =>
    ((await api.call(token, 'GET', '/notifications?pageSize=50')).json.data.items as any[]).map(
      (n) => n.title as string,
    );
  async function provideLink(projectId: string, kindCode: string) {
    const form = new FormData();
    form.set('materialKindCode', kindCode);
    form.set('form', 'LINK');
    form.set('url', `https://docs.example/${kindCode}`);
    const res = await api.app.request(`${API_BASE}/projects/${projectId}/materials`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chen}` },
      body: form,
    });
    expect(res.status).toBe(200);
  }

  test('business admins edit the list; members see it only after publishing', async () => {
    let b = await board();
    const listUrl = `${url(b, 'INIT_TECH_REVIEW')}/material-list`;
    expect(listOf(b, 'INIT_TECH_REVIEW')).toMatchObject({ status: 'EDITING', publishedAt: null });
    expect(listOf(await board(chen), 'INIT_TECH_REVIEW')).toBeUndefined();

    expect((await api.call(chen, 'PUT', listUrl, { entries: [] })).status).toBe(403);
    const unknown = await api.call(pmo, 'PUT', listUrl, { entries: [entry('NOPE')] });
    expect(unknown.status).toBe(400);
    expect(unknown.json.message).toContain('材料名录里没有');
    const saved = await api.call(pmo, 'PUT', listUrl, {
      entries: [entry('APPLICATION'), entry('SIGNED_SHEET', 'BIZ_ADMIN')],
    });
    expect(saved.status).toBe(200);

    // 有「发布材料清单」元任务的任务，办理它即发布，不能直接发布
    const direct = await api.call(pmo, 'POST', `${listUrl}/publish`, {});
    expect(direct.status).toBe(400);
    expect(direct.json.message).toContain('请办理元任务「发布材料要求」');

    // 前置任务立项准备先开始，再办理发布材料要求（不必填说明）
    const notice = metaOf(b, 'INIT_PREP', 'INIT_NOTICE');
    await api.call(pmo, 'POST', `${url(b, 'INIT_PREP')}/meta-tasks/${notice.id}/complete`, {
      note: '通知已发出',
    });
    const publish = metaOf(b, 'INIT_TECH_REVIEW', 'PUBLISH_MATERIAL_REQ');
    expect(publish.materialRole).toBe('PUBLISH_LIST');
    expect(
      (
        await api.call(
          pmo,
          'POST',
          `${url(b, 'INIT_TECH_REVIEW')}/meta-tasks/${publish.id}/complete`,
          {},
        )
      ).status,
    ).toBe(200);

    b = await board();
    expect(listOf(b, 'INIT_TECH_REVIEW').status).toBe('PUBLISHED');
    expect(listOf(b, 'INIT_TECH_REVIEW').publishedAt).toBeTruthy();
    expect(listOf(await board(chen), 'INIT_TECH_REVIEW').entries).toHaveLength(2);
    // 齐缺：签字材料在建议性评审（确认依据为评分结果）里不适用，不算缺
    expect(gapNames(b, 'INIT_TECH_REVIEW', p1)).toEqual(['立项申报书']);
    expect(gapNames(b, 'INIT_TECH_REVIEW', p2)).toEqual(['立项申报书']);
    expect(gapNames(await board(chen), 'INIT_TECH_REVIEW', p2)).toEqual([]);
  });

  test('edits after publishing take effect at once and notify the members', async () => {
    const b = await board();
    const res = await api.call(pmo, 'PUT', `${url(b, 'INIT_TECH_REVIEW')}/material-list`, {
      entries: [entry('APPLICATION'), entry('REQUIREMENTS'), entry('SIGNED_SHEET', 'BIZ_ADMIN')],
    });
    expect(res.status).toBe(200);
    expect(await titles(chen)).toContain('材料要求有变更：立项技术评审');
    expect(gapNames(await board(), 'INIT_TECH_REVIEW', p1)).toEqual([
      '立项申报书',
      '需求规格说明书',
    ]);
  });

  test('submitting by the list needs every member material of the project', async () => {
    let b = await board();
    await api.call(pmo, 'POST', `${url(b, 'INIT_PREP')}/projects/${p1}/complete`, {});
    const submit = metaOf(b, 'INIT_TECH_REVIEW', 'SUBMIT_REVIEW_MATERIALS');
    expect(submit.materialRole).toBe('SUBMIT_BY_LIST');
    const path = `${url(b, 'INIT_TECH_REVIEW')}/meta-tasks/${submit.id}/complete`;

    const todos = (await api.call(chen, 'GET', '/todos/tasks')).json.data as any[];
    const item = todos
      .find((g) => g.taskId === task(b, 'INIT_TECH_REVIEW').id)
      .items.find((i: any) => i.metaTaskId === submit.id);
    expect(item.requirements.map((r: any) => [r.name, r.submitted, r.notApplicable])).toEqual([
      ['立项申报书', false, false],
      ['需求规格说明书', false, false],
      ['签字材料', false, true],
    ]);

    const blocked = await api.call(chen, 'POST', path, { projectId: p1 });
    expect(blocked.status).toBe(400);
    expect(blocked.json.message).toContain(
      '还缺 2 项必需的材料：「立项申报书」、「需求规格说明书」',
    );
    // 业务管理员代办也一样
    expect((await api.call(pmo, 'POST', path, { projectId: p1 })).status).toBe(400);

    await provideLink(p1, 'APPLICATION');
    await provideLink(p1, 'REQUIREMENTS');
    b = await board();
    expect(gapNames(b, 'INIT_TECH_REVIEW', p1)).toEqual([]);
    expect((await api.call(chen, 'POST', path, { projectId: p1 })).status).toBe(200);
  });

  test('undoing the publishing returns the list to editing; others publish directly', async () => {
    let b = await board();
    const publish = metaOf(b, 'INIT_TECH_REVIEW', 'PUBLISH_MATERIAL_REQ');
    // 有项目完成了提交，先撤回提交，再撤回发布
    const submit = metaOf(b, 'INIT_TECH_REVIEW', 'SUBMIT_REVIEW_MATERIALS');
    await api.call(pmo, 'POST', `${url(b, 'INIT_TECH_REVIEW')}/meta-tasks/${submit.id}/undo`, {
      projectId: p1,
      reason: '重新提交',
    });
    expect(
      (
        await api.call(pmo, 'POST', `${url(b, 'INIT_TECH_REVIEW')}/meta-tasks/${publish.id}/undo`, {
          reason: '清单要重新整理',
        })
      ).status,
    ).toBe(200);
    b = await board();
    expect(listOf(b, 'INIT_TECH_REVIEW')).toMatchObject({ status: 'EDITING', publishedAt: null });
    expect(listOf(await board(chen), 'INIT_TECH_REVIEW')).toBeUndefined();
    expect(b.materialGaps[task(b, 'INIT_TECH_REVIEW').id]).toBeUndefined();

    // 立项确认没有发布清单的元任务：清单上直接发布；空清单不能发布
    const listUrl = `${url(b, 'INIT_CONFIRM')}/material-list`;
    await api.call(pmo, 'PUT', listUrl, { entries: [] });
    const empty = await api.call(pmo, 'POST', `${listUrl}/publish`, {});
    expect(empty.status).toBe(400);
    expect(empty.json.message).toContain('还没有条目');
    await api.call(pmo, 'PUT', listUrl, { entries: [entry('INIT_APPROVAL', 'BIZ_ADMIN')] });
    expect((await api.call(chen, 'POST', `${listUrl}/publish`, {})).status).toBe(403);
    expect((await api.call(pmo, 'POST', `${listUrl}/publish`, {})).status).toBe(200);
    expect((await api.call(pmo, 'POST', `${listUrl}/publish`, {})).json.message).toContain(
      '已经发布',
    );
    expect(await titles(chen)).toContain('材料要求已发布：立项确认');
    b = await board();
    expect(gapNames(b, 'INIT_CONFIRM', p1)).toEqual(['立项批复']);
  });
});
