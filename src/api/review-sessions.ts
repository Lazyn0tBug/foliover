// 评审会与日程：登记评审会、排进日程、改计划时间、取消日程、发通知；项目与专家的日程。
import type * as sessions from '../../packages/application/src/review-sessions.ts';
import type * as sessionViews from '../../packages/application/src/review-sessions-view.ts';
import { type Body, type CallOptions, type UseCaseResult, getJson, seg, sendJson } from './http.ts';

export type ReviewSessionList = UseCaseResult<typeof sessionViews.listReviewSessions>;
export type ReviewSessionView = ReviewSessionList['sessions'][number];
export type ReviewSessionItemView = ReviewSessionView['items'][number];
export type ReviewSessionActivity = ReviewSessionList['activities'][number];
export type MySessionList = UseCaseResult<typeof sessionViews.listProjectSessions>;
export type MySessionView = MySessionList['sessions'][number];

export const listReviewSessions = (reviewId: string, opts?: CallOptions) =>
  getJson<ReviewSessionList>(`/reviews/${seg(reviewId)}/sessions`, opts);

export const createReviewSession = (
  reviewId: string,
  body: Body<'createReviewSession'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof sessions.createReviewSession>>(
    'POST',
    `/reviews/${seg(reviewId)}/sessions`,
    body,
    opts,
  );

export const updateReviewSession = (
  sessionId: string,
  body: Body<'updateReviewSession'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof sessions.updateReviewSession>>(
    'PATCH',
    `/review-sessions/${seg(sessionId)}`,
    body,
    opts,
  );

export const addSessionItems = (
  sessionId: string,
  body: Body<'addSessionItems'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof sessions.addSessionItems>>(
    'POST',
    `/review-sessions/${seg(sessionId)}/items`,
    body,
    opts,
  );

export const updateSessionItem = (
  itemId: string,
  body: Body<'updateSessionItem'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof sessions.updateSessionItem>>(
    'PATCH',
    `/review-session-items/${seg(itemId)}`,
    body,
    opts,
  );

export const cancelSessionItem = (
  itemId: string,
  body: Body<'cancelSessionItem'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof sessions.cancelSessionItem>>(
    'POST',
    `/review-session-items/${seg(itemId)}/cancel`,
    body,
    opts,
  );

export const sendSessionNotice = (sessionId: string, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof sessionViews.sendSessionNotice>>(
    'POST',
    `/review-sessions/${seg(sessionId)}/notice`,
    {},
    opts,
  );

export const listProjectSessions = (projectId: string, opts?: CallOptions) =>
  getJson<MySessionList>(`/projects/${seg(projectId)}/review-sessions`, opts);

export const listMySessions = (opts?: CallOptions) =>
  getJson<MySessionList>('/me/review-sessions', opts);
