import { DomainError } from '../../domain/src/common/errors.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';
import {
  normalizeTaskTemplate,
  sortTemplateTree,
  type TaskTemplate,
  type TaskTemplateFields,
} from '../../domain/src/tasks/task-templates.ts';
import type { ReqBody, UseCaseContext } from './context.ts';

/**
 * 任务模板的维护（DOC-02 §8.1 editTaskTemplate）。模板按上下级组成研发管理的任务层次，
 * 修改只影响之后新建的项目集；只停用、不删除；研发管理与五个环节的种类与上级固定。
 */
export async function listTaskTemplates(ctx: UseCaseContext) {
  const taskTemplates = sortTemplateTree(await ctx.repos.taskTemplates.listTaskTemplates());
  return { taskTemplates };
}

/**
 * 默认评审模型须存在且启用，默认评分模型须存在；默认材料集须存在，新选的须启用
 * （原来就选着、后来停用的可以保留）。
 */
async function assertDefaultsExist(
  ctx: UseCaseContext,
  t: TaskTemplateFields,
  before?: TaskTemplateFields,
) {
  if (t.defaultReviewModelId) {
    const model = await ctx.repos.reviewModels.findReviewModelById(t.defaultReviewModelId);
    if (!model) throw new DomainError('VALIDATION_ERROR', '默认评审模型不存在');
    if (!model.isActive) {
      throw new DomainError('VALIDATION_ERROR', `评审模型「${model.name}」已停用，不能设为默认`);
    }
  }
  if (t.defaultRubricId && !(await ctx.repos.rubrics.findRubricModel(t.defaultRubricId))) {
    throw new DomainError('VALIDATION_ERROR', '默认评分模型不存在');
  }
  if (t.defaultMaterialSetCode) {
    const set = await ctx.repos.materialSets.findMaterialSet(t.defaultMaterialSetCode);
    if (!set) throw new DomainError('VALIDATION_ERROR', '默认材料集不存在');
    if (!set.isActive && before?.defaultMaterialSetCode !== set.code) {
      throw new DomainError('VALIDATION_ERROR', `材料集「${set.name}」已停用，不能设为默认`);
    }
  }
}

function fieldsOf(t: TaskTemplate): TaskTemplateFields {
  const { code: _code, createdAt: _c, updatedAt: _u, ...fields } = t;
  return fields;
}

export async function createTaskTemplate(
  ctx: UseCaseContext,
  input: { body: ReqBody<'createTaskTemplate'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const all = await repos.taskTemplates.listTaskTemplates();
  const metaTasks = await repos.metaTaskTemplates.listMetaTaskTemplates();
  const { code, ...fields } = normalizeTaskTemplate(input.body, all, undefined, metaTasks);
  await assertDefaultsExist(ctx, fields);

  await repos.runInTx(async (tx) => {
    await tx.taskTemplates.createTaskTemplate({ code, actorId: actor.id, ...fields });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'TASK_TEMPLATE_CREATED',
      targetType: 'TASK_TEMPLATE',
      targetId: code,
      diffSnapshot: { code, ...fields },
      clientIp,
    });
  });

  return (await repos.taskTemplates.findTaskTemplate(code))!;
}

/** 修改任务模板：只覆盖提交了的项，再按整体校验；编码不可改。 */
export async function updateTaskTemplate(
  ctx: UseCaseContext,
  input: { templateCode: string; body: ReqBody<'updateTaskTemplate'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const code = String(input.templateCode).toUpperCase();
  const all = await repos.taskTemplates.listTaskTemplates();
  const existing = all.find((t) => t.code === code);
  if (!existing) {
    throw new DomainError('NOT_FOUND', '任务模板不存在');
  }
  const metaTasks = await repos.metaTaskTemplates.listMetaTaskTemplates();
  const { code: _same, ...after } = normalizeTaskTemplate(input.body, all, existing, metaTasks);
  const before = fieldsOf(existing);
  await assertDefaultsExist(ctx, after, before);

  await repos.runInTx(async (tx) => {
    await tx.taskTemplates.updateTaskTemplate(code, after, actor.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'TASK_TEMPLATE_UPDATED',
      targetType: 'TASK_TEMPLATE',
      targetId: code,
      diffSnapshot: { before, after },
      clientIp,
    });
  });

  return (await repos.taskTemplates.findTaskTemplate(code))!;
}
