import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import { actorRoleOf, can } from '../../domain/src/common/permissions.ts';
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
import { buildTaskBoard } from '../../domain/src/tasks/progress.ts';
import type { ReqBody, UseCaseContext } from './context.ts';
import { materialGaps } from './material-lists.ts';
import { joinProjectsToNewTasks, loadBoardInput } from './task-progress.ts';
import { createReviewsForTasks, deleteReviewsOfTasks, syncTaskToReview } from './task-reviews.ts';
import { requireSelectableReviewModel } from './review-rule.ts';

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

/** 复制模板的评价项到新创建的检查类任务 */
async function copyEvaluationItemsForTasks(
  tx: RepositoryBundle,
  tasks: ReadonlyArray<{ id: string; taskKind: string; templateCode: string }>,
): Promise<void> {
  const checkTasks = tasks.filter((t) => t.taskKind === 'CHECK');
  if (checkTasks.length === 0) return;
  const tplCodes = [...new Set(checkTasks.map((t) => t.templateCode))];
  const tplItems = await tx.checks.listEvaluationItemsByTemplates(tplCodes);
  if (tplItems.length === 0) return;
  const now = new Date().toISOString();
  const toCreate = [];
  for (const task of checkTasks) {
    const matched = tplItems.filter((e) => e.taskTemplateCode === task.templateCode);
    for (const e of matched) {
      toCreate.push({
        id: crypto.randomUUID(),
        taskTemplateCode: null,
        taskId: task.id,
        code: e.code,
        name: e.name,
        options: [...e.options],
        sortOrder: e.sortOrder,
        isActive: e.isActive,
        createdAt: now,
        updatedAt: now,
      });
    }
  }
  if (toCreate.length > 0) {
    await tx.checks.createEvaluationItems(toCreate);
  }
}

/**
 * 按当前模板为新建的项目集复制任务树，在调用方的事务里写入，评审任务同时建立评审；
 * 返回复制出的内容。
 */
