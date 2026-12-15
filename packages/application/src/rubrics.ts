import crypto from 'node:crypto';
import { assertCanPublishHybridRubric } from '../../domain/src/activities/review/actions.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import { HybridRubricSchema, simulateRubricVerdict } from '../../rubric-core/src/index.ts';
import { defaultHybridDraftSchema, defaultHybridSopMarkdown } from './rubric-shared.ts';
import type { UseCaseContext, ReqBody, QueryInput } from './context.ts';

export async function listRubrics(
  ctx: UseCaseContext,
  input: { query: QueryInput<'listRubrics'> },
) {
  const { repos, actor } = ctx;
  if (actor.platformRole !== 'BIZ_ADMIN' && !actor.isExpert) {
    throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员或评审专家可查看评分体系目录');
  }
  const q = input.query;
  const statusRaw = q.status.toUpperCase();
  const status =
    statusRaw === 'DRAFT' || statusRaw === 'PUBLISHED' || statusRaw === 'ARCHIVED'
      ? statusRaw
      : undefined;
  const keyword = q.keyword;
  const page = q.page;
  const pageSize = q.pageSize;

  const result = await repos.rubrics.listRubrics({
    status,
    keyword: keyword || undefined,
    page,
    pageSize,
  });

  return {
    items: result.items,
    total: result.total,
    page,
    pageSize,
  };
}

export async function getRubric(ctx: UseCaseContext, input: { rubricId: string }) {
  const { repos, actor } = ctx;
  if (actor.platformRole !== 'BIZ_ADMIN' && !actor.isExpert) {
    throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员或评审专家可查看评分体系详情');
  }
  const rubric = await repos.rubrics.findRubricById(String(input.rubricId));
  if (!rubric) {
    throw new DomainError('NOT_FOUND', '未找到评分体系');
  }
  return rubric;
}

export async function createRubric(ctx: UseCaseContext, input: { body: ReqBody<'createRubric'> }) {
  const { repos, actor, traceId, clientIp } = ctx;
  const { name, code, version, cloneFromId, schemaJson, sopMarkdown } = input.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    throw new DomainError('VALIDATION_ERROR', '评分体系名称不能为空');
  }

  const finalCode =
    typeof code === 'string' && code.trim()
      ? code.trim().toUpperCase()
      : `RUBRIC_${Date.now().toString(36).toUpperCase()}`;
  const finalVersion = typeof version === 'string' && version.trim() ? version.trim() : '1.0';

  const dup = await repos.rubrics.findRubricByCodeAndVersion(finalCode, finalVersion);
  if (dup) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `评分体系编码 ${finalCode} 的版本 ${finalVersion} 已存在`,
    );
  }

  let targetSchema = defaultHybridDraftSchema();
  let targetSop = defaultHybridSopMarkdown();
  let sourceType: 'MANUAL' | 'CLONE' = 'MANUAL';
  let sourceMetaJson: Record<string, unknown> = {};

  if (cloneFromId) {
    const src = await repos.rubrics.findRubricById(String(cloneFromId));
    if (!src) {
      throw new DomainError('NOT_FOUND', '未找到被克隆的来源评分体系');
    }
    targetSchema = structuredClone(src.schemaJson);
    targetSop = src.sopMarkdown;
    sourceType = 'CLONE';
    sourceMetaJson = {
      clonedFromId: src.id,
      clonedFromCode: src.code,
      clonedFromVersion: src.version,
    };
  } else if (schemaJson !== undefined) {
    const check = HybridRubricSchema.safeParse(schemaJson);
    if (!check.valid || !check.data) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `评分体系结构校验失败：${check.errors.join('；')}`,
        400,
        check.errors,
      );
    }
    targetSchema = check.data;
    targetSop = typeof sopMarkdown === 'string' ? sopMarkdown : '';
  } else if (typeof sopMarkdown === 'string') {
    targetSop = sopMarkdown;
  }

  const id = crypto.randomUUID();
  await repos.runInTx(async (tx) => {
    await tx.rubrics.createRubricDraft({
      id,
      code: finalCode,
      name: name.trim(),
      version: finalVersion,
      sourceType,
      sourceMetaJson,
      schemaJson: targetSchema,
      sopMarkdown: targetSop,
      createdBy: actor.id,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'RUBRIC_CREATED',
      targetType: 'RUBRIC',
      targetId: id,
      diffSnapshot: { code: finalCode, version: finalVersion, sourceType },
      clientIp: clientIp,
    });
  });

  const created = await repos.rubrics.findRubricById(id);
  return created!;
}

