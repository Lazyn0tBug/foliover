import {
  HybridRubricSchema,
  type FormulaIssueDTO,
  type HybridRubricSchemaDTO,
} from '../../../../rubric-core/src/index.ts';
import { DomainError } from '../../common/errors.ts';
import type { Review, RubricRecord } from './types.ts';

/**
 * v7.3：评分模型只有内容、版本号与是否完成；修改、锁定与确认都在评审上。
 * - 只能选用完成的版本（编辑中的版本只有产生它的评审在用）；
 * - 评审开评后不能再修改或改选；
 * - 开评前须确认当前内容（确认时的修订号等于版本当前修订号），且公式没有错误。
 */

/** 选用评分模型：只能选完成的版本。 */
export function assertRubricSelectable(rubric: RubricRecord): void {
  if (!rubric.completedAt) {
    throw new DomainError(
      'RUBRIC_NOT_COMPLETED',
      `评分模型「${rubric.name}」v${rubric.version} 正由其他评审编辑，尚未完成，不能选用`,
    );
  }
}

/** 修改或改选评审的评分模型：评审须仍在筹备中。 */
export function assertReviewRubricEditable(review: Review): void {
  if (review.status !== 'PLANNING') {
    throw new DomainError('REVIEW_RUBRIC_LOCKED', '评审已开评，评分模型不能再修改或改选');
  }
}

/** 评审的确认是否对应所选版本的当前内容。 */
export function isReviewRubricConfirmed(review: Review, rubric: RubricRecord | undefined): boolean {
  return (
    !!rubric &&
    review.rubricId === rubric.id &&
    review.rubricConfirmedRevision !== null &&
    review.rubricConfirmedRevision === rubric.revision
  );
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
 * 评审项开评前：评审须已确认所选评分模型的当前内容，且公式没有错误。
 * 没有挂在评审下的评审项（旧数据）不校验确认。
 */
export function assertReviewRubricReady(
  review: Review | undefined,
  rubric: RubricRecord | undefined,
): void {
  if (!review) return;
  if (!rubric) {
    throw new DomainError('RUBRIC_NOT_CONFIRMED', '评审还没有选用评分模型，请先选用并确认');
  }
  if (!isReviewRubricConfirmed(review, rubric)) {
    throw new DomainError(
      'RUBRIC_NOT_CONFIRMED',
      review.rubricConfirmedRevision === null
        ? '评审的评分模型尚未确认，请在评审页逐项检查后确认'
        : '评审的评分模型在确认后又有修改，请重新确认',
    );
  }
  assertNoFormulaErrors(listFormulaErrors(rubric.schemaJson), 'RUBRIC_NOT_CONFIRMED');
}
