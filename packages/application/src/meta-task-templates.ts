import { DomainError } from '../../domain/src/common/errors.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';
import {
  COMMON_FLOW_KINDS,
  normalizeMetaTaskTemplate,
  normalizePresetMetaTasks,
  type CommonFlowKind,
  type MetaTaskTemplate,
  type MetaTaskTemplateFields,
} from '../../domain/src/tasks/meta-task-templates.ts';
import type { ReqBody, UseCaseContext } from './context.ts';

/**
 * 元任务模板的维护（DOC-02 §8.1 editMetaTaskTemplate）。元任务模板是约定，以编码为标识；
 * 只停用、不删除，修改与停用只影响之后新建的任务，已建任务保存的是复制下来的元任务。
 * 任务模板里的预设元任务在任务模板中维护，评审共用的在通用流程中维护。
 */
export async function listMetaTaskTemplates(ctx: UseCaseContext) {
  return { metaTaskTemplates: await ctx.repos.metaTaskTemplates.listMetaTaskTemplates() };
}

/** 通用流程：一类任务共用的预设元任务（目前为评审），评审模板默认沿用。 */
export async function listCommonFlows(ctx: UseCaseContext) {
  return { commonFlows: await ctx.repos.commonFlows.listCommonFlows() };
}

/** 修改通用流程：整个列表一起保存，按评审的预设元任务校验；沿用它的评审模板随之改变。 */
export async function updateCommonFlow(
  ctx: UseCaseContext,
  input: { taskKind: string; body: ReqBody<'updateCommonFlow'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const taskKind = String(input.taskKind).toUpperCase();
  if (!(COMMON_FLOW_KINDS as readonly string[]).includes(taskKind)) {
    throw new DomainError('NOT_FOUND', '没有这种任务的通用流程');
  }
  const kind = taskKind as CommonFlowKind;
  const before = (await repos.commonFlows.listCommonFlows()).find((f) => f.taskKind === kind);
  const metaTasks = await repos.metaTaskTemplates.listMetaTaskTemplates();
  const after = normalizePresetMetaTasks(
    input.body.presetMetaTasks,
    kind,
    metaTasks,
    before?.presetMetaTasks,
  );

  await repos.runInTx(async (tx) => {
    await tx.commonFlows.saveCommonFlow(kind, after, actor.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'COMMON_FLOW_UPDATED',
      targetType: 'COMMON_FLOW',
      targetId: kind,
      diffSnapshot: { before: before?.presetMetaTasks ?? [], after },
      clientIp,
    });
  });

  return (await repos.commonFlows.listCommonFlows()).find((f) => f.taskKind === kind)!;
}

function fieldsOf(m: MetaTaskTemplate): MetaTaskTemplateFields {
  const { code: _code, createdAt: _c, updatedAt: _u, ...fields } = m;
  return fields;
}

export async function createMetaTaskTemplate(
  ctx: UseCaseContext,
  input: { body: ReqBody<'createMetaTaskTemplate'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const all = await repos.metaTaskTemplates.listMetaTaskTemplates();
  const { code, ...fields } = normalizeMetaTaskTemplate(input.body, all);

  await repos.runInTx(async (tx) => {
    await tx.metaTaskTemplates.createMetaTaskTemplate({ code, actorId: actor.id, ...fields });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'META_TASK_TEMPLATE_CREATED',
      targetType: 'META_TASK_TEMPLATE',
      targetId: code,
      diffSnapshot: { code, ...fields },
      clientIp,
    });
  });

  return (await repos.metaTaskTemplates.findMetaTaskTemplate(code))!;
}

/** 修改元任务模板：只覆盖提交了的项，再按整体校验；编码不可改。 */
export async function updateMetaTaskTemplate(
  ctx: UseCaseContext,
  input: { metaTaskCode: string; body: ReqBody<'updateMetaTaskTemplate'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const code = String(input.metaTaskCode).toUpperCase();
  const all = await repos.metaTaskTemplates.listMetaTaskTemplates();
  const existing = all.find((m) => m.code === code);
  if (!existing) {
    throw new DomainError('NOT_FOUND', '元任务不存在');
  }
  const { code: _same, ...after } = normalizeMetaTaskTemplate(input.body, all, existing);
  const before = fieldsOf(existing);

  await repos.runInTx(async (tx) => {
    await tx.metaTaskTemplates.updateMetaTaskTemplate(code, after, actor.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'META_TASK_TEMPLATE_UPDATED',
      targetType: 'META_TASK_TEMPLATE',
      targetId: code,
      diffSnapshot: { before, after },
      clientIp,
    });
  });

  return (await repos.metaTaskTemplates.findMetaTaskTemplate(code))!;
}
