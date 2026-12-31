/**
 * 评价项维护用例（DOC-02 §4.4）：支持在任务模板上维护（创建项目集时复制）以及在具体检查任务上维护。
 */
import crypto from 'node:crypto';
import { normalizeEvaluationItem } from '../../../domain/src/check/rules.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import { actorRoleOf, can } from '../../../domain/src/common/permissions.ts';
import type { CheckUseCaseContext } from '../context.ts';

function assertPerm(
  ctx: CheckUseCaseContext,
  cap: 'TEMPLATE_MANAGE' | 'PROJECT_MANAGE',
  action: string,
) {
  if (!can(ctx.actor, cap)) {
    throw new DomainError('FORBIDDEN_ROLE', `当前账号无权${action}`, 403);
  }
}

export interface EvaluationItemInput {
  code: string;
  name: string;
  options: string[];
  sortOrder?: number;
  isActive?: boolean;
}

export interface EvaluationItemPatchInput {
  name?: string;
  options?: string[];
  sortOrder?: number;
  isActive?: boolean;
}

export async function listTemplateEvaluationItems(
  ctx: CheckUseCaseContext,
  input: { templateCode: string },
) {
  const code = String(input.templateCode).trim().toUpperCase();
  const tpl = await ctx.repos.taskTemplates.findTaskTemplate(code);
  if (!tpl) throw new DomainError('NOT_FOUND', '任务模板不存在');
  const items = await ctx.repos.checks.listEvaluationItemsByTemplate(code);
  return { templateCode: code, items };
}

export async function createTemplateEvaluationItem(
  ctx: CheckUseCaseContext,
  input: { templateCode: string; body: EvaluationItemInput },
) {
  assertPerm(ctx, 'TEMPLATE_MANAGE', '维护评价项');
  const templateCode = String(input.templateCode).trim().toUpperCase();
  const tpl = await ctx.repos.taskTemplates.findTaskTemplate(templateCode);
  if (!tpl) throw new DomainError('NOT_FOUND', '任务模板不存在');
  if (tpl.taskKind !== 'CHECK') {
    throw new DomainError('VALIDATION_ERROR', '只有检查类任务模板才能维护评价项');
  }
  const normalized = normalizeEvaluationItem(input.body);
  const existing = await ctx.repos.checks.listEvaluationItemsByTemplate(templateCode);
  if (existing.some((e) => e.code === normalized.code)) {
    throw new DomainError('VALIDATION_ERROR', `评价项编码「${normalized.code}」已存在`);
  }
  const now = new Date().toISOString();
  const item = {
    id: crypto.randomUUID(),
    taskTemplateCode: templateCode,
    taskId: null,
    ...normalized,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.repos.runInTx(async (tx) => {
    await tx.checks.createEvaluationItem(item);
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'EVALUATION_ITEM_CREATED',
      targetType: 'EVALUATION_ITEM',
      targetId: item.id,
      diffSnapshot: { templateCode, code: item.code, name: item.name, options: item.options },
      clientIp: ctx.clientIp,
    });
  });
  return { item };
}

export async function listTaskEvaluationItems(ctx: CheckUseCaseContext, input: { taskId: string }) {
  const taskId = String(input.taskId);
  const task = await ctx.repos.tasks.findTask(taskId);
  if (!task) throw new DomainError('NOT_FOUND', '任务不存在');
  const items = await ctx.repos.checks.listEvaluationItemsByTask(taskId);
  return { taskId, items };
}

export async function createTaskEvaluationItem(
  ctx: CheckUseCaseContext,
  input: { taskId: string; body: EvaluationItemInput },
) {
  assertPerm(ctx, 'PROJECT_MANAGE', '维护任务评价项');
  const taskId = String(input.taskId);
  const task = await ctx.repos.tasks.findTask(taskId);
  if (!task) throw new DomainError('NOT_FOUND', '任务不存在');
  if (task.taskKind !== 'CHECK') {
    throw new DomainError('VALIDATION_ERROR', '只有检查类任务才能维护评价项');
  }
  const normalized = normalizeEvaluationItem(input.body);
  const existing = await ctx.repos.checks.listEvaluationItemsByTask(taskId);
  if (existing.some((e) => e.code === normalized.code)) {
    throw new DomainError('VALIDATION_ERROR', `评价项编码「${normalized.code}」已存在`);
  }
  const now = new Date().toISOString();
  const item = {
    id: crypto.randomUUID(),
    taskTemplateCode: null,
    taskId,
    ...normalized,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.repos.runInTx(async (tx) => {
    await tx.checks.createEvaluationItem(item);
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'EVALUATION_ITEM_CREATED',
      targetType: 'EVALUATION_ITEM',
      targetId: item.id,
      diffSnapshot: { taskId, code: item.code, name: item.name, options: item.options },
      clientIp: ctx.clientIp,
    });
  });
  return { item };
}

export async function updateEvaluationItem(
  ctx: CheckUseCaseContext,
  input: { itemId: string; body: EvaluationItemPatchInput },
) {
  const existing = await ctx.repos.checks.findEvaluationItem(String(input.itemId));
  if (!existing) throw new DomainError('NOT_FOUND', '评价项不存在');
  if (existing.taskTemplateCode) {
    assertPerm(ctx, 'TEMPLATE_MANAGE', '维护模板评价项');
  } else {
    assertPerm(ctx, 'PROJECT_MANAGE', '维护任务评价项');
  }
  const normalized = normalizeEvaluationItem({
    code: existing.code,
    name: input.body.name ?? existing.name,
    options: input.body.options ?? existing.options,
    sortOrder: input.body.sortOrder ?? existing.sortOrder,
    isActive: input.body.isActive ?? existing.isActive,
  });
  await ctx.repos.runInTx(async (tx) => {
    await tx.checks.updateEvaluationItem(existing.id, {
      name: normalized.name,
      options: normalized.options,
      sortOrder: normalized.sortOrder,
      isActive: normalized.isActive,
    });
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'EVALUATION_ITEM_UPDATED',
      targetType: 'EVALUATION_ITEM',
      targetId: existing.id,
      diffSnapshot: {
        name: normalized.name,
        options: normalized.options,
        isActive: normalized.isActive,
      },
      clientIp: ctx.clientIp,
    });
  });
  const updated = await ctx.repos.checks.findEvaluationItem(existing.id);
  return { item: updated! };
}

export async function deleteEvaluationItem(ctx: CheckUseCaseContext, input: { itemId: string }) {
  const existing = await ctx.repos.checks.findEvaluationItem(String(input.itemId));
  if (!existing) throw new DomainError('NOT_FOUND', '评价项不存在');
  if (existing.taskTemplateCode) {
    assertPerm(ctx, 'TEMPLATE_MANAGE', '删除模板评价项');
  } else {
    assertPerm(ctx, 'PROJECT_MANAGE', '删除任务评价项');
  }
  await ctx.repos.runInTx(async (tx) => {
    await tx.checks.deleteEvaluationItem(existing.id);
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'EVALUATION_ITEM_DELETED',
      targetType: 'EVALUATION_ITEM',
      targetId: existing.id,
      diffSnapshot: { code: existing.code, name: existing.name },
      clientIp: ctx.clientIp,
    });
  });
  return { deleted: true };
}
