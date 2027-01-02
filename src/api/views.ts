// 本体语义聚合读模型接口（工作台摘要、任务上下文、项目全景、全局快速定位）。
import type * as auditFeedUc from '../../packages/application/src/views/audit-feed.ts';
import type * as projectOverviewUc from '../../packages/application/src/views/project-overview.ts';
import type * as quickSearchUc from '../../packages/application/src/views/quick-search.ts';
import type * as taskContextUc from '../../packages/application/src/views/task-context.ts';
import type * as workspaceSummaryUc from '../../packages/application/src/views/workspace-summary.ts';
import {
  type CallOptions,
  type QueryParams,
  type UseCaseResult,
  getJson,
  seg,
  withQuery,
} from './http.ts';

export type WorkspaceSummary = UseCaseResult<typeof workspaceSummaryUc.getWorkspaceSummary>;
export type TaskContextView = UseCaseResult<typeof taskContextUc.getTaskContext>;
export type ProjectOverviewView = UseCaseResult<typeof projectOverviewUc.getProjectOverview>;
export type QuickSearchResult = UseCaseResult<typeof quickSearchUc.quickSearch>;
export type QuickSearchItem = QuickSearchResult['items'][number];
export type BusinessAuditFeedResult = UseCaseResult<typeof auditFeedUc.getBusinessAuditFeed>;
export type BusinessAuditEvent = BusinessAuditFeedResult['items'][number];

export const getWorkspaceSummary = (opts?: CallOptions) =>
  getJson<WorkspaceSummary>('/workspace/summary', opts);

export const getTaskContext = (taskId: string, opts?: CallOptions) =>
  getJson<TaskContextView>(`/tasks/${seg(taskId)}/context`, opts);

export const getProjectOverview = (projectId: string, opts?: CallOptions) =>
  getJson<ProjectOverviewView>(`/projects/${seg(projectId)}/overview`, opts);

export const quickSearch = (query: QueryParams<'quickSearch'> = {}, opts?: CallOptions) =>
  getJson<QuickSearchResult>(withQuery('/search/quick', query), opts);

export const getBusinessAuditFeed = (query: QueryParams<'auditFeed'> = {}, opts?: CallOptions) =>
  getJson<BusinessAuditFeedResult>(withQuery('/audit/feed', query), opts);
