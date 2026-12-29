// 模板与目录：任务模板、评审模型。
import type * as reviewModels from '../../packages/application/src/review-models.ts';
import type * as taskTemplates from '../../packages/application/src/task-templates.ts';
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

export type ReviewModelList = UseCaseResult<typeof reviewModels.listReviewModels>;
export type ReviewModel = ReviewModelList['reviewModels'][number];

export type TaskTemplateList = UseCaseResult<typeof taskTemplates.listTaskTemplates>;
export type TaskTemplate = TaskTemplateList['taskTemplates'][number];

// ---- 任务模板 ----
export const listTaskTemplates = (opts?: CallOptions) =>
  getJson<TaskTemplateList>('/task-templates', opts);

export const createTaskTemplate = (body: Body<'createTaskTemplate'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof taskTemplates.createTaskTemplate>>(
    'POST',
    '/task-templates',
    body,
    opts,
  );

export const updateTaskTemplate = (
  templateCode: string,
  body: Body<'updateTaskTemplate'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof taskTemplates.updateTaskTemplate>>(
    'PATCH',
    `/task-templates/${seg(templateCode)}`,
    body,
    opts,
  );

// ---- 评审模型 ----
export const listReviewModels = (query: QueryParams<'includeInactive'> = {}, opts?: CallOptions) =>
  getJson<ReviewModelList>(withQuery('/review-models', query), opts);

export const createReviewModel = (body: Body<'createReviewModel'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof reviewModels.createReviewModel>>(
    'POST',
    '/review-models',
    body,
    opts,
  );

export const updateReviewModel = (
  reviewModelId: string,
  body: Body<'updateReviewModel'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof reviewModels.updateReviewModel>>(
    'PATCH',
    `/review-models/${seg(reviewModelId)}`,
    body,
    opts,
  );
