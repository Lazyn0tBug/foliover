/**
 * AI 执行记录（agent_run_trace）的保留规则（2026-12-17 与用户确定）。
 *
 * 一条记录同时满足下面两条才清除：
 * 1. 生成已超过 90 天；
 * 2. 能对到评审，且对到的评审都已关闭（评审状态 CLOSED，之后不会再出分或重评）。
 *
 * 「能对到评审」只有两种：
 * - 评分模型编译（RUBRIC_COPILOT）：Excel 导入的记录挂在新建的评分模型上，AI 调整的记录挂在所调整的基线上；
 *   用到该评分模型（评审基线属于它）或该基线的评审都已关闭才清除；
 *   没有任何评审用到的（只在评分模型页调整的初始基线、已删除的评分模型、所属评审已废弃的基线），记录一律保留。
 * - 看板分析（DASHBOARD_ANALYSIS）：只有分析范围指定了某个评审的，该评审已关闭才清除；
 *   范围是项目、项目集或阶段的分析，以及没有存成分析的执行（失败的分析），记录一律保留。
 *   清除的只是执行过程，看板上的分析结果本身保留（dashboard_analysis.trace_record_id 置空）。
 * 其他种类的记录一律保留。
 */
import type { DashboardAnalysisScope } from './dashboard-analysis.ts';
import type { ReviewStatus } from './types.ts';

export const AI_TRACE_RETENTION_DAYS = 90;
/** worker 隔多少天清理一次。 */
export const AI_TRACE_PURGE_INTERVAL_DAYS = 15;

export interface AiTraceRef {
  id: string;
  agentType: string;
  businessRefId: string | null;
}

export interface AiTraceReviewRef {
  id: string;
  /** 评审的评审基线（AI 调整记录的业务引用即基线 ID） */
  baselineId: string | null;
  /** 评审基线所属的评分模型（Excel 导入记录的业务引用即评分模型 ID） */
  rubricId?: string | null;
  status: ReviewStatus;
}

export interface AiTracePurgePlan {
  /** 要清除的记录 id。 */
  ids: string[];
  /** 各种类清除的条数。 */
  purgedByType: { RUBRIC_COPILOT: number; DASHBOARD_ANALYSIS: number };
  /** 超过保留期但不满足清除条件、继续保留的条数。 */
  keptCount: number;
}

/** 保留期的截止时间：早于它生成的记录才考虑清除。 */
export function aiTraceRetentionCutoff(now: Date): Date {
  return new Date(now.getTime() - AI_TRACE_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * 从超过保留期的记录里挑出可以清除的。
 * @param traces 超过保留期的记录（调用方已按生成时间筛过）
 * @param reviews 全部评审（含评审基线与状态）
 * @param analysisScopes 看板分析记录 id → 该次分析的范围（只含存成了分析的执行）
 */
export function planAiTracePurge(input: {
  traces: readonly AiTraceRef[];
  reviews: readonly AiTraceReviewRef[];
  analysisScopes: ReadonlyMap<string, DashboardAnalysisScope>;
}): AiTracePurgePlan {
  const reviewById = new Map(input.reviews.map((r) => [r.id, r]));
  const reviewsByRubric = new Map<string, AiTraceReviewRef[]>();
  for (const r of input.reviews) {
    for (const key of [r.baselineId, r.rubricId]) {
      if (!key) continue;
      const list = reviewsByRubric.get(key);
      if (list) list.push(r);
      else reviewsByRubric.set(key, [r]);
    }
  }

  const ids: string[] = [];
  const purgedByType = { RUBRIC_COPILOT: 0, DASHBOARD_ANALYSIS: 0 };
  for (const trace of input.traces) {
    if (trace.agentType === 'RUBRIC_COPILOT') {
      const using = trace.businessRefId ? (reviewsByRubric.get(trace.businessRefId) ?? []) : [];
      if (using.length > 0 && using.every((r) => r.status === 'CLOSED')) {
        ids.push(trace.id);
        purgedByType.RUBRIC_COPILOT += 1;
      }
    } else if (trace.agentType === 'DASHBOARD_ANALYSIS') {
      const scope = input.analysisScopes.get(trace.id);
      const reviewId = scope?.type === 'OVERVIEW' ? scope.reviewId : null;
      if (reviewId && reviewById.get(reviewId)?.status === 'CLOSED') {
        ids.push(trace.id);
        purgedByType.DASHBOARD_ANALYSIS += 1;
      }
    }
  }
  return { ids, purgedByType, keptCount: input.traces.length - ids.length };
}