export async function copyTaskTree(
  tx: RepositoryBundle,
  projectSetId: string,
  actorId: string,
): Promise<TaskTreePlan & { reviews: Array<{ taskId: string; reviewCode: string }> }> {
  const plan = planTaskTree(await loadTaskCatalog(tx), projectSetId, () => crypto.randomUUID());
  await tx.tasks.createTasks(plan, actorId);
  await copyEvaluationItemsForTasks(tx, plan.tasks);
  const reviews = await createReviewsForTasks(tx, plan.tasks, actorId);
  return { ...plan, reviews };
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

/**
 * 项目集的任务树：任务按上下级与次序排好，连同元任务、材料清单、各项目的任务项与完成记录，
 * 以及推出的状态与完成数。看不到全部项目的人只拿到本人所在项目的那部分。
 * 能调整元任务的人另外拿到启用的业务管理员，供设定通知范围。
 * 材料清单发布后其他人才看得到；已发布清单的齐缺按项目给出（缺的必需材料）。
 */
export async function listProjectSetTasks(ctx: UseCaseContext, input: { projectSetId: string }) {
  const projectSet = await requireProjectSet(ctx, input.projectSetId);
  const [board, materialLists, reviews] = await Promise.all([
    loadBoardInput(ctx.repos, projectSet.id),
    ctx.repos.tasks.listMaterialLists(projectSet.id),
    ctx.repos.reviews.listReviewsByProjectSet(projectSet.id),
  ]);
  const computed = buildTaskBoard(board);
  const seeAll = can(ctx.actor, 'PROJECT_VIEW_ALL');
  const mine = seeAll ? null : new Set(await ctx.repos.projects.listMemberProjectIds(ctx.actor.id));
  const visible = (projectId: string | null) => projectId === null || !mine || mine.has(projectId);
  const projects = board.projects.filter((p) => visible(p.id));
  const tasks = sortTaskTree(board.tasks);
  const canManage = can(ctx.actor, 'PROJECT_MANAGE');
  const lists = canManage ? materialLists : materialLists.filter((l) => l.status === 'PUBLISHED');
  const gaps = await materialGaps(ctx.repos, {
    tasks,
    lists,
    taskItems: board.taskItems,
    projectIds: projects.map((p) => p.id),
  });
  // 设定通知范围时可选的业务管理员，只给能调整元任务的人
  const admins = canManage
    ? (await ctx.repos.users.findUsersByIds(await ctx.repos.projects.listActiveBizAdminIds())).map(
        (u) => ({ id: u.id, displayName: u.displayName }),
      )
    : [];
  return {
    projectSet,
    admins,
    tasks,
    metaTasks: board.metaTasks,
    materialLists: lists,
    // 已发布清单的齐缺：任务 → 项目 → 缺的必需材料
    materialGaps: gaps,
    // 评审任务的评审
    reviews: Object.fromEntries(
      reviews.map((r) => [r.taskId!, { id: r.id, reviewCode: r.reviewCode, status: r.status }]),
    ) as Record<string, { id: string; reviewCode: string; status: string } | undefined>,
    projects: projects.map((p) => ({ id: p.id, projectCode: p.projectCode, name: p.name })),
    taskItems: board.taskItems.filter((r) => visible(r.projectId)),
    progress: board.progress.filter((p) => visible(p.projectId)),
    summaries: Object.fromEntries(tasks.map((t) => [t.id, computed.summary(t.id)])),
    projectStatuses: Object.fromEntries(
      tasks.map((t) => [
        t.id,
        Object.fromEntries(
          projects.flatMap((p) => {
            const st = computed.projectStatus(t.id, p.id);
            return st ? [[p.id, st]] : [];
          }),
        ),
      ]),
    ),
  };
}

/** 增加任务：按一个启用的模板复制，连同它的元任务与材料清单；评审任务同时建立评审。 */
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
    await copyEvaluationItemsForTasks(tx, plan.tasks);
    const reviews = await createReviewsForTasks(tx, plan.tasks, actor.id);
    await joinProjectsToNewTasks(tx, projectSet.id, plan.tasks, actor.id);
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
        ...(reviews.length > 0 ? { reviewCodes: reviews.map((r) => r.reviewCode) } : {}),
      },
      clientIp,
    });
  });

  return (await repos.tasks.findTask(task.id))!;
}

/**
 * 修改任务：名称、次序、必要性、前置任务；评审另有评审模型与评分模型。
 * 评审任务的名称、评审模型与评分模型同步到它的评审（评审模型与评分模型须在开评前改）。
 */
export async function updateTask(
  ctx: UseCaseContext,
  input: { projectSetId: string; taskId: string; body: ReqBody<'updateProjectSetTask'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const task = await requireTask(ctx, input.projectSetId, input.taskId);
  const all = await repos.tasks.listTasks(task.projectSetId);
  const patch = normalizeTaskEdit(task, input.body, all);
  if (patch.reviewModelId && patch.reviewModelId !== task.reviewModelId) {
    await requireSelectableReviewModel(repos, patch.reviewModelId);
  }
  if (patch.rubricId && !(await repos.rubrics.findRubricModel(patch.rubricId))) {
    throw new DomainError('VALIDATION_ERROR', '评分模型不存在');
  }
  const before = Object.fromEntries(
    Object.keys(patch).map((k) => [k, task[k as keyof typeof task]]),
  );

  await repos.runInTx(async (tx) => {
    await tx.tasks.updateTask(task.id, patch, actor.id);
    await syncTaskToReview(tx, task, patch, actor.id);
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
 * 一并删除，评审任务的评审（须筹备中）连同评审项一并删除，只留审计。须填写原因。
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
    const reviews = await deleteReviewsOfTasks(tx, doomed);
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
        ...(reviews.length > 0 ? { reviewCodes: reviews.map((r) => r.reviewCode) } : {}),
      },
      clientIp,
    });
  });

  return { discarded: doomed.length };
}
