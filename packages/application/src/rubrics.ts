import type { RubricVersionSummary } from '../../domain/src/activities/review/types.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import { HybridRubricSchema, simulateRubricVerdict } from '../../rubric-core/src/index.ts';
import type { UseCaseContext, ReqBody, QueryInput } from './context.ts';

/**
 * v7.3：评分模型只有内容、版本号与是否完成，在这里只能查看、试算与（无人使用时）删除。
 * 修改、导入、确认都在评审里进行（见 review-rubric.ts）。
 */

function assertCanView(ctx: UseCaseContext, what: string): void {
  const { actor } = ctx;
  if (actor.platformRole !== 'BIZ_ADMIN' && !actor.isExpert) {
    throw new DomainError('FORBIDDEN_ROLE', `仅业务管理员或评审专家可查看${what}`);
  }
}

export interface RubricModelView {
  code: string;
  /** 最新版本的名称 */
  name: string;
  versions: Array<{
    id: string;
    version: number;
    completed: boolean;
    completedAt: string | null;
    ownerReviewId: string | null;
    revision: number;
    sourceType: string;
    updatedAt: string;
    usedByReviewCount: number;
  }>;
}

/** 按评分模型（编码）分页，每个模型列出全部版本，新版本在前。 */
export async function listRubrics(
  ctx: UseCaseContext,
  input: { query: QueryInput<'listRubrics'> },
) {
  assertCanView(ctx, '评分模型目录');
  const q = input.query;
  const rows = await ctx.repos.rubrics.listRubricVersions({ keyword: q.keyword || undefined });
  const byCode = new Map<string, RubricVersionSummary[]>();
  for (const r of rows) {
    const list = byCode.get(r.code) ?? [];
    list.push(r);
    byCode.set(r.code, list);
  }
  const models: RubricModelView[] = [...byCode.entries()].map(([code, versions]) => {
    const sorted = [...versions].sort((a, b) => b.version - a.version);
    return {
      code,
      name: sorted[0]!.name,
      versions: sorted.map((v) => ({
        id: v.id,
        version: v.version,
        completed: v.completed,
        completedAt: v.completedAt,
        ownerReviewId: v.ownerReviewId,
        revision: v.revision,
        sourceType: v.sourceType,
        updatedAt: v.updatedAt,
        usedByReviewCount: v.usedByReviewCount,
      })),
    };
  });
  models.sort((a, b) => a.code.localeCompare(b.code));
  const start = (q.page - 1) * q.pageSize;
  return {
    items: models.slice(start, start + q.pageSize),
    total: models.length,
    page: q.page,
    pageSize: q.pageSize,
  };
}

export async function getRubric(ctx: UseCaseContext, input: { rubricId: string }) {
  assertCanView(ctx, '评分模型');
  const rubric = await ctx.repos.rubrics.findRubricById(String(input.rubricId));
  if (!rubric) throw new DomainError('NOT_FOUND', '未找到评分模型');
  return rubric;
}

/**
 * 试算：可传入未保存的内容。结构不合法时 400；公式有错误时不出结果，只返回公式错误。
 */
export async function simulateRubric(
  ctx: UseCaseContext,
  input: { rubricId: string; body: ReqBody<'simulateRubric'> },
) {
  assertCanView(ctx, '评分模型');
  const existing = await ctx.repos.rubrics.findRubricById(String(input.rubricId));
  if (!existing) throw new DomainError('NOT_FOUND', '未找到评分模型');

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

/** 删除一个版本：只有业务管理员，且没有评审、评审项规则或执行在用（只提供接口）。 */
export async function deleteRubric(ctx: UseCaseContext, input: { rubricId: string }) {
  const { repos, actor, traceId, clientIp } = ctx;
  if (actor.platformRole !== 'BIZ_ADMIN') {
    throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员可删除评分模型');
  }
  const rubricId = String(input.rubricId);
  await repos.runInTx(async (tx) => {
    const rubric = await tx.rubrics.findRubricById(rubricId);
    if (!rubric) throw new DomainError('NOT_FOUND', '未找到评分模型');
    const usage = await tx.rubrics.countRubricUsage(rubricId);
    if (usage > 0) {
      throw new DomainError(
        'RUBRIC_IN_USE',
        `评分模型「${rubric.name}」v${rubric.version} 还有 ${usage} 处在用，不能删除`,
      );
    }
    await tx.rubrics.deleteRubric(rubricId);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'RUBRIC_DELETED',
      targetType: 'RUBRIC',
      targetId: rubricId,
      diffSnapshot: { code: rubric.code, version: rubric.version, completed: !!rubric.completedAt },
      clientIp,
    });
  });
  return { deleted: true, rubricId };
}
