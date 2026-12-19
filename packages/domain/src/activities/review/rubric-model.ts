import {
  HybridRubricSchema,
  checkObjectiveSamples,
  type FormulaIssueDTO,
  type HybridRubricSchemaDTO,
  type RetryPolicyDTO,
} from '../../../../rubric-core/src/index.ts';
import { DomainError } from '../../common/errors.ts';
import type { Review, RubricBaseline, RubricModel } from './types.ts';

/**
 * 评分模型与基线的规则：
 * - 评分模型有一份初始基线，可一直修改与确认；绑定在评审上时只读，由评审确认时同步；
 * - 每个评审一份评审基线：开评前是临时基线，可修改、确认；开评时冻结，之后不再改动；
 * - 选用只能选初始基线或已冻结的评审基线，选中的内容复制为本评审的临时基线；
 * - 修改以修订号为准（不对即 409 VERSION_CONFLICT），确认记下修订号，修改后确认自然失效；
 * - 确认时除检查公式，还用自动样例逐项求值。
 */

/** 评审还没有评分模型时评审项的再评规则（这时也不能开评，只是占位）。 */
export const NO_RUBRIC_RETRY_POLICY: RetryPolicyDTO = {
  allowRetry: false,
  maxAttempts: null,
  attemptScoreCaps: [],
};

/** 评审项的再评规则就是所用基线里的再评规则。 */
export function retryPolicyOfRubric(
  baseline: Pick<RubricBaseline, 'schemaJson'> | undefined | null,
): RetryPolicyDTO {
  return baseline?.schemaJson.defaultRetryPolicy ?? NO_RUBRIC_RETRY_POLICY;
}

/**
 * 选用基线：只能选初始基线或已冻结的评审基线；临时基线（评审尚未开评）不能选用。
 */
export function assertBaselineSelectable(baseline: RubricBaseline): void {
  if (baseline.kind === 'REVIEW' && !baseline.frozenAt) {
    throw new DomainError(
      'RUBRIC_NOT_COMPLETED',
      `评分模型「${baseline.name}」的这份基线属于尚未开评的评审（临时基线），不能选用`,
    );
  }
}

/** 基线的确认是否对当前内容有效。 */
export function isBaselineConfirmed(baseline: RubricBaseline | undefined | null): boolean {
  return !!baseline && baseline.confirmedRevision === baseline.revision;
}

/** 修改初始基线：评分模型绑定在评审上时只读（内容由评审确认时同步过来）。 */
export function assertRubricNotBound(model: RubricModel): void {
  if (model.boundReviewId) {
    throw new DomainError(
      'RUBRIC_BOUND_TO_REVIEW',
      `评分模型「${model.name}」绑定在评审上，请在评审中修改与确认（评审开评后解除绑定）`,
    );
  }
}

/** 修改或改选评审的评分模型：评审须仍在筹备中。 */
export function assertReviewRubricEditable(review: Review): void {
  if (review.status !== 'PLANNING') {
    throw new DomainError('REVIEW_RUBRIC_LOCKED', '评审已开评，评分模型不能再修改或改选');
  }
}

/** 各客观项公式的检查结果（保存时允许有错）。 */
export function listFormulaErrors(schema: unknown): FormulaIssueDTO[] {
  return HybridRubricSchema.safeParse(schema, { allowFormulaErrors: true }).formulaErrors;
}

/**
 * 解析评审要保存的内容：结构须合法，公式允许有错误（错误随结果返回）。
 */
export function parseReviewRubricSchema(raw: unknown): {
  schema: HybridRubricSchemaDTO;
  warnings: string[];
  formulaErrors: FormulaIssueDTO[];
} {
  const check = HybridRubricSchema.safeParse(raw, { allowFormulaErrors: true });
  if (!check.valid || !check.data) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `评分模型校验失败：${check.errors.join('；')}`,
      400,
      check.errors,
    );
  }
  return { schema: check.data, warnings: check.warnings, formulaErrors: check.formulaErrors };
}

/** 确认前：任一公式有错误时拒绝。 */
export function assertNoFormulaErrors(
  formulaErrors: FormulaIssueDTO[],
  code: 'RUBRIC_FORMULA_INVALID' | 'RUBRIC_NOT_CONFIRMED' = 'RUBRIC_FORMULA_INVALID',
): void {
  if (formulaErrors.length === 0) return;
  throw new DomainError(
    code,
    `有 ${formulaErrors.length} 个公式有错误：${formulaErrors
      .map((e) => `「${e.title}」${e.message}`)
      .join('；')}`,
    undefined,
    formulaErrors,
  );
}

/**
 * 确认前的完整检查：先检查公式，再用自动样例逐项求值，任一出错即拒绝。
 */
export function assertRubricConfirmable(schema: HybridRubricSchemaDTO): void {
  const { formulaErrors } = parseReviewRubricSchema(schema);
  assertNoFormulaErrors(formulaErrors);
  const sampleErrors = checkObjectiveSamples(schema);
  if (sampleErrors.length === 0) return;
  throw new DomainError(
    'RUBRIC_FORMULA_INVALID',
    `有 ${sampleErrors.length} 个公式用样例求值出错：${sampleErrors
      .map((e) => `「${e.title}」${e.message}`)
      .join('；')}`,
    undefined,
    sampleErrors,
  );
}

/**
 * 评审项开评前：评审基线须已确认当前修订号的内容，且公式没有错误。
 * 没有挂在评审下的评审项（旧数据）不校验确认。
 */
export function assertReviewRubricReady(
  review: Review | undefined,
  baseline: RubricBaseline | undefined,
): void {
  if (!review) return;
  if (!baseline) {
    throw new DomainError('RUBRIC_NOT_CONFIRMED', '评审还没有选用评分模型，请先选用并确认');
  }
  if (baseline.frozenAt) return;
  if (!isBaselineConfirmed(baseline)) {
    throw new DomainError(
      'RUBRIC_NOT_CONFIRMED',
      '评审的评分模型尚未确认（或确认后又有修改），请在评审页逐项检查后确认',
    );
  }
  assertNoFormulaErrors(listFormulaErrors(baseline.schemaJson), 'RUBRIC_NOT_CONFIRMED');
}
