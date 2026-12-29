import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import {
  assertDiscardable,
  normalizeTaskEdit,
  planAddedTask,
  planTaskTree,
  sortTaskTree,
  type TaskCatalog,
  type TaskTreePlan,
} from '../../domain/src/tasks/tasks.ts';
import type { ReqBody, UseCaseContext } from './context.ts';

/**
 * 项目集的任务树（DOC-02 §8.2）：创建项目集时按当时的模板复制，之后增加、修改、废弃。
 * 复制后与模板无关，模板的修改只影响之后新建的项目集与之后增加的任务。
 */

/** 复制任务要用到的模板与目录 */
export async function loadTaskCatalog(repos: RepositoryBundle): Promise<TaskCatalog> {
  const [templates, flows, metaTemplates, materialSets, materialKinds] = await Promise.all([
    repos.taskTemplates.listTaskTemplates(),
    repos.commonFlows.listCommonFlows(),
    repos.metaTaskTemplates.listMetaTaskTemplates(),
    repos.materialSets.listMaterialSets(),
    repos.materialKinds.listMaterialKinds(),
  ]);
  return { templates, flows, metaTemplates, materialSets, materialKinds };
}

/** 按当前模板为新建的项目集复制任务树，在调用方的事务里写入；返回复制出的内容。 */
export async function copyTaskTree(
  tx: RepositoryBundle,
  projectSetId: string,
  actorId: string | null,
): Promise<TaskTreePlan> {
  const plan = planTaskTree(await loadTaskCatalog(tx), projectSetId, () => crypto.randomUUID());
  await tx.tasks.createTasks(plan, actorId);
  return plan;
}

async function requireProjectSet(ctx: UseCaseContext, projectSetId: string) {
  const set = await ctx.repos.projectSets.findProjectSetById(projectSetId);
  if (!set) throw new DomainError('NOT_FOUND', '项目集不存在');
  return set;
}

async function requireTask(ctx: UseCaseContext, projectSetId: string, taskId: string) {
  const task = await ctx.repos.tasks.findTask(taskId);
  if (!task || task.projectSetId !== projectSetId) {
    throw new DomainError('NOT_FOUND', '任务不存在');
  }
  return task;
}

/** 项目集的任务树：任务按上下级与次序排好，连同元任务与材料清单。 */
export async function listProjectSetTasks(ctx: UseCaseContext, input: { projectSetId: string }) {
  const projectSet = await requireProjectSet(ctx, input.projectSetId);
  const [tasks, metaTasks, materialLists] = await Promise.all([
    ctx.repos.tasks.listTasks(projectSet.id),
    ctx.repos.tasks.listMetaTasks(projectSet.id),
    ctx.repos.tasks.listMaterialLists(projectSet.id),
  ]);
  return { projectSet, tasks: sortTaskTree(tasks), metaTasks, materialLists };
}

/** 增加任务：按一个启用的模板复制，连同它的元任务与材料清单。 */
export async function addTask(
  ctx: UseCaseContext,
  input: { projectSetId: string; body: ReqBody<'addProjectSetTask'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const projectSet = await requireProjectSet(ctx, input.projectSetId);
  const existing = await repos.tasks.listTasks(projectSet.id);
  const plan = planAddedTask(
    await loadTaskCatalog(repos),
    existing,
    {
      projectSetId: projectSet.id,
      templateCode: String(input.body.templateCode).toUpperCase(),
      parentId: input.body.parentId ?? null,
      name: input.body.name ?? undefined,
    },
    () => crypto.randomUUID(),
  );
  const task = plan.tasks[0]!;

  await repos.runInTx(async (tx) => {
    await tx.tasks.createTasks(plan, actor.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'PROJECT_SET_TASK_ADDED',
      targetType: 'PROJECT_SET_TASK',
      targetId: task.id,
      diffSnapshot: {
        projectSetId: projectSet.id,
        templateCode: task.templateCode,
        name: task.name,
        parentId: task.parentId,
        metaTaskCount: plan.metaTasks.length,
      },
      clientIp,
    });
  });

  return (await repos.tasks.findTask(task.id))!;
}

/** 修改任务：名称、次序、必要性、前置任务；评审另有评审模型与评分模型。 */
export async function updateTask(
  ctx: UseCaseContext,
  input: { projectSetId: string; taskId: string; body: ReqBody<'updateProjectSetTask'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const task = await requireTask(ctx, input.projectSetId, input.taskId);
  const all = await repos.tasks.listTasks(task.projectSetId);
  const patch = normalizeTaskEdit(task, input.body, all);
  if (patch.reviewModelId && patch.reviewModelId !== task.reviewModelId) {
    const model = await repos.reviewModels.findReviewModelById(patch.reviewModelId);
    if (!model) throw new DomainError('VALIDATION_ERROR', '评审模型不存在');
    if (!model.isActive) {
      throw new DomainError('VALIDATION_ERROR', `评审模型「${model.name}」已停用`);
    }
  }
  if (patch.rubricId && !(await repos.rubrics.findRubricModel(patch.rubricId))) {
    throw new DomainError('VALIDATION_ERROR', '评分模型不存在');
  }
  const before = Object.fromEntries(
    Object.keys(patch).map((k) => [k, task[k as keyof typeof task]]),
  );

  await repos.runInTx(async (tx) => {
    await tx.tasks.updateTask(task.id, patch, actor.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'PROJECT_SET_TASK_UPDATED',
      targetType: 'PROJECT_SET_TASK',
      targetId: task.id,
      diffSnapshot: { before, after: patch },
      clientIp,
    });
  });

  return (await repos.tasks.findTask(task.id))!;
}

/**
 * 废弃任务：不是必要的、还没有开始，也不是别的任务的前置任务或结束点；下级任务、元任务与材料清单
 * 一并删除，只留审计。须填写原因。
 */
export async function discardTask(
  ctx: UseCaseContext,
  input: { projectSetId: string; taskId: string; body: ReqBody<'discardProjectSetTask'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const task = await requireTask(ctx, input.projectSetId, input.taskId);
  const reason = String(input.body.reason ?? '').trim();
  if (!reason) throw new DomainError('VALIDATION_ERROR', '请填写废弃的原因');
  const all = await repos.tasks.listTasks(task.projectSetId);
  const ids = assertDiscardable(task, all);
  const doomed = sortTaskTree(all.filter((t) => ids.has(t.id)));

  await repos.runInTx(async (tx) => {
    await tx.tasks.deleteTasks(doomed.map((t) => t.id));
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'PROJECT_SET_TASK_DISCARDED',
      targetType: 'PROJECT_SET_TASK',
      targetId: task.id,
      reason,
      diffSnapshot: {
        projectSetId: task.projectSetId,
        tasks: doomed.map((t) => ({ id: t.id, name: t.name, templateCode: t.templateCode })),
      },
      clientIp,
    });
  });

  return { discarded: doomed.length };
}
