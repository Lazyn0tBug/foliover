import { DomainError } from '../../domain/src/common/errors.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';
import {
  normalizeMetaTaskTemplate,
  type MetaTaskTemplate,
  type MetaTaskTemplateFields,
} from '../../domain/src/tasks/meta-task-templates.ts';
import type { ReqBody, UseCaseContext } from './context.ts';

/**
 * 元任务模板的维护（DOC-02 §8.1 editMetaTaskTemplate）。元任务模板是约定，以编码为标识；
 * 只停用、不删除，修改只影响之后新建的任务。任务模板里的预设元任务在任务模板中维护。
 */
export async function listMetaTaskTemplates(ctx: UseCaseContext) {
  return { metaTaskTemplates: await ctx.repos.metaTaskTemplates.listMetaTaskTemplates() };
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
