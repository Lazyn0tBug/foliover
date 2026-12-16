import crypto from 'node:crypto';
import {
  assertNoFormulaErrors,
  assertReviewRubricEditable,
  isReviewRubricConfirmed,
  listFormulaErrors,
  parseReviewRubricSchema,
} from '../../domain/src/activities/review/rubric-model.ts';
import type { Review, RubricRecord } from '../../domain/src/activities/review/types.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import type { HybridRubricSchemaDTO } from '../../rubric-core/src/index.ts';
import { recomputeExecutionObjective } from './objective.ts';
import type { ReqBody, UseCaseContext } from './context.ts';

/**
 * v7.3：评审里的评分模型。评分模型本身只有内容、版本号与是否完成；
 * 修改、导入、确认与锁定都是评审的行为：
 * - 只有业务管理员能改，且评审须仍在筹备中（开评后 409 REVIEW_RUBRIC_LOCKED）；
 * - 第一次修改把所选的完成版本复制为同一编码的下一个版本（编辑中，归本评审所有），
 *   之后在这个版本上原地修改（revision 乐观锁）；
 * - 每次修改、导入或改选都清除确认，并同步筹备中的执行节点（快照与客观数据重算）；
 * - 确认须对应当前修订号且公式没有错误；开评时版本标为完成。
 */

function assertBizAdmin(ctx: UseCaseContext): void {
  if (ctx.actor.platformRole !== 'BIZ_ADMIN') {
    throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员可修改评审的评分模型');
  }
}

async function loadReviewForUpdate(tx: RepositoryBundle, reviewId: string): Promise<Review> {
  const review = await tx.reviews.findReviewByIdForUpdate(reviewId);
  if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
  return review;
}

async function loadReviewRubric(tx: RepositoryBundle, review: Review): Promise<RubricRecord> {
  const rubric = review.rubricId ? await tx.rubrics.findRubricById(review.rubricId) : undefined;
  if (!rubric) {
    throw new DomainError('VALIDATION_ERROR', '评审还没有选用评分模型，请先选用或导入');
  }
  return rubric;
}

function assertRevision(rubric: RubricRecord, revision: number): void {
  if (rubric.revision !== revision) {
    throw new DomainError(
      'VERSION_CONFLICT',
      `评分模型已被修改（当前修订号 ${rubric.revision}），请刷新后再操作`,
    );
  }
}

/**
 * 把评审的评分模型同步到各评审项：评审项规则改用新版本，筹备中的执行节点换快照并重算客观数据。
 * 返回同步的执行节点数与被清除的客观数据。
 */
export async function syncReviewRubricToItems(
  tx: RepositoryBundle,
  review: Review,
  rubric: RubricRecord | undefined,
): Promise<{
  syncedExecutionCount: number;
  clearedObjectiveItemIds: Array<{ executionId: string; itemIds: string[] }>;
}> {
  const cleared: Array<{ executionId: string; itemIds: string[] }> = [];
  let synced = 0;
  for (const item of await tx.activities.listActivitiesByReview(review.id)) {
    await tx.executions.upsertReviewSpec({
      activityId: item.id,
      rubricId: rubric?.id ?? null,
      retryPolicy: review.retryPolicy,
    });
    for (const exec of await tx.executions.listExecutionsByActivity(item.id)) {
      if (exec.isRevoked || exec.lifecycleStatus !== 'PREPARING') continue;
      await tx.executions.updatePreparingExecution(exec.id, {
        rubricId: rubric?.id ?? null,
        rubricSnapshot: rubric?.schemaJson,
        sopSnapshot: rubric?.sopMarkdown,
      });
      synced += 1;
      if (rubric) {
        const itemIds = await recomputeExecutionObjective(tx, exec.id, rubric.schemaJson);
        if (itemIds.length > 0) cleared.push({ executionId: exec.id, itemIds });
      }
    }
  }
  return { syncedExecutionCount: synced, clearedObjectiveItemIds: cleared };
}

/**
 * 评审换掉自己的编辑中版本后（改选或重新导入），这个版本若已没有任何引用就删除，
 * 避免留下没人能再用到的编辑中版本。返回是否删除。
 */
export async function discardOwnedDraft(
  tx: RepositoryBundle,
  rubricId: string | null,
): Promise<boolean> {
  if (!rubricId) return false;
  const rubric = await tx.rubrics.findRubricById(rubricId);
  if (!rubric || rubric.completedAt) return false;
  if ((await tx.rubrics.countRubricUsage(rubricId)) > 0) return false;
  await tx.rubrics.deleteRubric(rubricId);
  return true;
}

