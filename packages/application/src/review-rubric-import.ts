/**
 * 评分模型的导入与 AI 调整，评审与评分模型页共用：
 * - 从 Excel 导入并由 AI 编译：总是新建一个评分模型与它的初始基线（未确认）；
 *   在评审里导入时，若评审仍在筹备中、且评审基线的修订号与发起时相同，再复制为评审的临时基线，
 *   新评分模型绑定在本评审上；否则不替换（applied: false），页面提示可改为选用新的评分模型。
 * - 与 AI 编译助手对话调整：只返回建议（附发起时的修订号 baseRevision），页面采纳后经 PUT 保存。
 */
import crypto from 'node:crypto';
import {
  assertReviewRubricEditable,
  assertRubricNotBound,
  listFormulaErrors,
  parseReviewRubricSchema,
} from '../../domain/src/review/rubric-model.ts';
import type { RubricBaseline } from '../../domain/src/review/types.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { HybridRubricSchemaDTO } from '../../rubric-core/src/index.ts';
import type { ReqBody, UseCaseContext } from './context.ts';
import { startLongJob, type LongJobReporter, type LongJobView } from './long-jobs.ts';
import { assertXlsxUpload, type UploadedFile } from './uploads.ts';
import { assertBizAdmin, loadReviewBaseline, loadReviewForUpdate } from './review-rubric.ts';
import {
  copyIntoReviewBaseline,
  newRubricCode,
  syncReviewRubricToItems,
} from './rubric-baselines.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';

/** 导入的对象：某个评审，或评分模型页（只新建评分模型）。 */
type ImportTarget = { reviewId: string } | { reviewId?: undefined };

/** 评分模型页的长任务对象：每人同时只能有一个导入。 */
function rubricPageJobTarget(ctx: UseCaseContext): string {
  return `RUBRIC_NEW:${ctx.actor.id}`;
}

/** 检查评审可以导入：业务管理员、评审存在且仍在筹备中。 */
export async function assertReviewRubricImportable(
  ctx: UseCaseContext,
  input: { reviewId: string },
): Promise<void> {
  assertBizAdmin(ctx);
  const review = await ctx.repos.reviews.findReviewById(String(input.reviewId));
  if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
  assertReviewRubricEditable(review);
}

/**
 * 导入的写入部分：新建评分模型与初始基线；在评审里导入时，按发起时的修订号决定是否替换评审基线。
 * baseRevision 为发起时评审基线的修订号（评审还没有基线时为 null）。
 */
export async function importRubric(
  ctx: UseCaseContext,
  input: {
    target: ImportTarget;
    baseRevision: number | null;
    rubricId: string;
    name: string;
    schemaJson: HybridRubricSchemaDTO;
    sopMarkdown: string;
    sourceMetaJson: Record<string, unknown>;
  },
) {
  assertBizAdmin(ctx);
  const { repos, actor, traceId, clientIp } = ctx;
  const reviewId = input.target.reviewId ? String(input.target.reviewId) : null;
  const parsed = parseReviewRubricSchema(input.schemaJson);
  const code = newRubricCode('RUBRIC_XL');
  const baselineId = crypto.randomUUID();

  const outcome = await repos.runInTx(async (tx) => {
    await tx.rubrics.createRubricModel({
      id: input.rubricId,
      code,
      name: input.name,
      createdBy: actor.id,
    });
    await tx.rubrics.createBaseline({
      id: baselineId,
      rubricId: input.rubricId,
      kind: 'INITIAL',
      reviewId: null,
      copiedFromBaselineId: null,
      sourceType: 'EXCEL_AI_COMPILED',
      sourceMetaJson: { ...input.sourceMetaJson, ...(reviewId ? { reviewId } : {}) },
      schemaJson: parsed.schema,
      sopMarkdown: input.sopMarkdown,
      createdBy: actor.id,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'RUBRIC_CREATED',
      targetType: 'RUBRIC',
      targetId: input.rubricId,
      diffSnapshot: {
        code,
        name: input.name,
        baselineId,
        sourceType: 'EXCEL_AI_COMPILED',
        fileName: input.sourceMetaJson.fileName ?? null,
        ...(reviewId ? { reviewId } : {}),
      },
      clientIp,
    });
    if (!reviewId) {
      return {
        applied: false,
        reviewBaselineId: null as string | null,
        sync: null,
        unbound: [] as string[],
      };
    }

    const review = await loadReviewForUpdate(tx, reviewId);
    const current = await tx.rubrics.findReviewBaseline(reviewId);
    const unchanged = (current?.revision ?? null) === input.baseRevision;
    if (review.status !== 'PLANNING' || !unchanged) {
      return {
        applied: false,
        reviewBaselineId: null as string | null,
        sync: null,
        unbound: [] as string[],
      };
    }
    const initial = (await tx.rubrics.findBaselineById(baselineId))!;
    // 加锁顺序统一为 评审 → 评分模型 → 基线，先解绑原评分模型再改评审基线。
    const unbound = await tx.rubrics.unbindReview(reviewId);
    const baseline = await copyIntoReviewBaseline(
      tx,
      review,
      initial,
      actor.id,
      'EXCEL_AI_COMPILED',
    );
    await tx.rubrics.setBoundReview(input.rubricId, reviewId);
    const sync = await syncReviewRubricToItems(tx, review, baseline);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'REVIEW_RUBRIC_IMPORTED',
      targetType: 'REVIEW',
      targetId: reviewId,
      diffSnapshot: {
        rubricId: input.rubricId,
        code,
        baselineId: baseline.id,
        revision: baseline.revision,
        fileName: input.sourceMetaJson.fileName ?? null,
        formulaErrorCount: parsed.formulaErrors.length,
        syncedExecutionCount: sync.syncedExecutionCount,
        ...(unbound.length > 0 ? { unboundRubricIds: unbound } : {}),
      },
      clientIp,
    });
    return { applied: true, reviewBaselineId: baseline.id, sync, unbound };
  });

  return {
    rubricId: input.rubricId,
    baselineId: outcome.reviewBaselineId ?? baselineId,
    applied: outcome.applied,
    warnings: parsed.warnings,
    formulaErrors: parsed.formulaErrors,
  };
}

