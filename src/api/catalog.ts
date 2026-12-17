// 目录类数据：有序阶段、评审种类、项目批次。
import type * as batches from '../../packages/application/src/batches.ts';
import type * as kinds from '../../packages/application/src/review-kinds.ts';
import type * as stages from '../../packages/application/src/stages.ts';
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

export type StageList = UseCaseResult<typeof stages.listStages>;
export type Stage = StageList['stages'][number];
/** 选择阶段的下拉框只用到这几项（阶段目录与项目详情里的阶段都满足）。 */
export type StageOption = Pick<Stage, 'stageCode' | 'name' | 'sortOrder'>;
export type ReviewKindList = UseCaseResult<typeof kinds.listReviewKinds>;
export type ReviewKind = ReviewKindList['kinds'][number];
export type BatchList = UseCaseResult<typeof batches.listBatches>;
export type Batch = BatchList['batches'][number];

// ---- 有序阶段 ----
export const listStages = (query: QueryParams<'includeInactive'> = {}, opts?: CallOptions) =>
  getJson<StageList>(withQuery('/stages', query), opts);

export const replaceStages = (body: Body<'replaceStages'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof stages.replaceStages>>('PUT', '/stages', body, opts);

// ---- 评审种类 ----
export const listReviewKinds = (query: QueryParams<'includeInactive'> = {}, opts?: CallOptions) =>
  getJson<ReviewKindList>(withQuery('/review-kinds', query), opts);

export const replaceReviewKinds = (body: Body<'replaceReviewKinds'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof kinds.replaceReviewKinds>>('PUT', '/review-kinds', body, opts);

// ---- 项目批次 ----
export const listBatches = (opts?: CallOptions) => getJson<BatchList>('/batches', opts);

export const createBatch = (body: Body<'createBatch'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof batches.createBatch>>('POST', '/batches', body, opts);

export const updateBatch = (batchId: string, body: Body<'updateBatch'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof batches.updateBatch>>(
    'PATCH',
    `/batches/${seg(batchId)}`,
    body,
    opts,
  );

export const deleteBatch = (batchId: string, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof batches.deleteBatch>>(
    'DELETE',
    `/batches/${seg(batchId)}`,
    undefined,
    opts,
  );

/** 把一批项目设到某个批次（或清空批次）。 */
export const setProjectsBatch = (body: Body<'setProjectsBatch'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof batches.setProjectsBatch>>('PUT', '/projects/batch', body, opts);
