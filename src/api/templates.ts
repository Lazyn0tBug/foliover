// 模板与目录：评审模型。
import type * as reviewModels from '../../packages/application/src/review-models.ts';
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