function buildView(review: Review, rubric: RubricRecord | undefined) {
  const confirmed = isReviewRubricConfirmed(review, rubric);
  return {
    reviewId: review.id,
    rubric: rubric ?? null,
    owned: review.rubricOwned,
    locked: review.status !== 'PLANNING',
    confirmation: {
      confirmedBy: review.rubricConfirmedBy,
      confirmedAt: review.rubricConfirmedAt,
      confirmedRevision: review.rubricConfirmedRevision,
      current: confirmed,
    },
    formulaErrors: rubric ? listFormulaErrors(rubric.schemaJson) : [],
  };
}

export async function getReviewRubric(ctx: UseCaseContext, input: { reviewId: string }) {
  const review = await ctx.repos.reviews.findReviewById(String(input.reviewId));
  if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
  const rubric = review.rubricId
    ? await ctx.repos.rubrics.findRubricById(review.rubricId)
    : undefined;
  return buildView(review, rubric);
}

/** 修改评审的评分模型（第一次修改时复制为新版本）。公式可以有错误，确认前须改正。 */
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
    const current = await loadReviewRubric(tx, review);
    assertRevision(current, body.revision);

    const name =
      typeof body.name === 'string' && body.name.trim() ? body.name.trim() : current.name;
    const sop = typeof body.sopMarkdown === 'string' ? body.sopMarkdown : current.sopMarkdown;
    let rubricId = current.id;
    let copiedFrom: { id: string; version: number } | null = null;

    if (review.rubricOwned && !current.completedAt) {
      await tx.rubrics.updateRubricContent(current.id, body.revision, {
        name,
        schemaJson: parsed.schema,
        sopMarkdown: sop,
      });
    } else {
      rubricId = crypto.randomUUID();
      copiedFrom = { id: current.id, version: current.version };
      await tx.rubrics.createRubricVersion({
        id: rubricId,
        code: current.code,
        name,
        sourceType: 'CLONE',
        sourceMetaJson: {
          copiedFromId: current.id,
          copiedFromVersion: current.version,
          reviewId,
        },
        schemaJson: parsed.schema,
        sopMarkdown: sop,
        createdBy: actor.id,
      });
    }

    await tx.reviews.updateReview(reviewId, {
      rubricId,
      rubricOwned: true,
      rubricConfirmation: null,
    });
    const updatedReview = (await tx.reviews.findReviewById(reviewId))!;
    const rubric = (await tx.rubrics.findRubricById(rubricId))!;
    const sync = await syncReviewRubricToItems(tx, updatedReview, rubric);

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'REVIEW_RUBRIC_UPDATED',
      targetType: 'REVIEW',
      targetId: reviewId,
      diffSnapshot: {
        rubricId,
        code: rubric.code,
        version: rubric.version,
        revision: rubric.revision,
        copiedFrom,
        formulaErrorCount: parsed.formulaErrors.length,
        syncedExecutionCount: sync.syncedExecutionCount,
        ...(sync.clearedObjectiveItemIds.length > 0
          ? { clearedObjectiveItemIds: sync.clearedObjectiveItemIds }
          : {}),
      },
      clientIp,
    });
    return { rubric, sync };
  });

  return {
    rubricId: result.rubric.id,
    version: result.rubric.version,
    revision: result.rubric.revision,
    warnings: parsed.warnings,
    formulaErrors: parsed.formulaErrors,
    syncedExecutionCount: result.sync.syncedExecutionCount,
    clearedObjectiveItemIds: result.sync.clearedObjectiveItemIds,
  };
}

/**
 * 从 Excel 导入：由接口层完成解析与 AI 编译后调用。新建一个新编码的第 1 版（编辑中，归本评审），
 * 评审改用它并清除确认；原来自有的编辑中版本若已无引用则删除。
 */
