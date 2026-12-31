import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import { normalizeProjectSetInput } from '../../domain/src/research/actions.ts';
import type { UseCaseContext, ReqBody } from './context.ts';
import { copyTaskTree } from './tasks.ts';
import { dispatchTasksDiscarded } from './task-executors.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';

/**
 * 项目集是机构统一审批的一批项目，研发管理的工作对象；每个项目必属一个项目集，建立后不改。
 * 建立项目集时按当前模板复制任务树。项目集不设停用或归档；没有项目的项目集可以删除，任务树随之删除。
 */
export async function listProjectSets(ctx: UseCaseContext) {
  const projectSets = await ctx.repos.projectSets.listProjectSets();
  return { projectSets };
}

export async function createProjectSet(
  ctx: UseCaseContext,
  input: { body: ReqBody<'createProjectSet'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const body = input.body;
  const normalized = normalizeProjectSetInput(
    {
      code: body.code,
      name: body.name,
      description: body.description ?? null,
      sortOrder: body.sortOrder,
    },
    'create',
  );
  const code = normalized.code!;
  if (await repos.projectSets.findProjectSetByCode(code)) {
    throw new DomainError('VALIDATION_ERROR', `项目集编码「${code}」已存在`);
  }

  let sortOrder = normalized.sortOrder;
  if (sortOrder === undefined) {
    const all = await repos.projectSets.listProjectSets();
    sortOrder = all.reduce((acc, b) => Math.max(acc, b.sortOrder), 0) + 1;
  }

  const projectSetId = crypto.randomUUID();
  await repos.runInTx(async (tx) => {
    await tx.projectSets.createProjectSet({
      id: projectSetId,
      code,
      name: normalized.name!,
      description: normalized.description ?? null,
      sortOrder,
    });
    // 建立项目集时按当前模板复制任务树
    const plan = await copyTaskTree(tx, projectSetId, actor.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'PROJECT_SET_CREATED',
      targetType: 'PROJECT_SET',
      targetId: projectSetId,
      diffSnapshot: {
        code,
        name: normalized.name,
        taskCount: plan.tasks.length,
        reviewCount: plan.reviews.length,
      },
      clientIp,
    });
  });

  return (await repos.projectSets.findProjectSetById(projectSetId))!;
}

/** 修改项目集名称、说明或排序。编码不可改。 */
export async function updateProjectSet(
  ctx: UseCaseContext,
  input: { projectSetId: string; body: ReqBody<'updateProjectSet'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const projectSetId = String(input.projectSetId);
  const existing = await repos.projectSets.findProjectSetById(projectSetId);
  if (!existing) {
    throw new DomainError('NOT_FOUND', '项目集不存在');
  }
  const body = input.body;
  const patch = normalizeProjectSetInput(
    { name: body.name, description: body.description, sortOrder: body.sortOrder },
    'update',
  );

  await repos.runInTx(async (tx) => {
    await tx.projectSets.updateProjectSet(projectSetId, patch);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'PROJECT_SET_UPDATED',
      targetType: 'PROJECT_SET',
      targetId: projectSetId,
      diffSnapshot: { before: { name: existing.name }, patch },
      clientIp,
    });
  });

  return (await repos.projectSets.findProjectSetById(projectSetId))!;
}

/** 删除项目集：只允许删除没有项目的项目集，避免项目悄悄失去项目集。 */
export async function deleteProjectSet(ctx: UseCaseContext, input: { projectSetId: string }) {
  const { repos, actor, traceId, clientIp } = ctx;
  const projectSetId = String(input.projectSetId);
  const all = await repos.projectSets.listProjectSets();
  const existing = all.find((b) => b.id === projectSetId);
  if (!existing) {
    throw new DomainError('NOT_FOUND', '项目集不存在');
  }
  if (existing.projectCount > 0) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      `项目集「${existing.name}」下还有 ${existing.projectCount} 个项目，请先把项目移出该项目集`,
    );
  }

  await repos.runInTx(async (tx) => {
    // 任务随项目集删除；执行器侧实体（如准备中的评审）先清理
    await dispatchTasksDiscarded(tx, await tx.tasks.listTasks(projectSetId));
    await tx.projectSets.deleteProjectSet(projectSetId);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'PROJECT_SET_DELETED',
      targetType: 'PROJECT_SET',
      targetId: projectSetId,
      diffSnapshot: { code: existing.code, name: existing.name },
      clientIp,
    });
  });

  return { deleted: true };
}
