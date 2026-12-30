/**
 * 评审流程里多个接口测试都会用到的步骤：把 Excel 导入评审、分派专家。
 * 每一步都检查接口返回成功，失败时测试停在这一步，便于定位。
 */
import { expect } from 'bun:test';
import { API_BASE, type ApiHarness } from './api-harness.ts';
import { jobFetcher, settleJobResponse } from './jobs.ts';
import { SEED_EXPERT_GROUP_ID } from './seed.ts';

/**
 * 把 Excel 评分表导入评审：生成新的评分模型（绑定本评审），内容复制为本评审的临时基线。
 * 导入是长任务：发起失败时返回原始响应；发起成功则等任务结束，成功时返回 200、data 为导入结果。
 */
export async function importReviewExcel(
  api: ApiHarness,
  token: string,
  reviewId: string,
  name: string,
  file: Buffer,
  fileName: string,
) {
  const form = new FormData();
  form.set('name', name);
  form.set('file', new File([new Uint8Array(file)], fileName));
  const started = await api.app.request(`${API_BASE}/reviews/${reviewId}/rubric/import-excel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  return settleJobResponse(jobFetcher(api, token), started);
}

/**
 * 评审项的专家来自任务：按给定专家生成分派预案，检查每个项目都排满，再原样确认。
 * 随后新建一场评审会排进全部项目（options.schedule 为 false 时不排）。返回确认后的数据。
 */
export async function dispatchReview(
  api: ApiHarness,
  token: string,
  reviewId: string,
  candidateUserIds: string[],
  expertsPerProject: number,
  options: { schedule?: boolean; expertGroupId?: string } = {},
) {
  const expertGroupId = options.expertGroupId ?? SEED_EXPERT_GROUP_ID;
  const preview = await api.call(token, 'POST', '/tasks/dispatch/preview', {
    sourceRef: { type: 'REVIEW', id: reviewId },
    candidateUserIds,
    expertGroupId,
    params: { expertsPerProject, maxProjectsPerExpert: null },
  });
  expect(preview.status).toBe(200);
  expect(preview.json.data.unfilledProjectIds).toEqual([]);
  const plan = preview.json.data;
  const confirm = await api.call(token, 'POST', '/tasks/dispatch/confirm', {
    plan: {
      sourceRef: plan.sourceRef,
      expertGroupId,
      params: plan.params,
      projectIds: plan.projectIds,
      tasks: plan.tasks.map((t: { assigneeUserId: string; projectIds: string[] }) => ({
        assigneeUserId: t.assigneeUserId,
        projectIds: t.projectIds,
      })),
    },
  });
  expect(confirm.status).toBe(200);
  if (options.schedule !== false) await scheduleReview(api, token, reviewId);
  return confirm.json.data;
}

/**
 * 开评前须把项目排进一场评审会：还有能排的项目时新建一场，排进全部能排的项目。
 * 返回新建的那一场（没有能排的项目时不建）。
 */
export async function scheduleReview(api: ApiHarness, token: string, reviewId: string) {
  const list = await api.call(token, 'GET', `/reviews/${reviewId}/sessions`);
  expect(list.status).toBe(200);
  const ready = list.json.data.activities.filter((a: { schedulable: boolean }) => a.schedulable);
  if (ready.length === 0) return undefined;
  const created = await api.call(token, 'POST', `/reviews/${reviewId}/sessions`, {});
  expect(created.status).toBe(200);
  return created.json.data.session;
}

/**
 * 开评某个评审项前，把它排进一场评审会（再评另记一场）：已有等待开评的日程就不再排。
 * 传评审项编号或筹备中的那一次的编号；不属于评审的评审项不需要排。
 */
export async function scheduleItem(
  api: ApiHarness,
  token: string,
  target: { activityId: string } | { execId: string },
) {
  const activity =
    'activityId' in target
      ? (await api.call(token, 'GET', `/activities/${target.activityId}`)).json.data.activity
      : (await api.call(token, 'GET', `/executions/${target.execId}`)).json.data.activity;
  if (!activity?.reviewId) return undefined;
  const list = await api.call(token, 'GET', `/reviews/${activity.reviewId}/sessions`);
  const row = list.json.data.activities.find(
    (a: { activityId: string }) => a.activityId === activity.id,
  );
  if (!row?.schedulable) return undefined;
  const created = await api.call(token, 'POST', `/reviews/${activity.reviewId}/sessions`, {
    items: [{ activityId: activity.id }],
  });
  expect(created.status).toBe(200);
  return created.json.data.session;
}
