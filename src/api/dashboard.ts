// 结果看板：整体看板、单项目看板与 AI 分析（历史与流式生成）。
import type * as analysis from '../../packages/application/src/dashboard-analysis.ts';
import type * as uc from '../../packages/application/src/dashboard.ts';
import {
  type Body,
  type CallOptions,
  type QueryParams,
  type UseCaseResult,
  apiSsePost,
  getJson,
  seg,
  withQuery,
} from './http.ts';

export type DashboardOverview = UseCaseResult<typeof uc.getDashboardOverview>;
export type ProjectDashboard = UseCaseResult<typeof uc.getProjectDashboard>;
export type DashboardAnalysisList = UseCaseResult<typeof analysis.getDashboardAnalyses>;
export type DashboardAnalysis = UseCaseResult<typeof analysis.getDashboardAnalysisById>;
/** 流式生成结束时 done 事件的内容（路由把保存好的分析包在 analysis 里）。 */
export type DashboardAnalysisRunResult = {
  analysis: UseCaseResult<typeof analysis.runDashboardAnalysis>;
};

export const getDashboardOverview = (
  query: QueryParams<'dashboardOverview'> = {},
  opts?: CallOptions,
) => getJson<DashboardOverview>(withQuery('/dashboard/overview', query), opts);

export const getProjectDashboard = (projectId: string, opts?: CallOptions) =>
  getJson<ProjectDashboard>(`/dashboard/projects/${seg(projectId)}`, opts);

export const listDashboardAnalyses = (
  query: QueryParams<'dashboardAnalyses'> = {},
  opts?: CallOptions,
) => getJson<DashboardAnalysisList>(withQuery('/dashboard/analyses', query), opts);

export const getDashboardAnalysis = (analysisId: string, opts?: CallOptions) =>
  getJson<DashboardAnalysis>(`/dashboard/analyses/${seg(analysisId)}`, opts);

/** 生成一次 AI 分析：流式返回进度，结束时给出保存好的分析。 */
export const runDashboardAnalysis = (
  body: Body<'dashboardAnalysisRun'>,
  handlers: Parameters<typeof apiSsePost<DashboardAnalysisRunResult>>[2],
) => apiSsePost<DashboardAnalysisRunResult>('/dashboard/analyses', body, handlers);
