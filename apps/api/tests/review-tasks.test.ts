import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import {
  SEED_RUBRIC_DESIGN_ID,
  SEED_RUBRIC_INIT_ID,
  SEED_USER_IDS,
  SEED_USERNAME_BY_ID,
} from './support/seed.ts';
import { scheduleItem } from './support/review-steps.ts';

describe('reviews hang on review tasks: one review per task, scope follows the task', () => {
  let api: ApiHarness;
  let pmo: string;
  let setId: string;
  let p1: string;
  let p2: string;

  beforeAll(async () => {
    api = await createApiHarness('reviewTasks');
    pmo = await api.login('pmo');
    const set = await api.call(pmo, 'POST', '/project-sets', {
      code: 'T_RV',
      name: '评审任务测试',
    });
    expect(set.status).toBe(200);
    setId = set.json.data.id;
    p1 = await createProject('PRJ-RV-1');
    p2 = await createProject('PRJ-RV-2');
  });

  afterAll(async () => {
    await api.close();
  });

  async function createProject(code: string) {
    const res = await api.call(pmo, 'POST', '/projects', {
      projectCode: code,
      name: `评审任务测试 ${code}`,
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: SEED_USER_IDS.chen_dev,
      visibilityScope: 'PUBLIC_INTERNAL',
      memberIds: [SEED_USER_IDS.chen_dev],
      projectSetId: setId,
    });
    expect(res.status).toBe(200);
    return res.json.data.id as string;
  }

  const board = async () =>
    (await api.call(pmo, 'GET', `/project-sets/${setId}/tasks`)).json.data as any;
  const task = (b: any, code: string) => b.tasks.find((t: any) => t.templateCode === code);
  const review = async (id: string) => (await api.call(pmo, 'GET', `/reviews/${id}`)).json.data;
  const itemProjects = (d: any) => (d.items as any[]).map((i) => i.activity.projectId).sort();
  const derivedDone = (b: any, taskCode: string, metaCode: string) => {
    const meta = b.metaTasks.find(
      (m: any) => m.taskId === task(b, taskCode).id && m.templateCode === metaCode,
    );
    return (b.progress as any[]).filter((p) => p.metaTaskId === meta.id);
  };

  test('every review task gets its review when the set is created; projects join as items', async () => {
    const b = await board();
    const reviewTasks = (b.tasks as any[]).filter((t) => t.taskKind === 'REVIEW');
    expect(reviewTasks).toHaveLength(6);
    for (const t of reviewTasks) {
      const link = b.reviews[t.id];
      expect(link?.status).toBe('PLANNING');
      const d = await review(link.id);
      expect(d.review.title).toBe(t.name);
      expect(d.review.kindCode).toBe(t.templateCode);
      expect(d.task).toMatchObject({ id: t.id, projectSetId: setId });
      expect(itemProjects(d)).toEqual([p1, p2].sort());
    }
    // 新建评审与调整范围的旧入口已经没有了
    expect(
      (await api.call(pmo, 'POST', '/reviews', { title: 'x', kindCode: 'INIT_REVIEW' })).status,
    ).toBe(404);
  });

  test('a second review of the same kind is another review task; names and rubric sync both ways', async () => {
    let b = await board();
    const first = task(b, 'INIT_TECH_REVIEW');
    const added = await api.call(pmo, 'POST', `/project-sets/${setId}/tasks`, {
      templateCode: 'INIT_TECH_REVIEW',
      name: '立项技术评审（补评）',
    });
    expect(added.status).toBe(200);
    const taskId = added.json.data.id as string;
    b = await board();
    const reviewId = b.reviews[taskId].id as string;
    expect(reviewId).not.toBe(b.reviews[first.id].id);
    expect(itemProjects(await review(reviewId))).toEqual([p1, p2].sort());

    // 任务改名与改评分模型，同步到评审
    const url = `/project-sets/${setId}/tasks/${taskId}`;
    expect((await api.call(pmo, 'PATCH', url, { name: '立项技术评审（第二次）' })).status).toBe(
      200,
    );
    expect((await api.call(pmo, 'PATCH', url, { rubricId: SEED_RUBRIC_INIT_ID })).status).toBe(200);
    let d = await review(reviewId);
    expect(d.review.title).toBe('立项技术评审（第二次）');
    expect(d.items[0].activity.title).toBe('立项技术评审（第二次）');
    expect(d.rubricMeta.rubricId).toBe(SEED_RUBRIC_INIT_ID);

    // 评审页改名，同步回任务
    expect(
      (await api.call(pmo, 'PATCH', `/reviews/${reviewId}`, { title: '立项技术评审·复评' })).status,
    ).toBe(200);
    b = await board();
    expect((b.tasks as any[]).find((t) => t.id === taskId).name).toBe('立项技术评审·复评');

    // 废弃这个任务，评审随之删除
    const discard = await api.call(pmo, 'POST', `${url}/discard`, { reason: '不再补评' });
    expect(discard.status).toBe(200);
    expect((await api.call(pmo, 'GET', `/reviews/${reviewId}`)).status).toBe(404);
    d = await review((await board()).reviews[first.id].id);
    expect(d.review.status).toBe('PLANNING');
  });

  test('removing and restoring a project moves its review item; a started item stays', async () => {
    let b = await board();
    const t = task(b, 'INIT_TECH_REVIEW');
    const reviewId = b.reviews[t.id].id as string;
    const base = `/project-sets/${setId}/tasks/${t.id}/projects`;
    expect(
      (await api.call(pmo, 'POST', `${base}/${p2}/remove`, { reason: '形式审查未通过' })).status,
    ).toBe(200);
    expect(itemProjects(await review(reviewId))).toEqual([p1]);
    expect((await api.call(pmo, 'POST', `${base}/${p2}/restore`)).status).toBe(200);
    expect(itemProjects(await review(reviewId))).toEqual([p1, p2].sort());

    // 选评分模型、确认、分派、开评项目一
    const url = `/project-sets/${setId}/tasks/${t.id}`;
    expect((await api.call(pmo, 'PATCH', url, { rubricId: SEED_RUBRIC_INIT_ID })).status).toBe(200);
    b = await board();
    expect(derivedDone(b, 'INIT_TECH_REVIEW', 'SELECT_REVIEW_MODEL')).toHaveLength(1);
    expect(derivedDone(b, 'INIT_TECH_REVIEW', 'CONFIRM_RUBRIC')).toHaveLength(0);
    await api.confirmReviewRubric(pmo, reviewId);
    const preview = await api.call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      params: { expertsPerProject: 1, maxProjectsPerExpert: 2 },
    });
    expect(preview.status).toBe(200);
    const plan = preview.json.data;
    const confirmed = await api.call(pmo, 'POST', '/tasks/dispatch/confirm', {
      plan: {
        sourceRef: plan.sourceRef,
        params: plan.params,
        projectIds: plan.projectIds,
        tasks: plan.tasks.map((x: any) => ({
          assigneeUserId: x.assigneeUserId,
          projectIds: x.projectIds,
        })),
      },
    });
    expect(confirmed.status).toBe(200);
    b = await board();
    expect(derivedDone(b, 'INIT_TECH_REVIEW', 'SELECT_EXPERTS')).toHaveLength(1);
    expect(derivedDone(b, 'INIT_TECH_REVIEW', 'CONFIRM_RUBRIC')).toHaveLength(1);
    expect(task(b, 'INIT_TECH_REVIEW').startedAt).toBeNull();

    // 推出的完成不能手工办理，也不能撤回
    const selectExperts = b.metaTasks.find(
      (m: any) => m.taskId === t.id && m.templateCode === 'SELECT_EXPERTS',
    );
    expect(
      (await api.call(pmo, 'POST', `${url}/meta-tasks/${selectExperts.id}/complete`, {})).status,
    ).toBe(400);
    const undo = await api.call(pmo, 'POST', `${url}/meta-tasks/${selectExperts.id}/undo`, {
      reason: 'x',
    });
    expect(undo.status).toBe(400);
    expect(undo.json.message).toContain('由评审推出');

    const item1 = (await review(reviewId)).items.find((i: any) => i.activity.projectId === p1);
    await scheduleItem(api, pmo, { activityId: item1.activity.id });
    const start = await api.call(pmo, 'POST', `/activities/${item1.activity.id}/executions`, {
      startImmediately: true,
    });
    expect(start.status).toBe(200);
    b = await board();
    // 开评即任务开始，录入客观数据推出为完成；打分还没有完成
    expect(task(b, 'INIT_TECH_REVIEW').startedAt).toBeTruthy();
    expect(derivedDone(b, 'INIT_TECH_REVIEW', 'ENTER_OBJECTIVE_DATA')).toHaveLength(1);
    expect(derivedDone(b, 'INIT_TECH_REVIEW', 'EXPERT_SCORING')).toHaveLength(0);

    // 分到项目一的专家，待办里有评审打分
    const expertId = plan.tasks.find((x: any) => x.projectIds.includes(p1))
      .assigneeUserId as string;
    const expert = await api.login(SEED_USERNAME_BY_ID.get(expertId)!);
    const todos = (await api.call(expert, 'GET', '/todos/tasks')).json.data as any[];
    const group = todos.find((g) => g.taskId === t.id);
    expect(group.items).toEqual([expect.objectContaining({ name: '评审打分', projectId: p1 })]);

    // 已开评的项目不能移出
    const refused = await api.call(pmo, 'POST', `${base}/${p1}/remove`, { reason: 'x' });
    expect(refused.status).toBe(409);
    expect(refused.json.message).toContain('已开评');
    // 开评后评分模型不能再改
    const locked = await api.call(pmo, 'PATCH', url, { rubricId: SEED_RUBRIC_DESIGN_ID });
    expect(locked.json.code).toBe('REVIEW_RUBRIC_LOCKED');

    // 开评后项目集加入新项目：任务从 0/2 变成 0/3，评审照加评审项，待分派
    const p3 = await createProject('PRJ-RV-3');
    b = await board();
    expect(b.summaries[t.id].total).toBe(3);
    const joined = (await review(reviewId)).items.find((i: any) => i.activity.projectId === p3);
    expect(joined.needsDispatch).toBe(true);

    // 冻结的评审基线存为评分模型：内容相同，记为已确认，任何评审都能选用
    const frozen = (await api.call(pmo, 'GET', `/reviews/${reviewId}/rubric`)).json.data;
    // 另一个还没开评的评审选上评分模型，它的临时基线不能存
    const other = task(b, 'INIT_REVIEW');
    const otherUrl = `/project-sets/${setId}/tasks/${other.id}`;
    expect((await api.call(pmo, 'PATCH', otherUrl, { rubricId: SEED_RUBRIC_INIT_ID })).status).toBe(
      200,
    );
    const temp = (
      await api.call(pmo, 'GET', `/reviews/${b.reviews[task(b, 'INIT_REVIEW').id].id}/rubric`)
    ).json.data;
    expect(temp.baseline.frozen).toBe(false);
    const refusedSave = await api.call(
      pmo,
      'POST',
      `/rubric-baselines/${temp.baseline.baselineId}/save-as-rubric`,
      {},
    );
    expect(refusedSave.status).toBe(400);
    const saved = await api.call(
      pmo,
      'POST',
      `/rubric-baselines/${frozen.baseline.baselineId}/save-as-rubric`,
      {},
    );
    expect(saved.status).toBe(200);
    expect(saved.json.data).toMatchObject({
      kind: 'INITIAL',
      name: (await review(reviewId)).review.title,
      schemaJson: frozen.baseline.schemaJson,
    });
    const selectable = (await api.call(pmo, 'GET', '/rubric-baselines/selectable')).json.data;
    const option = (selectable.items as any[]).find(
      (o) => o.baselineId === saved.json.data.baselineId,
    );
    expect(option.confirmed).toBe(true);
    const expert2 = await api.call(
      expert,
      'POST',
      `/rubric-baselines/${frozen.baseline.baselineId}/save-as-rubric`,
      {},
    );
    expect(expert2.status).toBe(403);
  });
});
