/**
 * 评审流程里多个接口测试都会用到的步骤：把 Excel 导入评审、分派专家。
 * 每一步都检查接口返回成功，失败时测试停在这一步，便于定位。
 */
import { expect } from 'bun:test';
import { API_BASE, type ApiHarness } from './api-harness.ts';
import { jobFetcher, settleJobResponse } from './jobs.ts';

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
 * 返回确认后的数据。
 */
export async function dispatchReview(
  api: ApiHarness,
  token: string,
  reviewId: string,
  candidateUserIds: string[],
  expertsPerProject: number,
) {
  const preview = await api.call(token, 'POST', '/tasks/dispatch/preview', {
    sourceRef: { type: 'REVIEW', id: reviewId },
    candidateUserIds,
    params: { expertsPerProject, maxProjectsPerExpert: null },
  });
  expect(preview.status).toBe(200);
  expect(preview.json.data.unfilledProjectIds).toEqual([]);
  const plan = preview.json.data;
  const confirm = await api.call(token, 'POST', '/tasks/dispatch/confirm', {
    plan: {
      sourceRef: plan.sourceRef,
      params: plan.params,
      projectIds: plan.projectIds,
      tasks: plan.tasks.map((t: { assigneeUserId: string; projectIds: string[] }) => ({
        assigneeUserId: t.assigneeUserId,
        projectIds: t.projectIds,
      })),
    },
  });
  expect(confirm.status).toBe(200);
  return confirm.json.data;
}