export async function importReviewRubric(
  ctx: UseCaseContext,
  input: {
    reviewId: string;
    rubricId: string;
    name: string;
    schemaJson: HybridRubricSchemaDTO;
    sopMarkdown: string;
    sourceMetaJson: Record<string, unknown>;
  },
) {
  assertBizAdmin(ctx);
  const { repos, actor, traceId, clientIp } = ctx;
  const reviewId = String(input.reviewId);
  const parsed = parseReviewRubricSchema(input.schemaJson);
  const code = `RUBRIC_XL_${Date.now().toString(36).toUpperCase()}${crypto
    .randomUUID()
    .slice(0, 4)
    .toUpperCase()}`;

  await repos.runInTx(async (tx) => {
    const review = await loadReviewForUpdate(tx, reviewId);
    assertReviewRubricEditable(review);
    const previousOwnedId = review.rubricOwned ? review.rubricId : null;

    await tx.rubrics.createRubricVersion({
      id: input.rubricId,
      code,
      name: input.name,
      sourceType: 'EXCEL_AI_COMPILED',
      sourceMetaJson: { ...input.sourceMetaJson, reviewId },
      schemaJson: parsed.schema,
      sopMarkdown: input.sopMarkdown,
      createdBy: actor.id,
    });
    await tx.reviews.updateReview(reviewId, {
      rubricId: input.rubricId,
      rubricOwned: true,
      rubricConfirmation: null,
    });
    const updatedReview = (await tx.reviews.findReviewById(reviewId))!;
    const rubric = (await tx.rubrics.findRubricById(input.rubricId))!;
    const sync = await syncReviewRubricToItems(tx, updatedReview, rubric);
    const discarded = await discardOwnedDraft(tx, previousOwnedId);

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'REVIEW_RUBRIC_IMPORTED',
      targetType: 'REVIEW',
      targetId: reviewId,
      diffSnapshot: {
        rubricId: input.rubricId,
        code,
        fileName: input.sourceMetaJson.fileName ?? null,
        formulaErrorCount: parsed.formulaErrors.length,
        syncedExecutionCount: sync.syncedExecutionCount,
        ...(discarded ? { discardedRubricId: previousOwnedId } : {}),
      },
      clientIp,
    });
  });

  const rubric = (await repos.rubrics.findRubricById(input.rubricId))!;
  return { rubric, warnings: parsed.warnings, formulaErrors: parsed.formulaErrors };
}

/**
 * AI 调整前的检查：返回评审当前的评分模型。AI 只给出建议，不写入；页面确认采纳后经 PUT 保存。
 */
export async function loadWritableReviewRubric(
  ctx: UseCaseContext,
  input: { reviewId: string },
): Promise<{ review: Review; rubric: RubricRecord }> {
  assertBizAdmin(ctx);
  const review = await ctx.repos.reviews.findReviewById(String(input.reviewId));
  if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
  assertReviewRubricEditable(review);
  const rubric = await loadReviewRubric(ctx.repos, review);
  return { review, rubric };
}

/** 导入前的检查（导入要调用 AI，先确认评审还能改）。 */
export async function assertReviewRubricImportable(
  ctx: UseCaseContext,
  input: { reviewId: string },
): Promise<void> {
  assertBizAdmin(ctx);
  const review = await ctx.repos.reviews.findReviewById(String(input.reviewId));
  if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
  assertReviewRubricEditable(review);
}

/** 公式检查结果（AI 建议随结果返回，供页面就地标出）。 */
export function reviewRubricFormulaErrors(schema: unknown) {
  return listFormulaErrors(schema);
}

/** 确认评审的评分模型：须对应当前修订号，且所有公式没有错误。 */
export async function confirmReviewRubric(
  ctx: UseCaseContext,
  input: { reviewId: string; body: ReqBody<'confirmReviewRubric'> },
) {
  assertBizAdmin(ctx);
  const { repos, actor, traceId, clientIp } = ctx;
  const reviewId = String(input.reviewId);

  await repos.runInTx(async (tx) => {
    const review = await loadReviewForUpdate(tx, reviewId);
    assertReviewRubricEditable(review);
    const rubric = await loadReviewRubric(tx, review);
    assertRevision(rubric, input.body.revision);
    assertNoFormulaErrors(listFormulaErrors(rubric.schemaJson));
    await tx.reviews.updateReview(reviewId, {
      rubricConfirmation: { confirmedBy: actor.id, revision: rubric.revision },
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'REVIEW_RUBRIC_CONFIRMED',
      targetType: 'REVIEW',
      targetId: reviewId,
      diffSnapshot: {
        rubricId: rubric.id,
        code: rubric.code,
        version: rubric.version,
        revision: rubric.revision,
      },
      clientIp,
    });
  });

  return getReviewRubric(ctx, { reviewId });
}

/**
 * 开评时调用：评审所选版本标为完成（之后可被其他评审选用）。已完成的不变。
 */
export async function completeReviewRubric(
  tx: RepositoryBundle,
  review: Review,
  ctx: Pick<UseCaseContext, 'actor' | 'traceId' | 'clientIp'>,
): Promise<void> {
  if (!review.rubricId) return;
  if (!(await tx.rubrics.markRubricCompleted(review.rubricId))) return;
  const rubric = await tx.rubrics.findRubricById(review.rubricId);
  await tx.audit.recordAuditLog({
    traceId: ctx.traceId,
    actorId: ctx.actor.id,
    actorRole: ctx.actor.platformRole,
    action: 'RUBRIC_COMPLETED',
    targetType: 'RUBRIC',
    targetId: review.rubricId,
    diffSnapshot: { reviewId: review.id, code: rubric?.code, version: rubric?.version },
    clientIp: ctx.clientIp,
  });
}
