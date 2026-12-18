import {
  assertReviewRubricEditable,
  assertRubricConfirmable,
  parseReviewRubricSchema,
} from '../../domain/src/activities/review/rubric-model.ts';
import type { Review, RubricBaseline } from '../../domain/src/activities/review/types.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import type { ReqBody, UseCaseContext } from './context.ts';
import { assertCan } from '../../domain/src/common/permissions.ts';
import { baselineView, syncReviewRubricToItems } from './rubric-baselines.ts';

/**
 * 评审里的评分模型：每个评审一份评审基线。
 * - 只有业务管理员能改，且评审须仍在筹备中（开评后 409 REVIEW_RUBRIC_LOCKED）；
 * - 开评前是临时基线：保存与确认都带修订号，不等即 409 VERSION_CONFLICT（不设修改锁）；
 * - 每次保存修订号加一，确认随之失效，并同步筹备中的执行节点（快照与客观数据重算）；
 * - 确认须公式没有错误、自动样例逐项求值不出错；有评分模型绑定本评审时，
 *   同一事务把确认的内容同步到它的初始基线并记为已确认；
 * - 开评时冻结评审基线，解除绑定；冻结后不再改动。
 */

export function assertBizAdmin(ctx: UseCaseContext): void {
  assertCan(ctx.actor, 'RUBRIC_MANAGE', '仅业务管理员可修改评审的评分模型');
}

export async function loadReviewForUpdate(tx: RepositoryBundle, reviewId: string): Promise<Review> {
  const review = await tx.reviews.findReviewByIdForUpdate(reviewId);
  if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
  return review;
}

/** 评审的评审基线；还没有时报错（须先选用或导入）。 */
export async function loadReviewBaseline(
  tx: Pick<RepositoryBundle, 'rubrics'>,
  review: Pick<Review, 'id'>,
): Promise<RubricBaseline> {
  const baseline = await tx.rubrics.findReviewBaseline(review.id);
  if (!baseline) {
    throw new DomainError('VALIDATION_ERROR', '评审还没有选用评分模型，请先选用或导入');
  }
  return baseline;
}

export async function getReviewRubric(ctx: UseCaseContext, input: { reviewId: string }) {
  const reviewId = String(input.reviewId);
  const review = await ctx.repos.reviews.findReviewById(reviewId);
  if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
  const [baseline, bound] = await Promise.all([
    ctx.repos.rubrics.findReviewBaseline(reviewId),
    ctx.repos.rubrics.findModelBoundToReview(reviewId),
  ]);
  return {
    reviewId,
    /** 评审已开评：基线已冻结，不能再改 */
    locked: review.status !== 'PLANNING',
    baseline: baseline ? baselineView(baseline) : null,
    /** 本评审导入、尚绑定在本评审上的评分模型 */
    boundRubricId: bound?.id ?? null,
  };
}

export type ReviewRubricView = Awaited<ReturnType<typeof getReviewRubric>>;

/** 修改评审的临时基线。公式可以有错误，确认前须改正。 */
export async function updateReviewRubric(
  ctx: UseCaseContext,
  input: { reviewId: string; body: ReqBody<'updateReviewRubric'> },
) {
  assertBizAdmin(ctx);
  const { repos, actor, traceId, clientIp } = ctx;
  const reviewId = String(input.reviewId);
  const body = input.body;
  const parsed = parseReviewRubricSchema(body.schemaJson);

  const result = await repos.runInTx(async (tx) => {
    const review = await loadReviewForUpdate(tx, reviewId);
    assertReviewRubricEditable(review);
    const current = await loadReviewBaseline(tx, review);
    const revision = await tx.rubrics.updateBaselineContent(current.id, body.revision, {
      schemaJson: parsed.schema,
      sopMarkdown: typeof body.sopMarkdown === 'string' ? body.sopMarkdown : current.sopMarkdown,
      sourceType: current.sourceType,
      sourceMetaJson: current.sourceMetaJson,
    });
    const baseline = (await tx.rubrics.findBaselineById(current.id))!;
    const sync = await syncReviewRubricToItems(tx, review, baseline);

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'RUBRIC_BASELINE_UPDATED',
      targetType: 'REVIEW',
      targetId: reviewId,
      diffSnapshot: {
        baselineId: baseline.id,
        rubricId: baseline.rubricId,
        code: baseline.code,
        revision,
        formulaErrorCount: parsed.formulaErrors.length,
        syncedExecutionCount: sync.syncedExecutionCount,
        ...(sync.clearedObjectiveItemIds.length > 0
          ? { clearedObjectiveItemIds: sync.clearedObjectiveItemIds }
          : {}),
      },
      clientIp,
    });
    return { baseline, sync };
  });

  return {
    baselineId: result.baseline.id,
    revision: result.baseline.revision,
    warnings: parsed.warnings,
    formulaErrors: parsed.formulaErrors,
    syncedExecutionCount: result.sync.syncedExecutionCount,
    clearedObjectiveItemIds: result.sync.clearedObjectiveItemIds,
  };
}

