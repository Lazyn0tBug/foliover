import crypto from 'node:crypto';
import {
  assertRubricConfirmable,
  assertRubricNotBound,
  isBaselineConfirmed,
  parseReviewRubricSchema,
} from '../../domain/src/review/rubric-model.ts';
import type { RubricBaselineSummary } from '../../domain/src/review/types.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import { HybridRubricSchema, simulateRubricVerdict } from '../../rubric-core/src/index.ts';
import type { UseCaseContext, ReqBody, QueryInput } from './context.ts';
import { actorRoleOf, assertCan, can } from '../../domain/src/common/permissions.ts';
import { emptyPreparingSchema } from './review-shared.ts';
import { baselineView, loadBaseline, newRubricCode } from './rubric-baselines.ts';

/**
 * 评分模型页：评分模型与它的初始基线。
 * - 初始基线可一直修改与确认（带修订号）；评分模型绑定在评审上时只读（409 RUBRIC_BOUND_TO_REVIEW）；
 * - 评审基线在评审里修改（见 review-rubric.ts），这里只列出与查看；
 * - 没有任何评审基线、也未绑定评审的评分模型才能删除。
 */

function assertCanView(ctx: UseCaseContext, what: string): void {
  const { actor } = ctx;
  if (!can(actor, 'RUBRIC_MANAGE') && !actor.isExpert) {
    throw new DomainError('FORBIDDEN_ROLE', `仅业务管理员或评审专家可查看${what}`);
  }
}

function assertCanManage(ctx: UseCaseContext): void {
  assertCan(ctx.actor, 'RUBRIC_MANAGE', '仅业务管理员可管理评分模型');
}

/** 选用列表与目录里的一份基线（不含内容）。 */
function baselineSummaryView(b: RubricBaselineSummary) {
  return {
    baselineId: b.id,
    rubricId: b.rubricId,
    code: b.code,
    name: b.name,
    kind: b.kind,
    revision: b.revision,
    confirmed: b.confirmedRevision === b.revision,
    confirmedAt: b.confirmedAt,
    reviewId: b.reviewId,
    reviewCode: b.reviewCode,
    reviewTitle: b.reviewTitle,
    reviewKindCode: b.reviewKindCode,
    frozen: !!b.frozenAt,
    frozenAt: b.frozenAt,
    updatedAt: b.updatedAt,
  };
}

export type RubricBaselineOption = ReturnType<typeof baselineSummaryView>;

/** 分页列出评分模型：初始基线摘要、绑定的评审与评审基线列表（未冻结的即临时基线）。 */
export async function listRubrics(
  ctx: UseCaseContext,
  input: { query: QueryInput<'listRubrics'> },
) {
  assertCanView(ctx, '评分模型目录');
  const q = input.query;
  const models = await ctx.repos.rubrics.listRubricModels({ keyword: q.keyword || undefined });
  const start = (q.page - 1) * q.pageSize;
  const page = models.slice(start, start + q.pageSize);
  const baselines = await ctx.repos.rubrics.listBaselineSummariesByRubricIds(page.map((m) => m.id));
  const boundIds = page.map((m) => m.boundReviewId).filter((id): id is string => !!id);
  const boundReviews = new Map(
    (await ctx.repos.reviews.findReviewsByIds(boundIds)).map((r) => [r.id, r]),
  );
  const items = page.map((m) => {
    const mine = baselines.filter((b) => b.rubricId === m.id);
    const initial = mine.find((b) => b.kind === 'INITIAL');
    const bound = m.boundReviewId ? boundReviews.get(m.boundReviewId) : undefined;
    return {
      id: m.id,
      code: m.code,
      name: m.name,
      updatedAt: m.updatedAt,
      initialBaseline: initial
        ? {
            baselineId: initial.id,
            revision: initial.revision,
            confirmed: initial.confirmedRevision === initial.revision,
            confirmedAt: initial.confirmedAt,
            updatedAt: initial.updatedAt,
          }
        : null,
      boundReview: bound
        ? { reviewId: bound.id, reviewCode: bound.reviewCode, title: bound.title }
        : null,
      reviewBaselines: mine
        .filter((b) => b.kind === 'REVIEW')
        .map((b) => ({
          baselineId: b.id,
          reviewId: b.reviewId,
          reviewCode: b.reviewCode,
          title: b.reviewTitle,
          frozen: !!b.frozenAt,
          frozenAt: b.frozenAt,
        })),
    };
  });
  return { items, total: models.length, page: q.page, pageSize: q.pageSize };
}

