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
import { startLongJob, type LongJobReporter, type LongJobView } from './long-jobs.ts';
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

/** 校验后的 Excel 导入输入。 */
interface ExcelImportInput {
  reviewId: string;
  file: UploadedFile;
  name: string;
}

/** 检查评审可改、校验上传文件；这些错误按普通响应返回，不进入长任务。 */
async function prepareExcelImport(
  ctx: UseCaseContext,
  input: { reviewId: string; file: UploadedFile | null; name?: string },
): Promise<ExcelImportInput> {
  // 先检查评审可改，避免白白调用 AI。
  await assertReviewRubricImportable(ctx, { reviewId: input.reviewId });
  const file = assertXlsxUpload(input.file, {
    missing: '请上传 .xlsx 评分表文件',
    wrongType: '仅支持 .xlsx 格式的 Excel 评分表文件',
  });
  const name = input.name?.trim() || file.name.replace(/\.xlsx$/i, '');
  return { reviewId: input.reviewId, file, name };
}

/** 解析与 AI 编译，再按 importReviewRubric 写入新版本。report 用于长任务报告阶段。 */
async function compileAndImportExcel(
  ctx: UseCaseContext,
  input: ExcelImportInput,
  report?: LongJobReporter,
) {
  const { file, name } = input;
  const rubricId = crypto.randomUUID();
  report?.('COMPILING', '正在读取 Excel 并编译评分模型');
  const compiled = await ctx.services.compileRubricFromExcel({
    rubricId,
    traceId: ctx.traceId,
    actorId: ctx.actor.id,
    fileName: file.name,
    content: file.content,
    rubricName: name,
  });

  report?.('SAVING', '正在保存新的评分模型版本');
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

/**
 * 从上传的 Excel 评分表导入（同步完成）：检查评审可改 → 校验文件 → 由平台服务解析并（有模型时）调用 AI 编译 →
 * 按 importReviewRubric 建新版本并让评审改用它。接口走 startReviewRubricExcelImportJob，这里供用例测试与类型推导使用。
 */
export async function importReviewRubricFromExcel(
  ctx: UseCaseContext,
  input: { reviewId: string; file: UploadedFile | null; name?: string },
) {
  return compileAndImportExcel(ctx, await prepareExcelImport(ctx, input));
}

/**
 * 以长任务发起 Excel 导入：检查与校验同步完成（出错按普通响应返回），解析、编译、写入在后台执行，
 * 结果（同 importReviewRubricFromExcel 的返回）写入任务行。同一评审同时只能有一个导入任务。
 * 接口层在读取上传内容之前可以先调用 assertReviewRubricImportable，免得白读文件；这里仍会再查一次。
 */
export async function startReviewRubricExcelImportJob(
  ctx: UseCaseContext,
  input: { reviewId: string; file: UploadedFile | null; name?: string },
): Promise<LongJobView> {
  const prepared = await prepareExcelImport(ctx, input);
  return startLongJob(ctx, {
    kind: 'RUBRIC_EXCEL_IMPORT',
    targetId: prepared.reviewId,
    initialProgress: { stage: 'QUEUED', detail: '已收到文件，准备解析' },
    run: (report) => compileAndImportExcel(ctx, prepared, report),
  });
}

/** AI 调整一次对话的输入（已检查权限与锁、补齐当前草稿）。 */
export interface ReviewRubricCopilotRequest {
  reviewId: string;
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
 * 与 runReviewRubricCopilot 分开，是因为这些错误要在发起长任务之前按普通响应返回。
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
    reviewId: String(input.reviewId),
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
  // 模型都调用失败（或执行出错）时没有任何建议：按失败结束任务，页面显示原因，
  // 不能当作「已按指令调整」把原样的评分模型交回去
  if (res.status === 'FAILED') {
    throw new DomainError(
      'MODEL_GATEWAY_ERROR',
      `AI 调整失败：${res.errors[0] ?? '智能体执行异常'}`,
    );
  }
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

/**
 * 以长任务发起一次 AI 调整：权限、锁与指令的检查同步完成，调用模型在后台执行。
 * 结果（同 runReviewRubricCopilot 的返回）只作为建议保存在任务行里，不改评分模型；页面采纳后经 PUT 保存。
 * 同一评审同时只能有一个 AI 调整任务。
 */
export async function startReviewRubricCopilotJob(
  ctx: UseCaseContext,
  input: { reviewId: string; readBody: () => Promise<ReqBody<'rubricCopilotChat'>> },
): Promise<LongJobView> {
  const request = await prepareReviewRubricCopilot(ctx, input);
  return startLongJob(ctx, {
    kind: 'RUBRIC_COPILOT',
    targetId: request.reviewId,
    initialProgress: { stage: 'ANALYZING', detail: '正在解析评分模型调整指令' },
    run: (report) => runReviewRubricCopilot(ctx, request, report),
  });
}
