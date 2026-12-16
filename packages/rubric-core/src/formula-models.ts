/**
 * 公式模型（v7.3）：有限的几种客观项算法，选用后得到一条起始公式，再按评分表改成实际的数字。
 *
 * 公式模型只是起始文本：评分模型里只存公式，不记录用的是哪个模型，计算也只认公式。
 * 分档直接写成 IFS（或嵌套 IF），不另设档位表。
 * 公式可引用 `应完成`、`已完成`、`完成率`（= 已完成 / 应完成 × 100，百分数，系统算出）
 * 与 `满分`（仅计分项）。
 */

export type FormulaModelId =
  | 'RATE_TIERS'
  | 'COUNT_TIERS'
  | 'RATE_SCORE'
  | 'SHORTFALL_DEDUCTION'
  | 'RATE_PASS'
  | 'COUNT_PASS';

export interface FormulaModel {
  id: FormulaModelId;
  name: string;
  /** 适用的客观项种类：计分项或通过项 */
  kind: 'SCORE' | 'PASS_FAIL';
  starterFormula: string;
}

export const FORMULA_MODELS: readonly FormulaModel[] = [
  {
    id: 'RATE_TIERS',
    name: '按完成率分档',
    kind: 'SCORE',
    starterFormula: 'IFS(完成率 >= 100, 8, 完成率 >= 60, 5, TRUE, 0)',
  },
  {
    id: 'COUNT_TIERS',
    name: '按完成数分档',
    kind: 'SCORE',
    starterFormula: 'IFS(已完成 >= 6, 8, 已完成 >= 4, 5, TRUE, 0)',
  },
  {
    id: 'RATE_SCORE',
    name: '按完成率折算',
    kind: 'SCORE',
    starterFormula: 'MIN(完成率 / 100, 1) * 满分',
  },
  {
    id: 'SHORTFALL_DEDUCTION',
    name: '按未完成数扣分',
    kind: 'SCORE',
    starterFormula: 'MAX(满分 - MAX(应完成 - 已完成, 0) * 2, 0)',
  },
  { id: 'RATE_PASS', name: '完成率达标', kind: 'PASS_FAIL', starterFormula: '完成率 >= 80' },
  { id: 'COUNT_PASS', name: '完成数达标', kind: 'PASS_FAIL', starterFormula: '已完成 >= 应完成' },
];

/** 计分项的缺省公式模型：按完成率分档 */
export const DEFAULT_SCORE_FORMULA_MODEL: FormulaModelId = 'RATE_TIERS';
/** 通过项的缺省公式模型：完成数达标 */
export const DEFAULT_PASS_FORMULA_MODEL: FormulaModelId = 'COUNT_PASS';

export const FORMULA_MODEL_IDS: ReadonlySet<string> = new Set(FORMULA_MODELS.map((m) => m.id));

export function formulaModel(id: string): FormulaModel | undefined {
  return FORMULA_MODELS.find((m) => m.id === id);
}

/** 某种客观项可用的公式模型 */
export function formulaModelsFor(kind: 'SCORE' | 'PASS_FAIL'): FormulaModel[] {
  return FORMULA_MODELS.filter((m) => m.kind === kind);
}
