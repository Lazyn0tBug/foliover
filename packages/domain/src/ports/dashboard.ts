import type {
  DashboardAnalysisHead,
  DashboardAnalysisRecord,
  DashboardAnalysisScope,
} from '../activities/review/dashboard-analysis.ts';
import type { DashboardItemRow } from '../activities/review/dashboard.ts';

// 看板数据与看板 AI 分析存档的仓储接口。

/** v6：结果看板的只读聚合查询。只读，不改变任何业务状态。 */
export interface DashboardRepository {
  /**
   * 列出评审项（挂在评审下的评审活动）及其轮次数、当前打分进度人数。
   * 过滤条件之间为“与”；batchId 按项目所属批次，stageCode 按评审项的研发阶段。
   */
  listDashboardItems(filter: {
    batchId?: string;
    stageCode?: string;
    reviewId?: string;
  }): Promise<DashboardItemRow[]>;
}

/** v6 P4.6：看板 AI 分析的存档。每次成功生成的分析都保存，之后查看不必重新调用模型。 */
export interface DashboardAnalysisRepository {
  createAnalysis(record: Omit<DashboardAnalysisRecord, 'createdAt'>): Promise<void>;
  /** 同一范围的分析条目（不含输入快照与输出全文），按生成时间倒序。 */
  listAnalysisHeads(scopeKey: string, limit: number): Promise<DashboardAnalysisHead[]>;
  findAnalysisById(analysisId: string): Promise<DashboardAnalysisRecord | undefined>;
  /** 给定 AI 执行记录 id，取引用它们的分析的范围（没有存成分析的执行不在结果里）。 */
  listAnalysisScopesByTraceIds(
    traceIds: readonly string[],
  ): Promise<Array<{ traceRecordId: string; scope: DashboardAnalysisScope }>>;
}