export async function updateRubric(
  ctx: UseCaseContext,
  input: { rubricId: string; body: ReqBody<'updateRubric'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const rubricId = String(input.rubricId);
  const existing = await repos.rubrics.findRubricById(rubricId);
  if (!existing) {
    throw new DomainError('NOT_FOUND', '未找到评分体系');
  }
  if (existing.status !== 'DRAFT') {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '已发布或已归档的评分体系不可原地修改，请克隆创建新草稿',
    );
  }

  const body = input.body;
  const expectedRevision = Number(body.revision ?? body.expectedRevision ?? existing.revision);
  const nextSchemaRaw = body.schemaJson ?? existing.schemaJson;
  const check = HybridRubricSchema.safeParse(nextSchemaRaw);
  if (!check.valid || !check.data) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `评分体系校验失败：${check.errors.join('；')}`,
      400,
      check.errors,
    );
  }

  const nextName =
    typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name;
  const nextSop = typeof body.sopMarkdown === 'string' ? body.sopMarkdown : existing.sopMarkdown;

  await repos.runInTx(async (tx) => {
    await tx.rubrics.updateRubricDraft(rubricId, expectedRevision, {
      name: nextName,
      schemaJson: check.data!,
      sopMarkdown: nextSop,
      sourceMetaJson: body.sourceMetaJson,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'RUBRIC_UPDATED',
      targetType: 'RUBRIC',
      targetId: rubricId,
      diffSnapshot: {
        revision: expectedRevision + 1,
        name: nextName,
        warnings: check.warnings,
      },
      clientIp: clientIp,
    });
  });

  const updated = await repos.rubrics.findRubricById(rubricId);
  return updated!;
}

export async function simulateRubric(
  ctx: UseCaseContext,
  input: { rubricId: string; body: ReqBody<'simulateRubric'> },
) {
  const { repos } = ctx;
  const rubricId = String(input.rubricId);
  const existing = await repos.rubrics.findRubricById(rubricId);
  if (!existing) {
    throw new DomainError('NOT_FOUND', '未找到评分体系');
  }

  const body = input.body;
  const schemaRaw = body.schemaJson ?? existing.schemaJson;
  const check = HybridRubricSchema.safeParse(schemaRaw);
  if (!check.valid || !check.data) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `试算失败，评分体系不合法：${check.errors.join('；')}`,
      400,
      check.errors,
    );
  }

  const results = simulateRubricVerdict(
    check.data,
    Array.isArray(body.sampleCases) ? body.sampleCases : undefined,
  );
  return {
    warnings: check.warnings,
    results,
  };
}

export async function publishRubric(ctx: UseCaseContext, input: { rubricId: string }) {
  const { repos, actor, traceId, clientIp } = ctx;
  const rubricId = String(input.rubricId);
  const rubric = await repos.rubrics.findRubricById(rubricId);
  if (!rubric) {
    throw new DomainError('NOT_FOUND', '未找到评分体系');
  }

  assertCanPublishHybridRubric(rubric);

  await repos.runInTx(async (tx) => {
    await tx.rubrics.publishRubric(rubricId, actor.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'RUBRIC_PUBLISHED',
      targetType: 'RUBRIC',
      targetId: rubricId,
      diffSnapshot: {
        code: rubric.code,
        version: rubric.version,
        schemaVersion: rubric.schemaJson.schemaVersion,
        passScore: rubric.schemaJson.verdictRule.passScore ?? null,
      },
      clientIp: clientIp,
    });
  });

  const published = await repos.rubrics.findRubricById(rubricId);
  return published!;
}

export async function archiveRubric(ctx: UseCaseContext, input: { rubricId: string }) {
  const { repos, actor, traceId, clientIp } = ctx;
  const rubricId = String(input.rubricId);
  const rubric = await repos.rubrics.findRubricById(rubricId);
  if (!rubric) {
    throw new DomainError('NOT_FOUND', '未找到评分体系');
  }

  await repos.runInTx(async (tx) => {
    await tx.rubrics.archiveRubric(rubricId);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'RUBRIC_ARCHIVED',
      targetType: 'RUBRIC',
      targetId: rubricId,
      diffSnapshot: { code: rubric.code, version: rubric.version },
      clientIp: clientIp,
    });
  });

  const archived = await repos.rubrics.findRubricById(rubricId);
  return archived!;
}
