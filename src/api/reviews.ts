// 评审：列表、详情、新建与修改、纳入项目、关闭与废弃，以及评审内的评分模型（修改锁、保存、确认、Excel 导入、助手）。
import type * as rubric from '../../packages/application/src/review-rubric.ts';
import type * as rubricImport from '../../packages/application/src/review-rubric-import.ts';
import type * as reviewQueries from '../../packages/application/src/reviews/queries.ts';
import type * as reviewManage from '../../packages/application/src/reviews/manage.ts';
import type * as reviewLifecycle from '../../packages/application/src/reviews/lifecycle.ts';
import {
  type Body,
  type CallOptions,
  type QueryParams,
  type UseCaseResult,
  getJson,
  seg,
  sendForm,
  sendJson,
  withQuery,
} from './http.ts';
import type { StartedJob } from './jobs.ts';

export type ReviewList = UseCaseResult<typeof reviewQueries.listReviews>;
export type ReviewDetail = UseCaseResult<typeof reviewQueries.getReview>;
export type ReviewRubricView = UseCaseResult<typeof rubric.getReviewRubric>;
export type RubricCopilotResult = UseCaseResult<typeof rubricImport.runReviewRubricCopilot>;
export type RubricImportResult = UseCaseResult<typeof rubricImport.importReviewRubricFromExcel>;

export const listReviews = (query: QueryParams<'listReviews'> = {}, opts?: CallOptions) =>
  getJson<ReviewList>(withQuery('/reviews', query), opts);

export const getReview = (reviewId: string, opts?: CallOptions) =>
  getJson<ReviewDetail>(`/reviews/${seg(reviewId)}`, opts);

export const createReview = (body: Body<'createReview'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof reviewManage.createReview>>('POST', '/reviews', body, opts);

export const updateReview = (reviewId: string, body: Body<'updateReview'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof reviewManage.updateReview>>(
    'PATCH',
    `/reviews/${seg(reviewId)}`,
    body,
    opts,
  );

export const setReviewProjects = (
  reviewId: string,
  body: Body<'setReviewProjects'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof reviewManage.setReviewProjects>>(
    'PUT',
    `/reviews/${seg(reviewId)}/projects`,
    body,
    opts,
  );

export const closeReview = (reviewId: string, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof reviewLifecycle.closeReview>>(
    'POST',
    `/reviews/${seg(reviewId)}/close`,
    {},
    opts,
  );

export const discardReview = (reviewId: string, body: Body<'discardReview'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof reviewManage.discardReview>>(
    'POST',
    `/reviews/${seg(reviewId)}/discard`,
    body,
    opts,
  );

// ---- 评审内的评分模型 ----
export const getReviewRubric = (reviewId: string, opts?: CallOptions) =>
  getJson<ReviewRubricView>(`/reviews/${seg(reviewId)}/rubric`, opts);

export const updateReviewRubric = (
  reviewId: string,
  body: Body<'updateReviewRubric'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof rubric.updateReviewRubric>>(
    'PUT',
    `/reviews/${seg(reviewId)}/rubric`,
    body,
    opts,
  );

export const confirmReviewRubric = (reviewId: string, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof rubric.confirmReviewRubric>>(
    'POST',
    `/reviews/${seg(reviewId)}/rubric/confirm`,
    {},
    opts,
  );

export const takeRubricEditLock = (reviewId: string, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof rubric.takeRubricEditLock>>(
    'POST',
    `/reviews/${seg(reviewId)}/rubric/lock`,
    {},
    opts,
  );

export const releaseRubricEditLock = (reviewId: string, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof rubric.releaseRubricEditLock>>(
    'DELETE',
    `/reviews/${seg(reviewId)}/rubric/lock`,
    undefined,
    opts,
  );

/** 从 Excel 导入评分模型（表单里带 file，可带 name）。 */
/** 发起 Excel 导入（长任务）；用 waitForJob 取结果（RubricImportResult）。 */
export const startReviewRubricExcelImport = (reviewId: string, form: FormData) =>
  sendForm<StartedJob>(`/reviews/${seg(reviewId)}/rubric/import-excel`, form);

/** 发起一次评分模型助手对话（长任务）；用 waitForJob 取结果（RubricCopilotResult），结果只是建议。 */
export const startRubricCopilot = (reviewId: string, body: Body<'rubricCopilotChat'>) =>
  sendJson<StartedJob>('POST', `/reviews/${seg(reviewId)}/rubric/copilot/chat`, body);
