/**
 * 公式范本：常用的客观项算法，填参数即生成公式（v7.2）。
 *
 * 客观项录入的是两个个数：应完成与已完成；公式可引用 `应完成`、`已完成`、
 * `完成率`（= 已完成 / 应完成 × 100，百分数，系统算出）与 `满分`（仅计分项）。
 * 进阶情况直接写公式（范本记为“自定义”，即 template 为空）。
 * 计算只认生成的 formula，template 只用于编辑台回填参数。
 */
import { ACTUAL_VAR, FormulaError, MAX_SCORE_VAR, RATE_VAR, TARGET_VAR } from './formula.ts';
import type { FormulaTemplateKind } from './hybrid-types.ts';

export interface FormulaTemplateMeta {
  kind: FormulaTemplateKind;
  label: string;
  itemKind: 'SCORE' | 'PASS_FAIL';
}

export const FORMULA_TEMPLATES: readonly FormulaTemplateMeta[] = [
  { kind: 'RATE_TIERS', label: '按完成率分档', itemKind: 'SCORE' },
  { kind: 'COUNT_TIERS', label: '按完成数分档', itemKind: 'SCORE' },
  { kind: 'RATE_SCORE', label: '按完成率折算', itemKind: 'SCORE' },
  { kind: 'SHORTFALL_DEDUCTION', label: '按未完成数扣分', itemKind: 'SCORE' },
  { kind: 'RATE_PASS', label: '完成率达标', itemKind: 'PASS_FAIL' },
  { kind: 'COUNT_PASS', label: '完成数达标', itemKind: 'PASS_FAIL' },
];

export const FORMULA_TEMPLATE_KINDS: ReadonlySet<FormulaTemplateKind> = new Set(
  FORMULA_TEMPLATES.map((t) => t.kind),
);

export function templateMeta(kind: FormulaTemplateKind): FormulaTemplateMeta {
  const meta = FORMULA_TEMPLATES.find((t) => t.kind === kind);
  if (!meta) throw new FormulaError(`未知的公式范本：${String(kind)}`);
  return meta;
}

function num(v: unknown, label: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new FormulaError(`范本参数「${label}」必须是数字`);
  }
  return v;
}

function nonNegative(v: unknown, label: string): number {
  const n = num(v, label);
  if (n < 0) throw new FormulaError(`范本参数「${label}」不能小于 0`);
  return n;
}

function count(v: unknown, label: string): number {
  const n = nonNegative(v, label);
  if (!Number.isInteger(n)) throw new FormulaError(`范本参数「${label}」必须是整数`);
  return n;
}

/** 数字写进公式：负数加括号，避免与前面的运算符连写 */
function lit(n: number): string {
  const s = String(Math.round(n * 1e6) / 1e6);
  return n < 0 ? `(${s})` : s;
}

/** 分档：按门槛从高到低排列，达到的最高档得分，都达不到得 0 */
function tiersFormula(
  raw: unknown,
  key: 'minRate' | 'minCount',
  variable: string,
  maxScore: number,
): string {
  const what = key === 'minRate' ? '完成率' : '完成数';
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new FormulaError(`按${what}分档至少需要 1 个档位`);
  }
  if (raw.length > 20) throw new FormulaError(`按${what}分档最多 20 个档位`);
  const tiers = raw.map((t, i) => {
    const r = (t ?? {}) as Record<string, unknown>;
    const min =
      key === 'minRate'
        ? nonNegative(r.minRate, `第 ${i + 1} 档完成率`)
        : count(r.minCount, `第 ${i + 1} 档完成数`);
    const score = num(r.score, `第 ${i + 1} 档得分`);
    if (score < 0 || score > maxScore + 1e-9) {
      throw new FormulaError(`第 ${i + 1} 档得分必须在 0 ~ ${maxScore} 之间`);
    }
    return { min, score };
  });
  const sorted = [...tiers].sort((a, b) => b.min - a.min);
  for (let i = 1; i < sorted.length; i += 1) {
    if (Math.abs(sorted[i].min - sorted[i - 1].min) < 1e-9) {
      throw new FormulaError(`分档门槛不能重复：${sorted[i].min}`);
    }
  }
  return sorted.reduceRight(
    (acc, t) => `IF(${variable} >= ${lit(t.min)}, ${lit(t.score)}, ${acc})`,
    '0',
  );
}

/**
 * 由范本与参数生成公式文本。各范本参数：
 * - RATE_TIERS：tiers[{ minRate, score }]，minRate 为百分数；达到的最高档得分，都达不到得 0
 * - COUNT_TIERS：tiers[{ minCount, score }]；达到的最高档得分，都达不到得 0
 * - RATE_SCORE：无；MIN(完成率 / 100, 1) × 满分
 * - SHORTFALL_DEDUCTION：perMissing（每少完成 1 个扣分），最低 0 分
 * - RATE_PASS：minRate（完成率达到即通过）
 * - COUNT_PASS：minCount?（已完成达到即通过）；不填为“已完成 >= 应完成”
 */
export function templateToFormula(
  kind: FormulaTemplateKind,
  params: Record<string, unknown>,
  maxScore?: number,
): { formula: string } {
  const meta = templateMeta(kind);
  if (meta.itemKind === 'SCORE' && (typeof maxScore !== 'number' || !(maxScore > 0))) {
    throw new FormulaError('计分范本需要大于 0 的满分');
  }
  const p = params ?? {};
  let formula: string;
  switch (kind) {
    case 'RATE_TIERS':
      formula = tiersFormula(p.tiers, 'minRate', RATE_VAR, maxScore as number);
      break;
    case 'COUNT_TIERS':
      formula = tiersFormula(p.tiers, 'minCount', ACTUAL_VAR, maxScore as number);
      break;
    case 'RATE_SCORE':
      formula = `MIN(${RATE_VAR} / 100, 1) * ${MAX_SCORE_VAR}`;
      break;
    case 'SHORTFALL_DEDUCTION': {
      const per = num(p.perMissing, '每少 1 个扣分');
      if (per <= 0) throw new FormulaError('范本参数「每少 1 个扣分」必须大于 0');
      formula = `MAX(${MAX_SCORE_VAR} - MAX(${TARGET_VAR} - ${ACTUAL_VAR}, 0) * ${lit(per)}, 0)`;
      break;
    }
    case 'RATE_PASS':
      formula = `${RATE_VAR} >= ${lit(nonNegative(p.minRate, '达标完成率'))}`;
      break;
    case 'COUNT_PASS':
      formula =
        p.minCount === undefined || p.minCount === null
          ? `${ACTUAL_VAR} >= ${TARGET_VAR}`
          : `${ACTUAL_VAR} >= ${lit(count(p.minCount, '达标完成数'))}`;
      break;
  }
  return { formula };
}
