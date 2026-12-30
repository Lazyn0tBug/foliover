// 评审执行：活动详情与执行链、筹备、开评、客观数据、专家打分、进度监控、出分、撤回与结果。
import type * as activities from '../../packages/application/src/activities.ts';
import type * as createUc from '../../packages/application/src/executions/create.ts';
import type * as startUc from '../../packages/application/src/executions/start.ts';
import type * as replaceExpertUc from '../../packages/application/src/executions/replace-expert.ts';
import type * as finishUc from '../../packages/application/src/executions/finish.ts';
import type * as submissionUc from '../../packages/application/src/executions/submission.ts';
import type * as queriesUc from '../../packages/application/src/executions/queries.ts';
import type * as scoreSheetUc from '../../packages/application/src/executions/score-sheet.ts';
import type * as objective from '../../packages/application/src/objective.ts';
import {
  type Body,
  type CallOptions,
  type UseCaseResult,
  getJson,
  seg,
  sendForm,
  sendJson,
} from './http.ts';

export type ActivityDetail = UseCaseResult<typeof activities.getActivity>;
export type ActivityExecution = ActivityDetail['executions'][number];
export type ExecutionDetail = UseCaseResult<typeof queriesUc.getExecution>;
export type ExecutionObjective = UseCaseResult<typeof objective.getExecutionObjective>;
export type MySubmission = UseCaseResult<typeof submissionUc.getMySubmission>;
export type ExecutionProgress = UseCaseResult<typeof queriesUc.getExecutionProgress>;
export type ExecutionResult = UseCaseResult<typeof queriesUc.getExecutionResult>;

/** 评审结果导出（Excel）的下载路径，交给 DownloadButton。 */
export const executionExportPath = (execId: string) => `/executions/${seg(execId)}/export`;

/** 线下统一打分表模板（.xlsx）的下载路径。 */
export const scoreSheetTemplatePath = (execId: string) =>
  `/executions/${seg(execId)}/score-sheet/template`;

/** 已上传的线下打分表原件下载路径。 */
export const scoreSheetFilePath = (execId: string) => `/executions/${seg(execId)}/score-sheet/file`;

export const uploadScoreSheet = (execId: string, form: FormData) =>
  sendForm<UseCaseResult<typeof scoreSheetUc.uploadScoreSheet>>(
    `/executions/${seg(execId)}/score-sheet/upload`,
    form,
  );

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
  sendJson<UseCaseResult<typeof createUc.createExecution>>(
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
  sendJson<UseCaseResult<typeof startUc.updateExecution>>(
    'PATCH',
    `/executions/${seg(execId)}`,
    body,
    opts,
  );

export const startExecution = (execId: string, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof startUc.startExecution>>(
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
  sendJson<UseCaseResult<typeof submissionUc.submitMySubmission>>(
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
  sendJson<UseCaseResult<typeof replaceExpertUc.replaceExecutionExpert>>(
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
  sendJson<UseCaseResult<typeof finishUc.completeExecution>>(
    'POST',
    `/executions/${seg(execId)}/complete`,
    body,
    opts,
  );

export const revokeExecution = (execId: string, body: Body<'reason'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof finishUc.revokeExecution>>(
    'POST',
    `/executions/${seg(execId)}/revoke`,
    body,
    opts,
  );

export const getExecutionResult = (execId: string, opts?: CallOptions) =>
  getJson<ExecutionResult>(`/executions/${seg(execId)}/result`, opts);
