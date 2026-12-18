// 结果看板：整体看板、单项目看板与 AI 分析（历史与以长任务生成）。
import type * as analysis from '../../packages/application/src/dashboard-analysis.ts';
import type * as uc from '../../packages/application/src/dashboard.ts';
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
import type { StartedJob } from './jobs.ts';

export type DashboardOverview = UseCaseResult<typeof uc.getDashboardOverview>;
export type ProjectDashboard = UseCaseResult<typeof uc.getProjectDashboard>;
export type DashboardAnalysisList = UseCaseResult<typeof analysis.getDashboardAnalyses>;
export type DashboardAnalysis = UseCaseResult<typeof analysis.getDashboardAnalysisById>;
/** 生成任务成功时的结果：保存好的分析（与按编号查询的分析相同）。 */
export type DashboardAnalysisRunResult = UseCaseResult<typeof analysis.runDashboardAnalysis>;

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

/** 发起一次 AI 分析：立即返回任务，用 waitForJob 轮询进度，成功时结果是保存好的分析。 */
export const startDashboardAnalysis = (body: Body<'dashboardAnalysisRun'>, opts?: CallOptions) =>
  sendJson<StartedJob>('POST', '/dashboard/analyses', body, opts);
