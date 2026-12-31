/**
 * 评审开评前提的可查询判定（DOC-10 §6.2）：
 * 返回结构化的 blockers 列表，供语义读模型直接提示“还需要什么”，
 * 同时也与开评动作的前置规则保持单一真相源。
 */
export type ReadinessBlockerCode =
  | 'REVIEW_CLOSED'
  | 'REVIEW_MODEL_MISSING'
  | 'REVIEW_MODEL_INACTIVE'
  | 'RUBRIC_MISSING'
  | 'RUBRIC_NOT_CONFIRMED'
  | 'EXPERTS_NOT_DISPATCHED'
  | 'SESSION_NOT_SCHEDULED'
  | 'OBJECTIVE_DATA_INCOMPLETE';

export interface ReadinessBlocker {
  code: ReadinessBlockerCode;
  label: string;
  detail: string;
  actionHint: string;
}

export interface ReviewStartReadinessFacts {
  reviewStatus: 'PLANNING' | 'IN_PROGRESS' | 'CLOSED';
  hasReviewModel: boolean;
  reviewModelActive: boolean;
  hasBaseline: boolean;
  baselineConfirmed: boolean;
  expertCount: number;
  hasOpenSchedule: boolean;
  objectiveTotal?: number;
  objectiveEntered?: number;
}

export interface ReadinessEvaluation {
  ready: boolean;
  blockers: ReadinessBlocker[];
}

export function evaluateReviewStartReadiness(
  facts: ReviewStartReadinessFacts,
): ReadinessEvaluation {
  const blockers: ReadinessBlocker[] = [];

  if (facts.reviewStatus === 'CLOSED') {
    blockers.push({
      code: 'REVIEW_CLOSED',
      label: '评审已关闭',
      detail: '该评审已关闭，不能发起新轮次',
      actionHint: '查看历史结果',
    });
  }
  if (!facts.hasReviewModel) {
    blockers.push({
      code: 'REVIEW_MODEL_MISSING',
      label: '未选择评审模型',
      detail: '开评前须为评审选定评审模型',
      actionHint: '选择评审模型',
    });
  } else if (!facts.reviewModelActive && facts.reviewStatus === 'PLANNING') {
    blockers.push({
      code: 'REVIEW_MODEL_INACTIVE',
      label: '所选评审模型已停用',
      detail: '请改选启用中的评审模型后再开评',
      actionHint: '更换评审模型',
    });
  }
  if (!facts.hasBaseline) {
    blockers.push({
      code: 'RUBRIC_MISSING',
      label: '未配置评分模型',
      detail: '请选用已有基线或在评审中导入评分模型',
      actionHint: '配置评分模型',
    });
  } else if (!facts.baselineConfirmed) {
    blockers.push({
      code: 'RUBRIC_NOT_CONFIRMED',
      label: '评分模型未确认',
      detail: '评审基线尚未确认当前内容，确认后方可开评',
      actionHint: '确认评分模型',
    });
  }
  if (facts.expertCount < 1) {
    blockers.push({
      code: 'EXPERTS_NOT_DISPATCHED',
      label: '尚未分派专家',
      detail: '该项目尚未分派评审专家，请先完成分派',
      actionHint: '分派专家',
    });
  }
  if (!facts.hasOpenSchedule) {
    blockers.push({
      code: 'SESSION_NOT_SCHEDULED',
      label: '未排入评审会',
      detail: '该项目尚未安排到评审会日程中',
      actionHint: '安排评审会',
    });
  }
  const objTotal = facts.objectiveTotal ?? 0;
  const objEntered = facts.objectiveEntered ?? objTotal;
  if (objTotal > 0 && objEntered < objTotal) {
    blockers.push({
      code: 'OBJECTIVE_DATA_INCOMPLETE',
      label: '客观数据未录齐',
      detail: `还有 ${objTotal - objEntered} 项客观数据未录入完成`,
      actionHint: '录入客观数据',
    });
  }

  return {
    ready: blockers.length === 0,
    blockers,
  };
}
