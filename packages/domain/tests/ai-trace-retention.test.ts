import { describe, expect, test } from 'bun:test';
import {
  AI_TRACE_RETENTION_DAYS,
  aiTraceRetentionCutoff,
  planAiTracePurge,
  type AiTraceReviewRef,
} from '../src/activities/review/ai-trace-retention.ts';
import type { DashboardAnalysisScope } from '../src/activities/review/dashboard-analysis.ts';

/** AI 执行记录的清除规则：超过 90 天（调用方筛过）且对到的评审都已关闭才清除。 */
describe('AI 执行记录保留规则', () => {
  const reviews: AiTraceReviewRef[] = [
    { id: 'rv-closed-a', baselineId: 'rb-all-closed', rubricId: 'rm-closed', status: 'CLOSED' },
    { id: 'rv-closed-b', baselineId: 'rb-all-closed', rubricId: 'rm-closed', status: 'CLOSED' },
    { id: 'rv-closed-c', baselineId: 'rb-mixed', rubricId: 'rm-mixed', status: 'CLOSED' },
    { id: 'rv-open', baselineId: 'rb-mixed-open', rubricId: 'rm-mixed', status: 'IN_PROGRESS' },
    { id: 'rv-planning', baselineId: null, status: 'PLANNING' },
  ];

  test('截止时间是当前时间往前 90 天', () => {
    const now = new Date('2026-12-17T00:00:00.000Z');
    expect(AI_TRACE_RETENTION_DAYS).toBe(90);
    expect(aiTraceRetentionCutoff(now).toISOString()).toBe('2026-09-18T00:00:00.000Z');
  });

  test('评分模型编译：对应评分模型或基线的评审都已关闭才清除，有一个未关闭或没有评审用到都保留', () => {
    const plan = planAiTracePurge({
      traces: [
        { id: 't1', agentType: 'RUBRIC_COPILOT', businessRefId: 'rb-all-closed' },
        { id: 't2', agentType: 'RUBRIC_COPILOT', businessRefId: 'rm-mixed' },
        { id: 't3', agentType: 'RUBRIC_COPILOT', businessRefId: 'rb-unused' },
        { id: 't4', agentType: 'RUBRIC_COPILOT', businessRefId: null },
        // Excel 导入的记录挂在评分模型上：用到该评分模型的评审都已关闭
        { id: 't5', agentType: 'RUBRIC_COPILOT', businessRefId: 'rm-closed' },
        // AI 调整挂在基线上：这份基线只被已关闭的评审用到，即使同一评分模型还有进行中的评审
        { id: 't6', agentType: 'RUBRIC_COPILOT', businessRefId: 'rb-mixed' },
      ],
      reviews,
      analysisScopes: new Map(),
    });
    expect(plan.ids).toEqual(['t1', 't5', 't6']);
    expect(plan.purgedByType).toEqual({ RUBRIC_COPILOT: 3, DASHBOARD_ANALYSIS: 0 });
    expect(plan.keptCount).toBe(3);
  });

  test('看板分析：只有范围指定了已关闭评审的才清除；项目、批次、阶段范围与没有存成分析的都保留', () => {
    const scopes = new Map<string, DashboardAnalysisScope>([
      ['d1', { type: 'OVERVIEW', reviewId: 'rv-closed-a' }],
      ['d2', { type: 'OVERVIEW', reviewId: 'rv-open' }],
      ['d3', { type: 'OVERVIEW', batchId: 'b1', stageCode: null, reviewId: null }],
      ['d4', { type: 'OVERVIEW', stageCode: 'S1' }],
      ['d5', { type: 'PROJECT', projectId: 'p1' }],
      ['d6', { type: 'OVERVIEW', reviewId: 'rv-deleted' }],
    ]);
    const plan = planAiTracePurge({
      traces: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'].map((id) => ({
        id,
        agentType: 'DASHBOARD_ANALYSIS',
        businessRefId: null,
      })),
      reviews,
      analysisScopes: scopes,
    });
    expect(plan.ids).toEqual(['d1']);
    expect(plan.purgedByType).toEqual({ RUBRIC_COPILOT: 0, DASHBOARD_ANALYSIS: 1 });
    expect(plan.keptCount).toBe(6);
  });

  test('其他种类一律保留；没有记录时什么都不清', () => {
    const plan = planAiTracePurge({
      traces: [{ id: 'x1', agentType: 'OTHER_AGENT', businessRefId: 'rb-all-closed' }],
      reviews,
      analysisScopes: new Map(),
    });
    expect(plan).toEqual({
      ids: [],
      purgedByType: { RUBRIC_COPILOT: 0, DASHBOARD_ANALYSIS: 0 },
      keptCount: 1,
    });
    expect(planAiTracePurge({ traces: [], reviews, analysisScopes: new Map() }).ids).toEqual([]);
  });
});
