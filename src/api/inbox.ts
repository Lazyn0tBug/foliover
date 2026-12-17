// 工作台：待办汇总与站内通知。
import type * as uc from '../../packages/application/src/inbox.ts';
import {
  type CallOptions,
  type QueryParams,
  type UseCaseResult,
  getJson,
  seg,
  sendJson,
  withQuery,
} from './http.ts';

export type TodoSummary = UseCaseResult<typeof uc.getTodoSummary>;
export type NotificationPage = UseCaseResult<typeof uc.listNotifications>;

export const getTodoSummary = (opts?: CallOptions) => getJson<TodoSummary>('/todos/summary', opts);

export const listNotifications = (query: QueryParams<'notifications'> = {}, opts?: CallOptions) =>
  getJson<NotificationPage>(withQuery('/notifications', query), opts);

export const markNotificationRead = (id: string, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof uc.markNotificationRead>>(
    'POST',
    `/notifications/${seg(id)}/read`,
    {},
    opts,
  );

export const markAllNotificationsRead = (opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof uc.markAllNotificationsRead>>(
    'POST',
    '/notifications/read-all',
    {},
    opts,
  );
