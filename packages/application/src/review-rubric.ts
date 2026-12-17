import crypto from 'node:crypto';
import {
  activeRubricLockHolder,
  assertReviewRubricEditable,
  assertRubricConfirmable,
  assertRubricEditLockHeld,
  canTakeRubricEditLock,
  isReviewRubricConfirmed,
  listFormulaErrors,
  parseReviewRubricSchema,
  retryPolicyOfRubric,
  rubricEditLockExpiry,
} from '../../domain/src/activities/review/rubric-model.ts';
import type { Review, RubricRecord } from '../../domain/src/activities/review/types.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import type { HybridRubricSchemaDTO } from '../../rubric-core/src/index.ts';
import { recomputeExecutionObjective } from './objective.ts';
import type { ReqBody, UseCaseContext } from './context.ts';
import { assertXlsxUpload, type UploadedFile } from './uploads.ts';
import { assertCan } from '../../domain/src/common/permissions.ts';

/**
 * v7.3：评审里的评分模型。评分模型本身只有内容、版本号与是否完成；
 * 修改、导入、确认与锁定都是评审的行为：
 * - 只有业务管理员能改，且评审须仍在筹备中（开评后 409 REVIEW_RUBRIC_LOCKED）；
 * - 第一次修改把所选的完成版本复制为同一编码的下一个版本（编辑中，归本评审所有），
 *   之后在这个版本上原地修改；
 * - 每次修改、导入或改选都清除确认，并同步筹备中的执行节点（快照与客观数据重算）；
 * - 确认须公式没有错误；开评时版本标为完成。
 * v7.4：
 * - 修改用业务锁：业务管理员打开评审的评分模型（POST .../rubric/lock）即持有，
 *   离开页面释放，30 分钟内没有修改操作即过期；同一人多个页面算同一个持有人。
 *   修改、导入、对话调整、改选与确认都须持锁（409 RUBRIC_EDIT_LOCK_REQUIRED），
 *   修改类操作把到期时间延后；
 * - 评审项的再评规则就是所用版本里的再评规则，随评分模型同步；
 * - 确认时除检查公式，还用自动样例逐项求值（422 RUBRIC_FORMULA_INVALID）。
 */

