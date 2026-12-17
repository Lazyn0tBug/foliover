/**
 * 评审评分模型的导入与 AI 调整：从已有评分模型导入、从 Excel 导入并由 AI 编译，
 * 以及与 AI 编译助手对话调整草稿（准备请求、运行并保存结果）。
 */
import crypto from 'node:crypto';
import { parseReviewRubricSchema } from '../../domain/src/activities/review/rubric-model.ts';
import type { Review, RubricRecord } from '../../domain/src/activities/review/types.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { HybridRubricSchemaDTO } from '../../rubric-core/src/index.ts';
import type { ReqBody, UseCaseContext } from './context.ts';
import { assertXlsxUpload, type UploadedFile } from './uploads.ts';
import {
  assertBizAdmin,
  assertCanWriteRubric,
  discardOwnedDraft,
  loadReviewForUpdate,
  loadReviewRubric,
  renewedRubricLock,
  reviewRubricFormulaErrors,
  syncReviewRubricToItems,
} from './review-rubric.ts';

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
