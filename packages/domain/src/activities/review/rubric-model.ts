import {
  HybridRubricSchema,
  checkObjectiveSamples,
  type FormulaIssueDTO,
  type HybridRubricSchemaDTO,
  type RetryPolicyDTO,
} from '../../../../rubric-core/src/index.ts';
import { DomainError } from '../../common/errors.ts';
import type { Review, RubricRecord } from './types.ts';

/**
 * v7.3：评分模型只有内容、版本号与是否完成；修改、锁定与确认都在评审上。
 * - 只能选用完成的版本（编辑中的版本只有产生它的评审在用）；
 * - 评审开评后不能再修改或改选；
 * - 开评前须确认，且公式没有错误。
 * v7.4：
 * - 修改用业务锁：业务管理员打开评审的评分模型即持有，30 分钟内没有修改操作即过期；
 *   修改、导入、对话调整、改选与确认都须持锁，并把到期时间延后 30 分钟；
 * - 修改、导入或改选清除确认（不再比对修订号）；
 * - 确认时除检查公式，还用自动样例逐项求值。
 */

/** v7.4：修改锁的有效时长（分钟），从最近一次持锁操作算起。 */
export const RUBRIC_EDIT_LOCK_MINUTES = 30;

/** 评审还没有评分模型时评审项的再评规则（这时也不能开评，只是占位）。 */
export const NO_RUBRIC_RETRY_POLICY: RetryPolicyDTO = {
  allowRetry: false,
  maxAttempts: null,
  attemptScoreCaps: [],
};

/** v7.4：评审项的再评规则就是所用评分模型版本里的再评规则。 */
export function retryPolicyOfRubric(rubric: RubricRecord | undefined | null): RetryPolicyDTO {
  return rubric?.schemaJson.defaultRetryPolicy ?? NO_RUBRIC_RETRY_POLICY;
}

/** 持锁操作后的新到期时间。 */
export function rubricEditLockExpiry(now: Date): string {
  return new Date(now.getTime() + RUBRIC_EDIT_LOCK_MINUTES * 60_000).toISOString();
}

function lockExpired(review: Review, now: Date): boolean {
  if (!review.rubricLockExpiresAt) return true;
  const t = Date.parse(review.rubricLockExpiresAt);
  return !Number.isFinite(t) || t <= now.getTime();
}

/** 修改锁当前的持有人（过期视为无人持有）。 */
export function activeRubricLockHolder(review: Review, now: Date): string | null {
  if (!review.rubricLockUserId || lockExpired(review, now)) return null;
  return review.rubricLockUserId;
}

/** 修改锁空闲或已由本人持有时可以取得。 */
export function canTakeRubricEditLock(review: Review, userId: string, now: Date): boolean {
  const holder = activeRubricLockHolder(review, now);
  return holder === null || holder === userId;
}

/** 需要锁的操作：本人须持有未过期的锁，否则 409 RUBRIC_EDIT_LOCK_REQUIRED。 */
export function assertRubricEditLockHeld(review: Review, userId: string, now: Date): void {
  const holder = activeRubricLockHolder(review, now);
  if (holder === userId) return;
  throw new DomainError(
    'RUBRIC_EDIT_LOCK_REQUIRED',
    holder
      ? '其他业务管理员正在修改这个评审的评分模型，请稍后重新载入'
      : '评分模型的修改锁已过期或未取得，请重新载入后再修改',
  );
}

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

/** 评审是否已确认所选版本（修改、导入或改选都会清除确认）。 */
export function isReviewRubricConfirmed(review: Review, rubric: RubricRecord | undefined): boolean {
  return !!rubric && review.rubricId === rubric.id && review.rubricConfirmedAt !== null;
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
 * v7.4：确认前的完整检查：先检查公式，再用自动样例逐项求值，任一出错即拒绝。
 */
export function assertRubricConfirmable(schema: HybridRubricSchemaDTO): void {
  const formulaErrors = listFormulaErrors(schema);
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
      '评审的评分模型尚未确认（或确认后又有修改），请在评审页逐项检查后确认',
    );
  }
  assertNoFormulaErrors(listFormulaErrors(rubric.schemaJson), 'RUBRIC_NOT_CONFIRMED');
}
