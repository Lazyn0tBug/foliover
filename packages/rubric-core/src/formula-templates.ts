/**
 * 公式范本：常用的客观项算法，填参数即生成公式与录入值定义（v7）。
 *
 * 每个范本只用一个录入值（名称与单位由参数给出）；进阶情况直接写公式（范本记为“自定义”，
 * 即 template 为空）。计算只认生成的 formula，template 只用于编辑台回填参数。
 */
import { FORMULA_NAME_RE, FormulaError, MAX_SCORE_VAR, RESERVED_NAMES } from './formula.ts';
import type { FormulaTemplateKind, ObjectiveInputDTO } from './hybrid-types.ts';

export type TemplateOperator = '>=' | '>' | '<=' | '<' | '=';

export interface TemplateTier {
  operator: TemplateOperator;
  value: number;
  score: number;
}

export interface FormulaTemplateMeta {
  kind: FormulaTemplateKind;
  label: string;
  itemKind: 'SCORE' | 'PASS_FAIL';
  inputType: 'NUMBER' | 'BOOLEAN';
}

export const FORMULA_TEMPLATES: readonly FormulaTemplateMeta[] = [
  { kind: 'RULE_TIERS', label: '规则计分（分档）', itemKind: 'SCORE', inputType: 'NUMBER' },
  { kind: 'RATIO_SCORE', label: '比例积分', itemKind: 'SCORE', inputType: 'NUMBER' },
  { kind: 'DEDUCTION', label: '扣分制', itemKind: 'SCORE', inputType: 'NUMBER' },
  { kind: 'COUNT_SCORE', label: '计数计分', itemKind: 'SCORE', inputType: 'NUMBER' },
  { kind: 'BOOL_SCORE', label: '是/否计分', itemKind: 'SCORE', inputType: 'BOOLEAN' },
  {
    kind: 'COMPARE_PASS',
    label: '数值比较（含比例通过）',
    itemKind: 'PASS_FAIL',
    inputType: 'NUMBER',
  },
  { kind: 'BOOL_PASS', label: '是/否通过', itemKind: 'PASS_FAIL', inputType: 'BOOLEAN' },
];

export function templateMeta(kind: FormulaTemplateKind): FormulaTemplateMeta {
  const meta = FORMULA_TEMPLATES.find((t) => t.kind === kind);
  if (!meta) throw new FormulaError(`未知的公式范本：${String(kind)}`);
  return meta;
}

const OPERATORS = new Set<TemplateOperator>(['>=', '>', '<=', '<', '=']);

function num(v: unknown, label: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new FormulaError(`范本参数「${label}」必须是数字`);
  }
  return v;
}

function positive(v: unknown, label: string): number {
  const n = num(v, label);
  if (n <= 0) throw new FormulaError(`范本参数「${label}」必须大于 0`);
  return n;
}

function op(v: unknown): TemplateOperator {
  const s = v === '==' ? '=' : v;
  if (typeof s !== 'string' || !OPERATORS.has(s as TemplateOperator)) {
    throw new FormulaError('比较符必须是 >= > <= < = 之一');
  }
  return s as TemplateOperator;
}

/** 数字写进公式：负数加括号，避免与前面的运算符连写 */
function lit(n: number): string {
  const s = String(Math.round(n * 1e6) / 1e6);
  return n < 0 ? `(${s})` : s;
}

function inputOf(params: Record<string, unknown>, type: 'NUMBER' | 'BOOLEAN'): ObjectiveInputDTO {
  const name = typeof params.inputName === 'string' ? params.inputName.trim() : '';
  if (
    !name ||
    !FORMULA_NAME_RE.test(name) ||
    RESERVED_NAMES.has(name.toUpperCase()) ||
    RESERVED_NAMES.has(name)
  ) {
    throw new FormulaError(
      `录入值名称「${name}」无效：须以中文、字母或下划线开头，且不能是函数名、TRUE/FALSE 或“${MAX_SCORE_VAR}”`,
    );
  }
  const input: ObjectiveInputDTO = { name, type };
  if (typeof params.label === 'string' && params.label.trim()) input.label = params.label.trim();
  if (typeof params.unit === 'string' && params.unit.trim()) input.unit = params.unit.trim();
  return input;
}

/**
 * 由范本与参数生成公式文本与录入值定义。
 * 参数：inputName（必填）、label?、unit?，以及各范本自己的参数：
 * - RULE_TIERS：tiers[{ operator, value, score }]，从上往下第一个满足的档位得分，都不满足得 0
 * - RATIO_SCORE：fullValue（得满分对应值）、zeroValue?（得 0 分对应值，默认 0，可大于 fullValue）
 * - DEDUCTION：unitScore（每件扣分）
 * - COUNT_SCORE：unitScore（每件得分）
 * - BOOL_SCORE / BOOL_PASS：无
 * - COMPARE_PASS：operator、targetValue
 */
export function templateToFormula(
  kind: FormulaTemplateKind,
  params: Record<string, unknown>,
  maxScore?: number,
): { formula: string; inputs: ObjectiveInputDTO[] } {
  const meta = templateMeta(kind);
  if (meta.itemKind === 'SCORE' && (typeof maxScore !== 'number' || !(maxScore > 0))) {
    throw new FormulaError('计分范本需要大于 0 的满分');
  }
  const input = inputOf(params, meta.inputType);
  const x = input.name;
  let formula: string;
  switch (kind) {
    case 'RULE_TIERS': {
      if (!Array.isArray(params.tiers) || params.tiers.length === 0) {
        throw new FormulaError('规则计分至少需要 1 个档位');
      }
      if (params.tiers.length > 20) throw new FormulaError('规则计分最多 20 个档位');
      const tiers = params.tiers.map((t, i) => {
        const r = (t ?? {}) as Record<string, unknown>;
        const score = num(r.score, `第 ${i + 1} 档得分`);
        if (score < 0 || score > (maxScore as number) + 1e-9) {
          throw new FormulaError(`第 ${i + 1} 档得分必须在 0 ~ ${maxScore} 之间`);
        }
        return { operator: op(r.operator), value: num(r.value, `第 ${i + 1} 档数值`), score };
      });
      formula = tiers.reduceRight(
        (acc, t) => `IF(${x} ${t.operator} ${lit(t.value)}, ${lit(t.score)}, ${acc})`,
        '0',
      );
      break;
    }
    case 'RATIO_SCORE': {
      const full = num(params.fullValue, '得满分对应值');
      const zero = params.zeroValue === undefined ? 0 : num(params.zeroValue, '得 0 分对应值');
      if (Math.abs(full - zero) < 1e-9) throw new FormulaError('得满分对应值不能等于得 0 分对应值');
      formula = `MIN(MAX((${x} - ${lit(zero)}) / (${lit(full)} - ${lit(zero)}), 0), 1) * ${MAX_SCORE_VAR}`;
      break;
    }
    case 'DEDUCTION':
      formula = `MAX(${MAX_SCORE_VAR} - ${x} * ${lit(positive(params.unitScore, '每件扣分'))}, 0)`;
      break;
    case 'COUNT_SCORE':
      formula = `MIN(${x} * ${lit(positive(params.unitScore, '每件得分'))}, ${MAX_SCORE_VAR})`;
      break;
    case 'BOOL_SCORE':
      formula = `IF(${x}, ${MAX_SCORE_VAR}, 0)`;
      break;
    case 'COMPARE_PASS':
      formula = `${x} ${op(params.operator)} ${lit(num(params.targetValue, '目标值'))}`;
      break;
    case 'BOOL_PASS':
      formula = x;
      break;
  }
  return { formula, inputs: [input] };
}
