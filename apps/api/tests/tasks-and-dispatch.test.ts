import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import {
  SEED_BASELINE_INIT_ID,
  SEED_EXPERT_GROUP_ID,
  SEED_EXPERT_IDS,
  SEED_PROJ1_ID,
  SEED_PROJECT_SET1_ID,
  SEED_REVIEW_DESIGN_ID,
  SEED_USERNAME_BY_ID,
  SEED_USER_IDS,
} from './support/seed.ts';
import { createReview, setReviewProjects } from './support/review-tasks.ts';
import { scheduleItem } from './support/review-steps.ts';

describe('tasks and dispatch', () => {
  let api: ApiHarness;
  let pmo: string;
  const tokens = new Map<string, string>();

  const tokenOf = (userId: string) => tokens.get(SEED_USERNAME_BY_ID.get(userId)!)!;

  const createProject = async (code: string, industryCode: string) => {
    const res = await api.call(pmo, 'POST', '/projects', {
      projectCode: code,
      projectSetId: SEED_PROJECT_SET1_ID,
      name: `分派测试项目 ${code}`,
      deptCode: 'DEPT_RD',
      industryCode,
      ownerId: SEED_USER_IDS.chen_dev,
      visibilityScope: 'RESTRICTED',
      memberIds: [],
    });
    expect(res.status).toBe(200);
    return res.json.data.id as string;
  };

  const reviewTasks = async (reviewId: string) => {
    const res = await api.call(pmo, 'GET', `/tasks?sourceType=REVIEW&sourceId=${reviewId}`);
    expect(res.status).toBe(200);
    return res.json.data.tasks as any[];
  };

  const toPlan = (preview: any) => ({
    sourceRef: preview.sourceRef,
    ...(preview.expertGroupId ? { expertGroupId: preview.expertGroupId } : {}),
    params: preview.params,
    projectIds: preview.projectIds,
    tasks: preview.tasks.map((t: any) => ({
      assigneeUserId: t.assigneeUserId,
      projectIds: t.projectIds,
    })),
  });

  beforeAll(async () => {
    api = await createApiHarness('tasks');
    pmo = await api.login('pmo');
    for (const name of [...Object.keys(SEED_EXPERT_IDS), 'chen_dev'])
      tokens.set(name, await api.login(name));
  });

  afterAll(async () => {
    await api.close();
  });

  test('experts see only their own tasks; seeded design tasks are locked', async () => {
    const mine = await api.call(tokens.get('zhang_arch')!, 'GET', '/tasks');
    expect(mine.status).toBe(200);
    const tasks = mine.json.data.tasks as any[];
    expect(tasks).toHaveLength(1);
    expect(tasks[0].task.assigneeId).toBe(SEED_EXPERT_IDS.zhang_arch);
    expect(tasks[0].source.code).toBe('RV-2026-002');
    expect(tasks[0].locked).toBe(true);
    expect(tasks[0].projects[0].projectId).toBe(SEED_PROJ1_ID);
    expect(tasks[0].projects[0].assigneeInCurrentExecution).toBe(true);

    // 普通员工没有任务；专家打不开别人的任务
    const chen = await api.call(tokens.get('chen_dev')!, 'GET', '/tasks');
    expect(chen.json.data.tasks).toHaveLength(0);
    const all = await reviewTasks(SEED_REVIEW_DESIGN_ID);
    expect(all).toHaveLength(2);
    const liTask = all.find((t) => t.task.assigneeId === SEED_EXPERT_IDS.li_sec);
    const peek = await api.call(tokens.get('zhang_arch')!, 'GET', `/tasks/${liTask.task.id}`);
    expect([403, 404]).toContain(peek.status);

    // 锁定的任务不能取消，也不能改项目；专家也不能操作
    const cancel = await api.call(pmo, 'PATCH', `/tasks/${liTask.task.id}`, {
      status: 'CANCELLED',
    });
    expect(cancel.status).toBe(409);
    expect(cancel.json.code).toBe('TASK_LOCKED');
    const setProjects = await api.call(pmo, 'PUT', `/tasks/${liTask.task.id}/projects`, {
      projectIds: [],
    });
    expect(setProjects.status).toBe(409);
    const byExpert = await api.call(tokens.get('li_sec')!, 'PATCH', `/tasks/${liTask.task.id}`, {
      title: '改名',
    });
    expect(byExpert.status).toBe(403);
  });

  test('dispatch → start → late join → redispatch → replace → complete', async () => {
    const pA = await createProject('PRJ-T4-A', 'IND_MFG'); // 与 zhao_mfg 同行业
    const pB = await createProject('PRJ-T4-B', 'IND_HEALTH');
    const pC = await createProject('PRJ-T4-C', 'IND_HEALTH');

    const created = await createReview(api, pmo, {
      title: '分派测试立项评审',
      kindCode: 'DESIGN_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [pA, pB, pC],
    });
    expect(created.status).toBe(200);
    const reviewId = created.json.data.review.id as string;
    await api.confirmReviewRubric(pmo, reviewId);
    expect(created.json.data.dispatch.needsDispatchCount).toBe(3);

    // 没有任务时不能开评
    const itemA = (created.json.data.items as any[]).find((i) => i.project.id === pA);
    await scheduleItem(api, pmo, { activityId: itemA.activity.id });
    const notReady = await api.call(pmo, 'POST', `/activities/${itemA.activity.id}/executions`, {
      startImmediately: true,
    });
    expect(notReady.status).toBe(409);
    expect(notReady.json.code).toBe('EXECUTION_NOT_READY');

    // 预案：每个项目 2 人、每人最多 2 个项目；回避冲突被排除并列出
    const params = { expertsPerProject: 2, maxProjectsPerExpert: 2 };
    const preview = await api.call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      expertGroupId: SEED_EXPERT_GROUP_ID,
      params,
    });
    expect(preview.status).toBe(200);
    const plan = preview.json.data;
    expect(plan.unfilledProjectIds).toEqual([]);
    expect(
      plan.conflicts.some((c: any) => c.userId === SEED_EXPERT_IDS.zhao_mfg && c.projectId === pA),
    ).toBe(true);
    for (const t of plan.tasks) expect(t.projectIds.length).toBeLessThanOrEqual(2);
    expect(plan.candidates.map((c: any) => c.userId).sort()).toEqual(
      Object.values(SEED_EXPERT_IDS).slice().sort(),
    );
    // 预览不写库
    expect(await reviewTasks(reviewId)).toHaveLength(0);

    // 人工改成冲突的预案会被整体拒绝
    const bad = await api.call(pmo, 'POST', '/tasks/dispatch/confirm', {
      plan: {
        ...toPlan(plan),
        tasks: [{ assigneeUserId: SEED_EXPERT_IDS.zhao_mfg, projectIds: [pA] }],
      },
    });
    expect(bad.status).toBe(409);
    expect(bad.json.code).toBe('AVOIDANCE_CONFLICT');

    const confirmed = await api.call(pmo, 'POST', '/tasks/dispatch/confirm', {
      plan: toPlan(plan),
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.json.data.taskIds).toHaveLength(plan.tasks.length);

    const afterDispatch = await api.call(pmo, 'GET', `/reviews/${reviewId}`);
    expect(afterDispatch.json.data.review.dispatchParams).toEqual(params);
    expect(afterDispatch.json.data.dispatch.needsDispatchCount).toBe(0);
    for (const item of afterDispatch.json.data.items as any[]) {
      expect(item.assignees).toHaveLength(2);
    }

    // 承办人收到通知，并在自己的任务里看到项目
    const firstAssignee = plan.tasks[0].assigneeUserId as string;
    const notes = await api.call(tokenOf(firstAssignee), 'GET', '/notifications?pageSize=50');
    expect(
      (notes.json.data.items as any[]).some((n) => String(n.title).includes('分派测试立项评审')),
    ).toBe(true);

    // 开评：专家取自任务；含该项目的任务随之锁定
    await scheduleItem(api, pmo, { activityId: itemA.activity.id });
    const startA = await api.call(pmo, 'POST', `/activities/${itemA.activity.id}/executions`, {
      startImmediately: true,
    });
    expect(startA.status).toBe(200);
    const execAId = startA.json.data.execution.id as string;
    const execA = await api.call(pmo, 'GET', `/executions/${execAId}`);
    expect(execA.status).toBe(200);
    const assignedA = (execA.json.data.experts as any[]).filter((e) => e.status === 'ASSIGNED');
    const expertsA = assignedA.map((e) => e.userId).sort();
    const tasksA = (await reviewTasks(reviewId)).filter((t) => t.task.projectIds.includes(pA));
    expect(tasksA.map((t) => t.task.assigneeId).sort()).toEqual(expertsA);
    expect(assignedA.every((e) => e.assignMode === 'TASK')).toBe(true);
    for (const t of tasksA) expect(t.locked).toBe(true);
    const lockedSnapshot = new Map(tasksA.map((t) => [t.task.id, [...t.task.projectIds]]));

    // 评审开评后项目集加入新项目：新项目自动加入评审任务，评审随之加评审项；不自动分派，提示按上次参数重新分派
    const pD = await createProject('PRJ-T4-D', 'IND_HEALTH');
    const join = await api.call(pmo, 'GET', `/reviews/${reviewId}`);
    expect(join.status).toBe(200);
    expect((join.json.data.items as any[]).map((i) => i.activity.projectId)).toContain(pD);
    expect(join.json.data.dispatch.needsDispatchCount).toBe(1);

    const re = await api.call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      params: join.json.data.review.dispatchParams,
    });
    expect(re.status).toBe(200);
    const rePlan = re.json.data;
    // 只重排未开评的项目；锁定任务不动，其专家计入人数与上限
    expect(rePlan.projectIds.slice().sort()).toEqual([pB, pC, pD].sort());
    expect(rePlan.lockedTaskIds.slice().sort()).toEqual([...lockedSnapshot.keys()].sort());
    const reConfirm = await api.call(pmo, 'POST', '/tasks/dispatch/confirm', {
      plan: toPlan(rePlan),
    });
    expect(reConfirm.status).toBe(200);

    const afterRe = await reviewTasks(reviewId);
    for (const [id, projectIds] of lockedSnapshot) {
      expect(afterRe.find((t) => t.task.id === id)?.task.projectIds).toEqual(projectIds);
    }
    // 每位专家在本评审的进行中任务里不超过 2 个项目（排满就不再排）
    const perExpert = new Map<string, number>();
    for (const t of afterRe) {
      perExpert.set(
        t.task.assigneeId,
        (perExpert.get(t.task.assigneeId) ?? 0) + t.task.projectIds.length,
      );
    }
    for (const n of perExpert.values()) expect(n).toBeLessThanOrEqual(2);
    const reDetail = await api.call(pmo, 'GET', `/reviews/${reviewId}`);
    const dItem = (reDetail.json.data.items as any[]).find((i) => i.project.id === pD);
    expect(dItem.assignees.length).toBeGreaterThanOrEqual(1);
    expect(reDetail.json.data.dispatch.needsDispatchCount).toBe(rePlan.unfilledProjectIds.length);

    // 未锁定的任务可以调整与取消
    const unlocked = afterRe.find((t) => !t.locked && t.task.status === 'OPEN');
    if (unlocked) {
      const startedRefused = await api.call(pmo, 'PUT', `/tasks/${unlocked.task.id}/projects`, {
        projectIds: [...unlocked.task.projectIds, pA],
      });
      expect(startedRefused.status).toBe(409);
      const cancel = await api.call(pmo, 'PATCH', `/tasks/${unlocked.task.id}`, {
        status: 'CANCELLED',
      });
      expect(cancel.status).toBe(200);
      expect(cancel.json.data.task.status).toBe('CANCELLED');
    }

    // 更换专家：项目从原专家的任务移到新专家的任务
    const oldUserId = expertsA[0]!;
    const newUserId = Object.values(SEED_EXPERT_IDS).find(
      (id) => !expertsA.includes(id) && id !== SEED_EXPERT_IDS.zhao_mfg,
    )!;
    const candidates = await api.call(
      pmo,
      'GET',
      `/activities/${itemA.activity.id}/expert-candidates`,
    );
    expect(candidates.status).toBe(200);
    expect((candidates.json.data as any[]).some((c) => c.userId === SEED_EXPERT_IDS.zhao_mfg)).toBe(
      false,
    );
    const replace = await api.call(
      pmo,
      'POST',
      `/executions/${execAId}/experts/${oldUserId}/replace`,
      {
        newUserId,
        reason: '时间冲突',
      },
    );
    expect(replace.status).toBe(200);
    const afterReplace = await reviewTasks(reviewId);
    expect(
      afterReplace.some((t) => t.task.assigneeId === oldUserId && t.task.projectIds.includes(pA)),
    ).toBe(false);
    expect(
      afterReplace.some((t) => t.task.assigneeId === newUserId && t.task.projectIds.includes(pA)),
    ).toBe(true);

    // 两位专家提交后出分：任务完成状态由项目结果推出
    const finalExperts = [expertsA[1]!, newUserId];
    for (const uid of finalExperts) {
      const submit = await api.call(
        tokenOf(uid),
        'POST',
        `/executions/${execAId}/submissions/me/submit`,
        {
          overallComment: '同意立项。',
          items: [
            { itemId: 'init_val_01', score: 24, comment: '' },
            { itemId: 'init_val_02', score: 14, comment: '' },
            { itemId: 'init_tech_01', score: 33, comment: '' },
            { itemId: 'init_del_01', score: 24, comment: '' },
            { itemId: 'init_bonus_01', score: 2, comment: '' },
          ],
        },
      );
      expect(submit.status).toBe(200);
    }
    const complete = await api.call(pmo, 'POST', `/executions/${execAId}/complete`, {});
    expect(complete.status).toBe(200);
    expect(complete.json.data.activityStatus).toBe('PASSED');

    const finished = new Set([pA]);
    for (const t of await reviewTasks(reviewId)) {
      if (t.task.status === 'CANCELLED') continue;
      const allDone = t.task.projectIds.every((id: string) => finished.has(id));
      expect(t.task.status).toBe(allDone ? 'DONE' : 'OPEN');
    }

    // 移出未开评的项目：任务剩下的项目都已结束，任务随之完成
    const shrink = await setReviewProjects(api, pmo, reviewId, [pA]);
    expect(shrink.status).toBe(200);
    const left = (await reviewTasks(reviewId)).filter((t) => t.task.status !== 'CANCELLED');
    expect(left.length).toBeGreaterThan(0);
    for (const t of left) {
      expect(t.task.projectIds).toEqual([pA]);
      expect(t.task.status).toBe('DONE');
    }

    // 撤回结果后，任务回到进行中
    const revoke = await api.call(pmo, 'POST', `/executions/${execAId}/revoke`, {
      reason: '材料有误',
    });
    expect(revoke.status).toBe(200);
    for (const t of await reviewTasks(reviewId)) {
      if (t.task.projectIds.includes(pA) && t.task.status !== 'CANCELLED') {
        expect(t.task.status).toBe('OPEN');
      }
    }
  });

  test('the per-expert cap counts experts already busy in locked tasks', async () => {
    // 用户举例：每个项目 3 人、每人 3 个项目，专家池不变；已排满 3 个项目的专家不会再被排到。
    const ids: string[] = [];
    for (const code of ['E1', 'E2', 'E3', 'E4'])
      ids.push(await createProject(`PRJ-T4-${code}`, 'IND_HEALTH'));
    const created = await createReview(api, pmo, {
      title: '上限测试立项评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: ids.slice(0, 3),
    });
    const reviewId = created.json.data.review.id as string;
    await api.confirmReviewRubric(pmo, reviewId);
    const params = { expertsPerProject: 3, maxProjectsPerExpert: 3 };
    const first = await api.call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      params,
      candidateUserIds: [
        SEED_EXPERT_IDS.zhang_arch,
        SEED_EXPERT_IDS.li_sec,
        SEED_EXPERT_IDS.wang_qa,
      ],
    });
    expect(first.json.data.unfilledProjectIds).toEqual([]);
    expect(
      (await api.call(pmo, 'POST', '/tasks/dispatch/confirm', { plan: toPlan(first.json.data) }))
        .status,
    ).toBe(200);

    // 三位专家各已有 3 个项目；开评一个项目让任务锁定
    const items = created.json.data.items as any[];
    await scheduleItem(api, pmo, { activityId: items[0].activity.id });
    const start = await api.call(pmo, 'POST', `/activities/${items[0].activity.id}/executions`, {
      startImmediately: true,
    });
    expect(start.status).toBe(200);

    const join = await setReviewProjects(api, pmo, reviewId, ids);
    expect(join.status).toBe(200);
    const re = await api.call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      params,
      candidateUserIds: [
        SEED_EXPERT_IDS.zhang_arch,
        SEED_EXPERT_IDS.li_sec,
        SEED_EXPERT_IDS.wang_qa,
        SEED_EXPERT_IDS.zhao_mfg,
      ],
    });
    expect(re.status).toBe(200);
    // 只有 zhao_mfg 还有空位：新项目只能排到他一人，人数不足会报出来
    // 范围是全部未开评项目；锁定任务里已有 3 人的项目无需再补
    expect(re.json.data.projectIds.slice().sort()).toEqual(ids.slice(1).sort());
    expect(re.json.data.tasks).toEqual([
      expect.objectContaining({ assigneeUserId: SEED_EXPERT_IDS.zhao_mfg, projectIds: [ids[3]] }),
    ]);
    expect(re.json.data.unfilledProjectIds).toEqual([ids[3]]);

    // 人工改预案把新项目塞给已排满的 zhang_arch：确认时拒绝，不能突破上限
    const forced = toPlan(re.json.data);
    forced.tasks.push({ assigneeUserId: SEED_EXPERT_IDS.zhang_arch, projectIds: [ids[3]] });
    const refused = await api.call(pmo, 'POST', '/tasks/dispatch/confirm', { plan: forced });
    expect(refused.status).toBe(400);
    expect(refused.json.code).toBe('VALIDATION_ERROR');
    expect(refused.json.data.details.overloaded).toEqual([
      { userId: SEED_EXPERT_IDS.zhang_arch, count: 4, limit: 3 },
    ]);
    expect(
      (await api.call(pmo, 'POST', '/tasks/dispatch/confirm', { plan: toPlan(re.json.data) }))
        .status,
    ).toBe(200);
  });
});
