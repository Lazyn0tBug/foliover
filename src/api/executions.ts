// 评审执行：活动详情与执行链、筹备、开评、客观数据、专家打分、进度监控、出分、撤回与结果。
import type * as activities from '../../packages/application/src/activities.ts';
import type * as uc from '../../packages/application/src/executions.ts';
import type * as objective from '../../packages/application/src/objective.ts';
import { type Body, type CallOptions, type UseCaseResult, getJson, seg, sendJson } from './http.ts';

export type ActivityDetail = UseCaseResult<typeof activities.getActivity>;
export type ActivityExecution = ActivityDetail['executions'][number];
export type ExecutionDetail = UseCaseResult<typeof uc.getExecution>;
export type ExecutionObjective = UseCaseResult<typeof objective.getExecutionObjective>;
export type MySubmission = UseCaseResult<typeof uc.getMySubmission>;
export type ExecutionProgress = UseCaseResult<typeof uc.getExecutionProgress>;
export type ExecutionResult = UseCaseResult<typeof uc.getExecutionResult>;

/** 评审结果导出（Excel）的下载路径，交给 DownloadButton。 */
export const executionExportPath = (execId: string) => `/executions/${seg(execId)}/export`;

// ---- 活动 ----
export const getActivity = (activityId: string, opts?: CallOptions) =>
  getJson<ActivityDetail>(`/activities/${seg(activityId)}`, opts);

export const updateActivity = (
  activityId: string,
  body: Body<'updateActivity'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof activities.updateActivity>>(
    'PATCH',
    `/activities/${seg(activityId)}`,
    body,
    opts,
  );

/** 在活动下新建一个筹备中的执行节点（再评时也走这里）。 */
export const createExecution = (
  activityId: string,
  body: Body<'createExecution'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof activities.createExecution>>(
    'POST',
    `/activities/${seg(activityId)}/executions`,
    body,
    opts,
  );

// ---- 筹备与开评 ----
export const getExecution = (execId: string, opts?: CallOptions) =>
  getJson<ExecutionDetail>(`/executions/${seg(execId)}`, opts);

export const updateExecution = (
  execId: string,
  body: Body<'updateExecution'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof uc.updateExecution>>(
    'PATCH',
    `/executions/${seg(execId)}`,
    body,
    opts,
  );

export const startExecution = (execId: string, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof uc.startExecution>>(
    'POST',
    `/executions/${seg(execId)}/start`,
    {},
    opts,
  );

// ---- 客观数据 ----
export const getExecutionObjective = (execId: string, opts?: CallOptions) =>
  getJson<ExecutionObjective>(`/executions/${seg(execId)}/objective`, opts);

export const saveExecutionObjective = (
  execId: string,
  body: Body<'objectiveValues'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof objective.saveExecutionObjective>>(
    'PUT',
    `/executions/${seg(execId)}/objective`,
    body,
    opts,
  );

// ---- 专家打分 ----
export const getMySubmission = (execId: string, opts?: CallOptions) =>
  getJson<MySubmission>(`/executions/${seg(execId)}/submissions/me`, opts);

export const submitMySubmission = (execId: string, body: Body<'submission'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof uc.submitMySubmission>>(
    'POST',
    `/executions/${seg(execId)}/submissions/me/submit`,
    body,
    opts,
  );

// ---- 进度监控、换人、出分、撤回 ----
export const getExecutionProgress = (execId: string, opts?: CallOptions) =>
  getJson<ExecutionProgress>(`/executions/${seg(execId)}/progress`, opts);

export const replaceExecutionExpert = (
  execId: string,
  userId: string,
  body: Body<'replaceExpert'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof uc.replaceExecutionExpert>>(
    'POST',
    `/executions/${seg(execId)}/experts/${seg(userId)}/replace`,
    body,
    opts,
  );

export const completeExecution = (
  execId: string,
  body: Body<'completeExecution'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof uc.completeExecution>>(
    'POST',
    `/executions/${seg(execId)}/complete`,
    body,
    opts,
  );

export const revokeExecution = (execId: string, body: Body<'reason'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof uc.revokeExecution>>(
    'POST',
    `/executions/${seg(execId)}/revoke`,
    body,
    opts,
  );

export const getExecutionResult = (execId: string, opts?: CallOptions) =>
  getJson<ExecutionResult>(`/executions/${seg(execId)}/result`, opts);