function assertBizAdmin(ctx: UseCaseContext): void {
  assertCan(ctx.actor, 'RUBRIC_MANAGE', '仅业务管理员可修改评审的评分模型');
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

/** 修改类操作持锁后，锁的到期时间从现在起延后。 */
export function renewedRubricLock(actorId: string, now: Date) {
  return { userId: actorId, expiresAt: rubricEditLockExpiry(now) };
}

/**
 * 把评审的评分模型同步到各评审项：评审项规则（版本与再评规则）改用新版本，
 * 筹备中的执行节点换快照并重算客观数据。返回同步的执行节点数与被清除的客观数据。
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
  const retryPolicy = retryPolicyOfRubric(rubric);
  for (const item of await tx.activities.listActivitiesByReview(review.id)) {
    await tx.executions.upsertReviewSpec({
      activityId: item.id,
      rubricId: rubric?.id ?? null,
      retryPolicy,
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
 * 评审换掉自己的编辑中版本后（改选、重新导入或废弃评审），这个版本若已没有任何引用就删除，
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

async function buildEditLock(
  repos: Pick<RepositoryBundle, 'admin'>,
  review: Review,
  actorId: string,
  now: Date,
) {
  const holderId = activeRubricLockHolder(review, now);
  if (!holderId) return { heldByMe: false };
  const holder = await repos.admin.findUserById(holderId);
  return {
    heldByMe: holderId === actorId,
    holder: { userId: holderId, name: holder?.displayName ?? holder?.username ?? holderId },
    expiresAt: review.rubricLockExpiresAt,
  };
}

async function buildView(
  repos: Pick<RepositoryBundle, 'admin'>,
  review: Review,
  rubric: RubricRecord | undefined,
  actorId: string,
  now: Date,
) {
  const confirmed = isReviewRubricConfirmed(review, rubric);
  return {
    reviewId: review.id,
    rubric: rubric ?? null,
    owned: review.rubricOwned,
    locked: review.status !== 'PLANNING',
    confirmation: {
      confirmedBy: review.rubricConfirmedBy,
      confirmedAt: review.rubricConfirmedAt,
      current: confirmed,
    },
    editLock: await buildEditLock(repos, review, actorId, now),
    formulaErrors: rubric ? listFormulaErrors(rubric.schemaJson) : [],
  };
}

export async function getReviewRubric(ctx: UseCaseContext, input: { reviewId: string }) {
  const review = await ctx.repos.reviews.findReviewById(String(input.reviewId));
  if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
  const rubric = review.rubricId
    ? await ctx.repos.rubrics.findRubricById(review.rubricId)
    : undefined;
  return buildView(ctx.repos, review, rubric, ctx.actor.id, new Date());
}

/**
 * 打开评审的评分模型时取锁。无人持锁、锁已过期或本人持锁时取得（并延后到期）；
 * 他人持锁时不报错，返回只读视图与持有人。评审已开评时 409 REVIEW_RUBRIC_LOCKED。
 * 只在取得或换了持有人时写审计（本人续期或多个页面不写）。
 */
export async function takeRubricEditLock(ctx: UseCaseContext, input: { reviewId: string }) {
  assertBizAdmin(ctx);
  const { repos, actor, traceId, clientIp } = ctx;
  const reviewId = String(input.reviewId);
  const now = new Date();
  await repos.runInTx(async (tx) => {
    const review = await loadReviewForUpdate(tx, reviewId);
    assertReviewRubricEditable(review);
    if (!canTakeRubricEditLock(review, actor.id, now)) return;
    const previousHolder = activeRubricLockHolder(review, now);
    await tx.reviews.updateReview(reviewId, { rubricLock: renewedRubricLock(actor.id, now) });
    if (previousHolder !== actor.id) {
      await tx.audit.recordAuditLog({
        traceId,
        actorId: actor.id,
        actorRole: actor.platformRole,
        action: 'REVIEW_RUBRIC_LOCK_TAKEN',
        targetType: 'REVIEW',
        targetId: reviewId,
        diffSnapshot: { previousHolderId: review.rubricLockUserId },
        clientIp,
      });
    }
  });
  return getReviewRubric(ctx, { reviewId });
}

/** 离开页面时释放：只有持锁人本人能释放，其他情况什么也不做。 */
export async function releaseRubricEditLock(
  ctx: UseCaseContext,
  input: { reviewId: string },
): Promise<void> {
  const { repos, actor } = ctx;
  const reviewId = String(input.reviewId);
  await repos.runInTx(async (tx) => {
    const review = await tx.reviews.findReviewByIdForUpdate(reviewId);
    if (!review || review.rubricLockUserId !== actor.id) return;
    await tx.reviews.updateReview(reviewId, { rubricLock: null });
  });
}

/** 修改类操作的前置检查：业务管理员、筹备中、持锁。 */
function assertCanWriteRubric(ctx: UseCaseContext, review: Review, now: Date): void {
  assertReviewRubricEditable(review);
  assertRubricEditLockHeld(review, ctx.actor.id, now);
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

  const now = new Date();
  const result = await repos.runInTx(async (tx) => {
    const review = await loadReviewForUpdate(tx, reviewId);
    assertCanWriteRubric(ctx, review, now);
    const current = await loadReviewRubric(tx, review);

    const name =
      typeof body.name === 'string' && body.name.trim() ? body.name.trim() : current.name;
    const sop = typeof body.sopMarkdown === 'string' ? body.sopMarkdown : current.sopMarkdown;
    let rubricId = current.id;
    let copiedFrom: { id: string; version: number } | null = null;

    if (review.rubricOwned && !current.completedAt) {
      await tx.rubrics.updateRubricContent(current.id, {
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
      rubricLock: renewedRubricLock(actor.id, now),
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
    warnings: parsed.warnings,
    formulaErrors: parsed.formulaErrors,
    syncedExecutionCount: result.sync.syncedExecutionCount,
    clearedObjectiveItemIds: result.sync.clearedObjectiveItemIds,
  };
}

/**
 * 从 Excel 导入的写入部分：由 importReviewRubricFromExcel 完成解析与 AI 编译后调用。新建一个新编码的第 1 版（编辑中，归本评审），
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

  const now = new Date();
  await repos.runInTx(async (tx) => {
    const review = await loadReviewForUpdate(tx, reviewId);
    assertCanWriteRubric(ctx, review, now);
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
      rubricLock: renewedRubricLock(actor.id, now),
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
  assertCanWriteRubric(ctx, review, new Date());
  const rubric = await loadReviewRubric(ctx.repos, review);
  return { review, rubric };
}

/** 导入前的检查（导入要调用 AI，先确认评审还能改、本人持锁）。 */
export async function assertReviewRubricImportable(
  ctx: UseCaseContext,
  input: { reviewId: string },
): Promise<void> {
  assertBizAdmin(ctx);
  const review = await ctx.repos.reviews.findReviewById(String(input.reviewId));
  if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
  assertCanWriteRubric(ctx, review, new Date());
}

/**
 * 从上传的 Excel 评分表导入：检查评审可改 → 校验文件 → 由平台服务解析并（有模型时）调用 AI 编译 →
 * 按 importReviewRubric 建新版本并让评审改用它。
 * 接口层在读取上传内容之前可以先调用 assertReviewRubricImportable，免得白读文件；这里仍会再查一次。
 */
export async function importReviewRubricFromExcel(
  ctx: UseCaseContext,
  input: { reviewId: string; file: UploadedFile | null; name?: string },
) {
  // 先检查评审可改，避免白白调用 AI。
  await assertReviewRubricImportable(ctx, { reviewId: input.reviewId });
  const file = assertXlsxUpload(input.file, {
    missing: '请上传 .xlsx 评分表文件',
    wrongType: '仅支持 .xlsx 格式的 Excel 评分表文件',
  });

  const rubricId = crypto.randomUUID();
  const name = input.name?.trim() || file.name.replace(/\.xlsx$/i, '');
  const compiled = await ctx.services.compileRubricFromExcel({
    rubricId,
    traceId: ctx.traceId,
    actorId: ctx.actor.id,
    fileName: file.name,
    content: file.content,
    rubricName: name,
  });

  const imported = await importReviewRubric(ctx, {
    reviewId: input.reviewId,
    rubricId,
    name,
    schemaJson: compiled.schemaJson,
    sopMarkdown: compiled.sopMarkdown,
    sourceMetaJson: {
      fileName: file.name,
      sheetNames: compiled.source.sheetNames,
      hasMergedCells: compiled.source.hasMergedCells,
      totalNotesCount: compiled.source.totalNotesCount,
      degraded: compiled.degraded,
      traceRecordId: compiled.traceRecordId,
      aiInferences: compiled.aiInferences,
      warnings: compiled.warnings,
    },
  });
  return {
    rubric: imported.rubric,
    aiInferences: compiled.aiInferences,
    warnings: [...compiled.warnings, ...imported.warnings],
    degraded: compiled.degraded,
    traceRecordId: compiled.traceRecordId,
    formulaErrors: imported.formulaErrors,
  };
}

/** AI 调整一次对话的输入（已检查权限与锁、补齐当前草稿）。 */
export interface ReviewRubricCopilotRequest {
  rubricId: string;
  message: string;
  historyMessages: Array<{ role: 'user' | 'assistant'; content: string }>;
  currentSchemaJson: HybridRubricSchemaDTO;
  currentSopMarkdown: string;
  /** 调整前的草稿快照，页面撤销时用。 */
  preSnapshot: { schemaJson: HybridRubricSchemaDTO; sopMarkdown: string };
}

/** 历史对话最多带最近 12 条。 */
const COPILOT_HISTORY_LIMIT = 12;

/**
 * AI 调整的准备步骤：检查本人可改评分模型、校验指令，并以页面上的草稿（没有则用已保存的版本）为起点。
 * 与 runReviewRubricCopilot 分开，是因为接口层要在开始推送进度之前把这些错误按普通响应返回。
 */
export async function prepareReviewRubricCopilot(
  ctx: UseCaseContext,
  input: {
    reviewId: string;
    /** 先查权限与锁、再读请求体（与原路由的报错先后一致）。 */
    readBody: () => Promise<ReqBody<'rubricCopilotChat'>>;
  },
): Promise<ReviewRubricCopilotRequest> {
  const { rubric } = await loadWritableReviewRubric(ctx, { reviewId: input.reviewId });
  const body = await input.readBody();
  const message = String(body.message ?? '').trim();
  if (!message) {
    throw new DomainError('VALIDATION_ERROR', '对话指令不能为空');
  }
  const currentSchemaJson: HybridRubricSchemaDTO = body.currentSchemaJson ?? rubric.schemaJson;
  const currentSopMarkdown: string =
    typeof body.currentSopMarkdown === 'string' ? body.currentSopMarkdown : rubric.sopMarkdown;
  const historyMessages = Array.isArray(body.historyMessages)
    ? body.historyMessages.slice(-COPILOT_HISTORY_LIMIT)
    : [];
  return {
    rubricId: rubric.id,
    message,
    historyMessages,
    currentSchemaJson,
    currentSopMarkdown,
    preSnapshot: {
      schemaJson: structuredClone(currentSchemaJson),
      sopMarkdown: currentSopMarkdown,
    },
  };
}

/**
 * 执行一次 AI 调整：只返回建议，不写入（页面确认采纳后经 PUT 保存）。
 * AI 没给出新草稿时原样返回当前草稿；公式错误随结果返回，供页面就地标出。
 */
export async function runReviewRubricCopilot(
  ctx: UseCaseContext,
  request: ReviewRubricCopilotRequest,
  onStageProgress?: (stage: string, detail?: string) => void,
) {
  const res = await ctx.services.runRubricCopilot({
    rubricId: request.rubricId,
    traceId: ctx.traceId,
    actorId: ctx.actor.id,
    message: request.message,
    historyMessages: request.historyMessages,
    currentSchemaJson: request.currentSchemaJson,
    currentSopMarkdown: request.currentSopMarkdown,
    onStageProgress,
  });
  const schemaJson = res.output?.schemaJson ?? request.currentSchemaJson;
  return {
    status: res.status,
    traceRecordId: res.traceRecordId,
    assistantMessage: res.assistantMessage,
    schemaJson,
    sopMarkdown: res.output?.sopMarkdown ?? request.currentSopMarkdown,
    formulaErrors: reviewRubricFormulaErrors(schemaJson),
    preSnapshot: request.preSnapshot,
    appliedTools: res.appliedTools,
    errors: res.errors,
  };
}

/** 公式检查结果（AI 建议随结果返回，供页面就地标出）。 */
export function reviewRubricFormulaErrors(schema: unknown) {
  return listFormulaErrors(schema);
}

/**
 * 确认评审的评分模型：须持锁，公式没有错误，且自动样例逐项求值不出错。
 * 持锁期间别人改不了，所以不需要再比对修订号。
 */
export async function confirmReviewRubric(ctx: UseCaseContext, input: { reviewId: string }) {
  assertBizAdmin(ctx);
  const { repos, actor, traceId, clientIp } = ctx;
  const reviewId = String(input.reviewId);
  const now = new Date();

  await repos.runInTx(async (tx) => {
    const review = await loadReviewForUpdate(tx, reviewId);
    assertCanWriteRubric(ctx, review, now);
    const rubric = await loadReviewRubric(tx, review);
    assertRubricConfirmable(rubric.schemaJson);
    await tx.reviews.updateReview(reviewId, {
      rubricConfirmation: { confirmedBy: actor.id },
      rubricLock: renewedRubricLock(actor.id, now),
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
