import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import {
  assertBatchExists,
  normalizeProjectBatchInput,
} from '../../domain/src/research/actions.ts';
import type { UseCaseContext, ReqBody } from './context.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';

/**
 * 项目批次只是项目的一个属性，按批次查看就是项目的筛选子集。
 * 批次不设停用或归档；没有项目的批次可以删除。
 */
export async function listBatches(ctx: UseCaseContext) {
  const batches = await ctx.repos.batches.listBatches();
  return { batches };
}

export async function createBatch(ctx: UseCaseContext, input: { body: ReqBody<'createBatch'> }) {
  const { repos, actor, traceId, clientIp } = ctx;
  const body = input.body;
  const normalized = normalizeProjectBatchInput(
    {
      batchCode: body.batchCode,
      name: body.name,
      description: body.description ?? null,
      sortOrder: body.sortOrder,
    },
    'create',
  );
  const batchCode = normalized.batchCode!;
  if (await repos.batches.findBatchByCode(batchCode)) {
    throw new DomainError('VALIDATION_ERROR', `批次编码「${batchCode}」已存在`);
  }

  let sortOrder = normalized.sortOrder;
  if (sortOrder === undefined) {
    const all = await repos.batches.listBatches();
    sortOrder = all.reduce((acc, b) => Math.max(acc, b.sortOrder), 0) + 1;
  }

  const batchId = crypto.randomUUID();
  await repos.runInTx(async (tx) => {
    await tx.batches.createBatch({
      id: batchId,
      batchCode,
      name: normalized.name!,
      description: normalized.description ?? null,
      sortOrder,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'BATCH_CREATED',
      targetType: 'PROJECT_BATCH',
      targetId: batchId,
      diffSnapshot: { batchCode, name: normalized.name },
      clientIp,
    });
  });

  return (await repos.batches.findBatchById(batchId))!;
}

/** 修改批次名称、说明或排序。编码不可改。 */
export async function updateBatch(
  ctx: UseCaseContext,
  input: { batchId: string; body: ReqBody<'updateBatch'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const batchId = String(input.batchId);
  const existing = await repos.batches.findBatchById(batchId);
  if (!existing) {
    throw new DomainError('NOT_FOUND', '项目批次不存在');
  }
  const body = input.body;
  const patch = normalizeProjectBatchInput(
    { name: body.name, description: body.description, sortOrder: body.sortOrder },
    'update',
  );

  await repos.runInTx(async (tx) => {
    await tx.batches.updateBatch(batchId, patch);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'BATCH_UPDATED',
      targetType: 'PROJECT_BATCH',
      targetId: batchId,
      diffSnapshot: { before: { name: existing.name }, patch },
      clientIp,
    });
  });

  return (await repos.batches.findBatchById(batchId))!;
}

/** 删除批次：只允许删除没有项目的批次，避免项目悄悄失去批次。 */
export async function deleteBatch(ctx: UseCaseContext, input: { batchId: string }) {
  const { repos, actor, traceId, clientIp } = ctx;
  const batchId = String(input.batchId);
  const all = await repos.batches.listBatches();
  const existing = all.find((b) => b.id === batchId);
  if (!existing) {
    throw new DomainError('NOT_FOUND', '项目批次不存在');
  }
  if (existing.projectCount > 0) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      `批次「${existing.name}」下还有 ${existing.projectCount} 个项目，请先把项目移出该批次`,
    );
  }

  await repos.runInTx(async (tx) => {
    await tx.batches.deleteBatch(batchId);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'BATCH_DELETED',
      targetType: 'PROJECT_BATCH',
      targetId: batchId,
      diffSnapshot: { batchCode: existing.batchCode, name: existing.name },
      clientIp,
    });
  });

  return { deleted: true };
}

/** 批量设置项目批次（在项目列表里勾选后操作）；batchId 为 null 表示移出批次。 */
export async function setProjectsBatch(
  ctx: UseCaseContext,
  input: { body: ReqBody<'setProjectsBatch'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const projectIds = [...new Set(input.body.projectIds.map((x) => String(x).trim()))].filter(
    Boolean,
  );
  if (projectIds.length === 0) {
    throw new DomainError('VALIDATION_ERROR', '至少选择一个项目');
  }
  const batchId = input.body.batchId
    ? assertBatchExists(await repos.batches.findBatchById(input.body.batchId)).id
    : null;

  for (const id of projectIds) {
    if (!(await repos.projects.findProjectById(id))) {
      throw new DomainError('NOT_FOUND', `项目不存在：${id}`);
    }
  }

  await repos.runInTx(async (tx) => {
    await tx.batches.setProjectsBatch(projectIds, batchId);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'PROJECTS_BATCH_SET',
      targetType: 'PROJECT_BATCH',
      targetId: batchId ?? '-',
      diffSnapshot: { projectIds, batchId },
      clientIp,
    });
  });

  return { updated: projectIds.length, batchId };
}