export type RubricListItem = Awaited<ReturnType<typeof listRubrics>>['items'][number];

async function loadModel(repos: Pick<RepositoryBundle, 'rubrics'>, rubricId: string) {
  const model = await repos.rubrics.findRubricModel(rubricId);
  if (!model) throw new DomainError('NOT_FOUND', '未找到评分模型');
  return model;
}

/** 评分模型（编码、名称、绑定的评审）与初始基线的完整内容。 */
export async function getRubric(ctx: UseCaseContext, input: { rubricId: string }) {
  assertCanView(ctx, '评分模型');
  const model = await loadModel(ctx.repos, String(input.rubricId));
  const initial = await ctx.repos.rubrics.findInitialBaseline(model.id);
  if (!initial) throw new DomainError('NOT_FOUND', '评分模型缺少初始基线');
  return { ...baselineView(initial), boundReviewId: model.boundReviewId };
}

/** 任一基线的完整内容。 */
export async function getRubricBaseline(ctx: UseCaseContext, input: { baselineId: string }) {
  assertCanView(ctx, '评分模型');
  return baselineView(await loadBaseline(ctx.repos, String(input.baselineId)));
}

/**
 * 评审可选用的基线：全部初始基线（附是否已确认）与已冻结的评审基线；不含临时基线。
 * 给出评审种类时，同种类的评审基线排在前面。
 */
export async function listSelectableBaselines(
  ctx: UseCaseContext,
  input: { query: QueryInput<'listSelectableBaselines'> },
) {
  assertCanManage(ctx);
  const kindCode = input.query.kindCode || '';
  const rows = await ctx.repos.rubrics.listSelectableBaselines();
  const rank = (b: RubricBaselineSummary) =>
    b.kind === 'REVIEW' ? (kindCode && b.reviewKindCode === kindCode ? 0 : 1) : 2;
  const items = rows
    .map((b, i) => ({ b, i }))
    .sort((x, y) => rank(x.b) - rank(y.b) || x.i - y.i)
    .map(({ b }) => baselineSummaryView(b));
  return { items };
}

/** 手工新建评分模型：建立评分模型与初始基线（未确认），编码由系统生成。 */
export async function createRubric(ctx: UseCaseContext, input: { body: ReqBody<'createRubric'> }) {
  assertCanManage(ctx);
  const { repos, actor, traceId, clientIp } = ctx;
  const schemaJson = input.body.schemaJson
    ? parseReviewRubricSchema(input.body.schemaJson).schema
    : emptyPreparingSchema();
  const rubricId = crypto.randomUUID();
  const baselineId = crypto.randomUUID();
  const code = newRubricCode('RUBRIC');
  await repos.runInTx(async (tx) => {
    await tx.rubrics.createRubricModel({
      id: rubricId,
      code,
      name: input.body.name,
      createdBy: actor.id,
    });
    await tx.rubrics.createBaseline({
      id: baselineId,
      rubricId,
      kind: 'INITIAL',
      reviewId: null,
      copiedFromBaselineId: null,
      sourceType: 'MANUAL',
      sourceMetaJson: {},
      schemaJson,
      sopMarkdown: input.body.sopMarkdown ?? '',
      createdBy: actor.id,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'RUBRIC_CREATED',
      targetType: 'RUBRIC',
      targetId: rubricId,
      diffSnapshot: { code, name: input.body.name, baselineId, sourceType: 'MANUAL' },
      clientIp,
    });
  });
  return getRubric(ctx, { rubricId });
}

/**
 * 把已开评评审的基线（已冻结）存为一个新的评分模型：内容复制为它的初始基线，记为由操作人确认；
 * 名称默认取评审标题。之后任何评审都能直接选用。
 */