/** 校验后的 Excel 导入输入。 */
interface ExcelImportInput {
  target: ImportTarget;
  baseRevision: number | null;
  file: UploadedFile;
  name: string;
}

/** 检查可导入、校验上传文件，并记下评审基线发起时的修订号；这些错误按普通响应返回，不进入长任务。 */
async function prepareExcelImport(
  ctx: UseCaseContext,
  input: { reviewId?: string; file: UploadedFile | null; name?: string },
): Promise<ExcelImportInput> {
  // 先检查评审可改，避免白白调用 AI。
  let baseRevision: number | null = null;
  if (input.reviewId) {
    await assertReviewRubricImportable(ctx, { reviewId: input.reviewId });
    baseRevision = (await ctx.repos.rubrics.findReviewBaseline(input.reviewId))?.revision ?? null;
  } else {
    assertBizAdmin(ctx);
  }
  const file = assertXlsxUpload(input.file, {
    missing: '请上传 .xlsx 评分表文件',
    wrongType: '仅支持 .xlsx 格式的 Excel 评分表文件',
  });
  const name = input.name?.trim() || file.name.replace(/\.xlsx$/i, '');
  return {
    target: input.reviewId ? { reviewId: input.reviewId } : {},
    baseRevision,
    file,
    name,
  };
}

/** 解析与 AI 编译，再按 importRubric 写入。report 用于长任务报告阶段。 */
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

  report?.('SAVING', '正在保存新的评分模型');
  const imported = await importRubric(ctx, {
    target: input.target,
    baseRevision: input.baseRevision,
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
    rubricId: imported.rubricId,
    baselineId: imported.baselineId,
    applied: imported.applied,
    aiInferences: compiled.aiInferences,
    warnings: [...compiled.warnings, ...imported.warnings],
    degraded: compiled.degraded,
    traceRecordId: compiled.traceRecordId,
    formulaErrors: imported.formulaErrors,
  };
}

/**
 * 从上传的 Excel 评分表导入（同步完成）：接口走长任务，这里供用例测试与类型推导使用。
 * 给出 reviewId 即在评审里导入，否则只在评分模型页新建评分模型。
 */
export async function importRubricFromExcel(
  ctx: UseCaseContext,
  input: { reviewId?: string; file: UploadedFile | null; name?: string },
) {
  return compileAndImportExcel(ctx, await prepareExcelImport(ctx, input));
}

/**
 * 以长任务发起 Excel 导入：检查与校验同步完成（出错按普通响应返回），解析、编译、写入在后台执行，
 * 结果（同 importRubricFromExcel 的返回）写入任务行。同一评审（或同一人在评分模型页）同时只能有一个导入任务。
 */
export async function startRubricExcelImportJob(
  ctx: UseCaseContext,
  input: { reviewId?: string; file: UploadedFile | null; name?: string },
): Promise<LongJobView> {
  const prepared = await prepareExcelImport(ctx, input);
  return startLongJob(ctx, {
    kind: 'RUBRIC_EXCEL_IMPORT',
    targetId: prepared.target.reviewId ?? rubricPageJobTarget(ctx),
    initialProgress: { stage: 'QUEUED', detail: '已收到文件，准备解析' },
    run: (report) => compileAndImportExcel(ctx, prepared, report),
  });
}

/** AI 调整一次对话的输入（已检查权限、补齐当前草稿）。 */
export interface RubricCopilotRequest {
  /** 长任务对象：评审编号，或 RUBRIC:<评分模型编号> */
  jobTargetId: string;
  baselineId: string;
  /** 发起时基线的修订号，页面采纳时据此保存 */
  baseRevision: number;
  message: string;
  historyMessages: Array<{ role: 'user' | 'assistant'; content: string }>;
  currentSchemaJson: HybridRubricSchemaDTO;
  currentSopMarkdown: string;
  /** 调整前的草稿快照，页面撤销时用。 */
  preSnapshot: { schemaJson: HybridRubricSchemaDTO; sopMarkdown: string };
}

