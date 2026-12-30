// 评审任务：派发（预览、确认）、任务列表与详情、修改、调整项目，以及换人时的候选专家。
import type * as dispatchUc from '../../packages/application/src/assignments/dispatch.ts';
import type * as selectUc from '../../packages/application/src/assignments/select-experts.ts';
import type * as uc from '../../packages/application/src/assignments/tasks.ts';
import {
  type Body,
  type CallOptions,
  type QueryParams,
  type UseCaseResult,
  getJson,
  seg,
  sendJson,
  withQuery,
} from './http.ts';

export type DispatchPreview = UseCaseResult<typeof dispatchUc.previewDispatch>;
export type DispatchResult = UseCaseResult<typeof dispatchUc.confirmDispatch>;
export type TaskList = UseCaseResult<typeof uc.listTasks>;
export type TaskDetail = UseCaseResult<typeof uc.getTask>;
export type ReplacementCandidates = UseCaseResult<typeof dispatchUc.listReplacementCandidates>;

export const previewDispatch = (body: Body<'dispatchPreview'>, opts?: CallOptions) =>
  sendJson<DispatchPreview>('POST', '/tasks/dispatch/preview', body, opts);

export const confirmDispatch = (body: Body<'dispatchConfirm'>, opts?: CallOptions) =>
  sendJson<DispatchResult>('POST', '/tasks/dispatch/confirm', body, opts);

export const selectFormalExperts = (
  reviewId: string,
  body: Body<'selectExperts'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof selectUc.selectFormalExperts>>(
    'POST',
    `/reviews/${seg(reviewId)}/select-experts`,
    body,
    opts,
  );

export const listTasks = (query: QueryParams<'listTasks'> = {}, opts?: CallOptions) =>
  getJson<TaskList>(withQuery('/tasks', query), opts);

export const getTask = (taskId: string, opts?: CallOptions) =>
  getJson<TaskDetail>(`/tasks/${seg(taskId)}`, opts);

export const updateTask = (taskId: string, body: Body<'updateTask'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof uc.updateTask>>('PATCH', `/tasks/${seg(taskId)}`, body, opts);

export const setTaskProjects = (
  taskId: string,
  body: Body<'setTaskProjects'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof uc.setTaskProjects>>(
    'PUT',
    `/tasks/${seg(taskId)}/projects`,
    body,
    opts,
  );

/** 换专家时可选的人（已按行业回避等规则筛过）。 */
export const listReplacementCandidates = (activityId: string, opts?: CallOptions) =>
  getJson<ReplacementCandidates>(`/activities/${seg(activityId)}/expert-candidates`, opts);