export async function saveBaselineAsRubric(
  ctx: UseCaseContext,
  input: { baselineId: string; body: ReqBody<'saveBaselineAsRubric'> },
) {
  assertCanManage(ctx);
  const { repos, actor, traceId, clientIp } = ctx;
  const source = await loadBaseline(repos, String(input.baselineId));
  if (source.kind !== 'REVIEW' || !source.frozenAt || !source.reviewId) {
    throw new DomainError('VALIDATION_ERROR', '只有已开评评审的基线可以存为评分模型');
  }
  const review = await repos.reviews.findReviewById(source.reviewId);
  const name = input.body.name?.trim() || review?.title || '评审基线';
  const rubricId = crypto.randomUUID();
  const baselineId = crypto.randomUUID();
  const code = newRubricCode('RUBRIC');
  await repos.runInTx(async (tx) => {
    await tx.rubrics.createRubricModel({ id: rubricId, code, name, createdBy: actor.id });
    await tx.rubrics.createBaseline({
      id: baselineId,
      rubricId,
      kind: 'INITIAL',
      reviewId: null,
      copiedFromBaselineId: source.id,
      sourceType: 'CLONE',
      sourceMetaJson: { fromReviewId: source.reviewId, fromReviewCode: review?.reviewCode ?? null },
      schemaJson: source.schemaJson,
      sopMarkdown: source.sopMarkdown,
      createdBy: actor.id,
    });
    const created = await loadBaseline(tx, baselineId);
    await tx.rubrics.confirmBaseline(baselineId, created.revision, actor.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'RUBRIC_CREATED',
      targetType: 'RUBRIC',
      targetId: rubricId,
      diffSnapshot: {
        code,
        name,
        baselineId,
        sourceType: 'CLONE',
        fromBaselineId: source.id,
        fromReviewCode: review?.reviewCode ?? null,
      },
      clientIp,
    });
  });
  return getRubric(ctx, { rubricId });
}

/** 修改初始基线：修订号须为当前修订号；评分模型绑定在评审上时只读。 */
export async function updateInitialBaseline(
  ctx: UseCaseContext,
  input: { rubricId: string; body: ReqBody<'updateInitialBaseline'> },
) {
  assertCanManage(ctx);
  const { repos, actor, traceId, clientIp } = ctx;
  const rubricId = String(input.rubricId);
  const body = input.body;
  const parsed = parseReviewRubricSchema(body.schemaJson);
  const revision = await repos.runInTx(async (tx) => {
    const model = await tx.rubrics.findRubricModelForUpdate(rubricId);
    if (!model) throw new DomainError('NOT_FOUND', '未找到评分模型');
    assertRubricNotBound(model);
    const initial = await tx.rubrics.findInitialBaseline(rubricId);
    if (!initial) throw new DomainError('NOT_FOUND', '评分模型缺少初始基线');
    const next = await tx.rubrics.updateBaselineContent(initial.id, body.revision, {
      schemaJson: parsed.schema,
      sopMarkdown: typeof body.sopMarkdown === 'string' ? body.sopMarkdown : initial.sopMarkdown,
      sourceType: initial.sourceType,
      sourceMetaJson: initial.sourceMetaJson,
    });
    const name = body.name?.trim();
    if (name && name !== model.name) await tx.rubrics.renameRubricModel(rubricId, name);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'RUBRIC_BASELINE_UPDATED',
      targetType: 'RUBRIC',
      targetId: rubricId,
      diffSnapshot: {
        baselineId: initial.id,
        code: model.code,
        revision: next,
        ...(name && name !== model.name ? { name } : {}),
        formulaErrorCount: parsed.formulaErrors.length,
      },
      clientIp,
    });
    return next;
  });
  return {
    rubricId,
    revision,
    warnings: parsed.warnings,
    formulaErrors: parsed.formulaErrors,
  };
}

