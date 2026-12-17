import {
  FORMULA_MODELS,
  itemMaxScore,
  type FormulaModelId,
  type HybridRubricItemDTO,
  type ObjectiveMethodDTO,
  type PassVoteRule,
  type ScoringMethodDTO,
} from '../../../rubric-core/src/index.ts';
import type { CompareOperator } from '../../../infrastructure/src/excel/rubric-types.ts';

// 构造评估项计分方式的小工具：Excel 启发式编译、AI 工具与离线示范回复共用。

/** 可作为客观项录入单位的计数单位（百分比、时长等不是个数单位） */
const COUNT_UNITS = new Set(['个', '次', '项', '件', '篇', '台', '套']);

/** 公式模型：upsert_item 先选模型（得到起始公式），再按表格写公式 */
export const FORMULA_MODEL_ENUM = FORMULA_MODELS.map((m) => m.id) as [
  FormulaModelId,
  ...FormulaModelId[],
];

/** 写给 AI 的公式模型清单 */
export const FORMULA_MODEL_GUIDE = FORMULA_MODELS.map(
  (m) => `${m.id}（${m.name}，${m.kind === 'SCORE' ? '计分' : '通过'}）：${m.starterFormula}`,
).join('；');

export function expertScoreMethod(
  maxScore: number,
  requireCommentBelowRatio = 0.8,
): ScoringMethodDTO {
  return { method: 'EXPERT_SCORE', maxScore, requireCommentBelowRatio };
}

export function expertPassMethod(voteRule: PassVoteRule, majorityRatio?: number): ScoringMethodDTO {
  return {
    method: 'EXPERT_PASS',
    voteRule,
    ...(voteRule === 'MAJORITY' ? { majorityRatio: majorityRatio ?? 0.5001 } : {}),
    requireCommentWhenFailed: true,
  };
}

/**
 * 把表格里的阈值约束编译成客观通过项。客观数据按「应完成 / 已完成」个数录入：
 * 百分比下限选「完成率达标」模型，个数下限选「完成数达标」模型，再把表上的数写进公式；
 * 其余（上限、大于、等于、非整数个数）直接写公式，由业务管理员检查。
 */
export function objectiveThresholdMethod(
  operator: CompareOperator,
  targetValue: number,
  unit?: string,
): { scoring: ObjectiveMethodDTO; rule: string; formulaModel?: FormulaModelId } {
  const countUnit = unit && COUNT_UNITS.has(unit) ? unit : undefined;
  const base = { method: 'OBJECTIVE' as const, kind: 'PASS_FAIL' as const };
  if (unit === '%' && operator === '>=') {
    return {
      scoring: { ...base, formula: `完成率 >= ${targetValue}` },
      rule: `完成率 >= ${targetValue}%`,
      formulaModel: 'RATE_PASS',
    };
  }
  if (unit !== '%' && operator === '>=' && Number.isInteger(targetValue) && targetValue >= 0) {
    return {
      scoring: {
        ...base,
        ...(countUnit ? { unit: countUnit } : {}),
        formula: `已完成 >= ${targetValue}`,
      },
      rule: `已完成 >= ${targetValue}${countUnit ?? ''}`,
      formulaModel: 'COUNT_PASS',
    };
  }
  const variable = unit === '%' ? '完成率' : '已完成';
  const op = operator === '==' ? '=' : operator;
  return {
    scoring: {
      ...base,
      ...(countUnit ? { unit: countUnit } : {}),
      formula: `${variable} ${op} ${targetValue}`,
    },
    rule: `${variable} ${op} ${targetValue}${unit === '%' ? '%' : (countUnit ?? '')}（公式请核对）`,
  };
}

/** 维度满分 = 维度内非加分计分项满分之和 */
export function dimensionScoreSum(items: HybridRubricItemDTO[]): number | undefined {
  const sum = items.filter((it) => !it.bonus).reduce((acc, it) => acc + (itemMaxScore(it) ?? 0), 0);
  return sum > 0 ? Math.round(sum * 100) / 100 : undefined;
}

export function compareText(operator: string, targetValue: number, unit?: string): string {
  return `${operator} ${targetValue}${unit ?? ''}`;
}

export function roundToHalf(val: number): number {
  const stepped = Math.round(val * 2) / 2;
  return Math.max(0.5, stepped);
}