/**
 * 确认评审的临时基线：修订号须为当前修订号，公式没有错误，且自动样例逐项求值不出错。
 * 有评分模型绑定本评审时，同一事务把内容同步到它的初始基线并记为已确认。
 */
export async function confirmReviewRubric(
  ctx: UseCaseContext,
  input: { reviewId: string; body: ReqBody<'confirmRubricBaseline'> },
) {
  assertBizAdmin(ctx);
  const { repos, actor, traceId, clientIp } = ctx;
  const reviewId = String(input.reviewId);

  await repos.runInTx(async (tx) => {
    const review = await loadReviewForUpdate(tx, reviewId);
    assertReviewRubricEditable(review);
    const baseline = await loadReviewBaseline(tx, review);
    if (baseline.revision !== input.body.revision) {
      throw new DomainError(
        'VERSION_CONFLICT',
        '评分模型在你打开之后已被他人保存，请重新载入后再确认',
        409,
      );
    }
    assertRubricConfirmable(baseline.schemaJson);
    await tx.rubrics.confirmBaseline(baseline.id, baseline.revision, actor.id);

    let syncedInitialBaselineId: string | null = null;
    const bound = await tx.rubrics.findModelBoundToReview(reviewId);
    if (bound) {
      const initial = await tx.rubrics.findInitialBaseline(bound.id);
      if (initial) {
        const revision = await tx.rubrics.updateBaselineContent(initial.id, initial.revision, {
          schemaJson: baseline.schemaJson,
          sopMarkdown: baseline.sopMarkdown,
          sourceType: initial.sourceType,
          sourceMetaJson: initial.sourceMetaJson,
        });
        await tx.rubrics.confirmBaseline(initial.id, revision, actor.id);
        syncedInitialBaselineId = initial.id;
      }
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'RUBRIC_BASELINE_CONFIRMED',
      targetType: 'REVIEW',
      targetId: reviewId,
      diffSnapshot: {
        baselineId: baseline.id,
        rubricId: baseline.rubricId,
        code: baseline.code,
        revision: baseline.revision,
        ...(syncedInitialBaselineId ? { syncedInitialBaselineId } : {}),
      },
      clientIp,
    });
  });

  return getReviewRubric(ctx, { reviewId });
}

/**
 * 开评时调用：冻结评审基线（之后可被其他评审选用），解除绑定在本评审上的评分模型。
 * 已冻结的不变。
 */
export async function freezeReviewRubric(
  tx: RepositoryBundle,
  review: Review,
  ctx: Pick<UseCaseContext, 'actor' | 'traceId' | 'clientIp'>,
): Promise<void> {
  const baseline = await tx.rubrics.findReviewBaseline(review.id);
  if (!baseline) return;
  if (!(await tx.rubrics.freezeBaseline(baseline.id))) return;
  const unbound = await tx.rubrics.unbindReview(review.id);
  await tx.audit.recordAuditLog({
    traceId: ctx.traceId,
    actorId: ctx.actor.id,
    actorRole: ctx.actor.platformRole,
    action: 'RUBRIC_BASELINE_FROZEN',
    targetType: 'REVIEW',
    targetId: review.id,
    diffSnapshot: {
      baselineId: baseline.id,
      rubricId: baseline.rubricId,
      code: baseline.code,
      revision: baseline.revision,
      ...(unbound.length > 0 ? { unboundRubricIds: unbound } : {}),
    },
    clientIp: ctx.clientIp,
  });
}