/** 历史对话最多带最近 12 条。 */
const COPILOT_HISTORY_LIMIT = 12;

/** 以页面上的草稿（没有则用已保存的基线）为起点组装请求。 */
async function buildCopilotRequest(
  jobTargetId: string,
  baseline: RubricBaseline,
  readBody: () => Promise<ReqBody<'rubricCopilotChat'>>,
): Promise<RubricCopilotRequest> {
  const body = await readBody();
  const message = String(body.message ?? '').trim();
  if (!message) {
    throw new DomainError('VALIDATION_ERROR', '对话指令不能为空');
  }
  const currentSchemaJson: HybridRubricSchemaDTO = body.currentSchemaJson ?? baseline.schemaJson;
  const currentSopMarkdown: string =
    typeof body.currentSopMarkdown === 'string' ? body.currentSopMarkdown : baseline.sopMarkdown;
  const historyMessages = Array.isArray(body.historyMessages)
    ? body.historyMessages.slice(-COPILOT_HISTORY_LIMIT)
    : [];
  return {
    jobTargetId,
    baselineId: baseline.id,
    baseRevision: baseline.revision,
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

/** 评审里的 AI 调整：检查评审可改，以评审基线为起点。 */
export async function prepareReviewRubricCopilot(
  ctx: UseCaseContext,
  input: {
    reviewId: string;
    /** 先查权限、再读请求体（与原路由的报错先后一致）。 */
    readBody: () => Promise<ReqBody<'rubricCopilotChat'>>;
  },
): Promise<RubricCopilotRequest> {
  assertBizAdmin(ctx);
  const reviewId = String(input.reviewId);
  const review = await ctx.repos.reviews.findReviewById(reviewId);
  if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
  assertReviewRubricEditable(review);
  const baseline = await loadReviewBaseline(ctx.repos, review);
  return buildCopilotRequest(reviewId, baseline, input.readBody);
}

/** 评分模型页的 AI 调整：评分模型未绑定评审，以初始基线为起点。 */
export async function prepareInitialBaselineCopilot(
  ctx: UseCaseContext,
  input: { rubricId: string; readBody: () => Promise<ReqBody<'rubricCopilotChat'>> },
): Promise<RubricCopilotRequest> {
  assertBizAdmin(ctx);
  const rubricId = String(input.rubricId);
  const model = await ctx.repos.rubrics.findRubricModel(rubricId);
  if (!model) throw new DomainError('NOT_FOUND', '未找到评分模型');
  assertRubricNotBound(model);
  const initial = await ctx.repos.rubrics.findInitialBaseline(rubricId);
  if (!initial) throw new DomainError('NOT_FOUND', '评分模型缺少初始基线');
  return buildCopilotRequest(`RUBRIC:${rubricId}`, initial, input.readBody);
}

/**
 * 执行一次 AI 调整：只返回建议，不写入（页面确认采纳后经 PUT 保存）。
 * AI 没给出新草稿时原样返回当前草稿；公式错误随结果返回，供页面就地标出。
 */
export async function runRubricCopilot(
  ctx: UseCaseContext,
  request: RubricCopilotRequest,
  onStageProgress?: (stage: string, detail?: string) => void,
) {
  const res = await ctx.services.runRubricCopilot({
    rubricId: request.baselineId,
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
    formulaErrors: listFormulaErrors(schemaJson),
    preSnapshot: request.preSnapshot,
    appliedTools: res.appliedTools,
    errors: res.errors,
    baseRevision: request.baseRevision,
  };
}

/** 以长任务发起一次 AI 调整（评审或评分模型页）；同一对象同时只能有一个 AI 调整任务。 */
function startCopilotJob(ctx: UseCaseContext, request: RubricCopilotRequest): Promise<LongJobView> {
  return startLongJob(ctx, {
    kind: 'RUBRIC_COPILOT',
    targetId: request.jobTargetId,
    initialProgress: { stage: 'ANALYZING', detail: '正在解析评分模型调整指令' },
    run: (report) => runRubricCopilot(ctx, request, report),
  });
}

export async function startReviewRubricCopilotJob(
  ctx: UseCaseContext,
  input: { reviewId: string; readBody: () => Promise<ReqBody<'rubricCopilotChat'>> },
): Promise<LongJobView> {
  return startCopilotJob(ctx, await prepareReviewRubricCopilot(ctx, input));
}

export async function startInitialBaselineCopilotJob(
  ctx: UseCaseContext,
  input: { rubricId: string; readBody: () => Promise<ReqBody<'rubricCopilotChat'>> },
): Promise<LongJobView> {
  return startCopilotJob(ctx, await prepareInitialBaselineCopilot(ctx, input));
}