/** 确认初始基线：修订号须为当前修订号，检查同评审确认；可以多次确认。 */
export async function confirmInitialBaseline(
  ctx: UseCaseContext,
  input: { rubricId: string; body: ReqBody<'confirmRubricBaseline'> },
) {
  assertCanManage(ctx);
  const { repos, actor, traceId, clientIp } = ctx;
  const rubricId = String(input.rubricId);
  await repos.runInTx(async (tx) => {
    const model = await tx.rubrics.findRubricModelForUpdate(rubricId);
    if (!model) throw new DomainError('NOT_FOUND', '未找到评分模型');
    assertRubricNotBound(model);
    const initial = await tx.rubrics.findInitialBaseline(rubricId);
    if (!initial) throw new DomainError('NOT_FOUND', '评分模型缺少初始基线');
    if (initial.revision !== input.body.revision) {
      throw new DomainError(
        'VERSION_CONFLICT',
        '评分模型在你打开之后已被他人保存，请重新载入后再确认',
        409,
      );
    }
    assertRubricConfirmable(initial.schemaJson);
    await tx.rubrics.confirmBaseline(initial.id, initial.revision, actor.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'RUBRIC_BASELINE_CONFIRMED',
      targetType: 'RUBRIC',
      targetId: rubricId,
      diffSnapshot: { baselineId: initial.id, code: model.code, revision: initial.revision },
      clientIp,
    });
  });
  return getRubric(ctx, { rubricId });
}

/**
 * 试算：对任一基线，可传入未保存的内容。结构不合法时 400；公式有错误时不出结果，只返回公式错误。
 */
export async function simulateRubric(
  ctx: UseCaseContext,
  input: { baselineId: string; body: ReqBody<'simulateRubric'> },
) {
  assertCanManage(ctx);
  const existing = await loadBaseline(ctx.repos, String(input.baselineId));
  const body = input.body;
  const check = HybridRubricSchema.safeParse(body.schemaJson ?? existing.schemaJson, {
    allowFormulaErrors: true,
  });
  if (!check.valid || !check.data) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `试算失败，评分模型不合法：${check.errors.join('；')}`,
      400,
      check.errors,
    );
  }
  if (check.formulaErrors.length > 0) {
    return { warnings: check.warnings, formulaErrors: check.formulaErrors, results: [] };
  }
  const results = simulateRubricVerdict(
    check.data,
    Array.isArray(body.sampleCases) ? body.sampleCases : undefined,
  );
  return { warnings: check.warnings, formulaErrors: [], results };
}

/**
 * 删除评分模型（连同初始基线）：只有业务管理员，且没有任何评审基线、也未绑定评审；
 * 初始基线被评审项规则或执行节点直接引用（不属于评审的旧活动）时也不能删除。
 */
export async function deleteRubric(ctx: UseCaseContext, input: { rubricId: string }) {
  const { repos, actor, traceId, clientIp } = ctx;
  assertCan(actor, 'RUBRIC_MANAGE', '仅业务管理员可删除评分模型');
  const rubricId = String(input.rubricId);
  await repos.runInTx(async (tx) => {
    const model = await tx.rubrics.findRubricModelForUpdate(rubricId);
    if (!model) throw new DomainError('NOT_FOUND', '未找到评分模型');
    const initial = await tx.rubrics.findInitialBaseline(rubricId);
    const reviewBaselines = await tx.rubrics.countReviewBaselines(rubricId);
    const references = initial ? await tx.rubrics.countBaselineReferences(initial.id) : 0;
    if (reviewBaselines > 0 || model.boundReviewId || references > 0) {
      throw new DomainError(
        'RUBRIC_IN_USE',
        model.boundReviewId
          ? `评分模型「${model.name}」绑定在评审上，不能删除`
          : `评分模型「${model.name}」还有 ${reviewBaselines + references} 处在用，不能删除`,
      );
    }
    await tx.rubrics.deleteRubricModel(rubricId);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'RUBRIC_DELETED',
      targetType: 'RUBRIC',
      targetId: rubricId,
      diffSnapshot: {
        code: model.code,
        name: model.name,
        initialConfirmed: isBaselineConfirmed(initial),
      },
      clientIp,
    });
  });
  return { deleted: true, rubricId };
}
