import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import { actorRoleOf, can } from '../../domain/src/common/permissions.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import type { SkeletonProject } from '../../domain/src/research/types.ts';
import {
  assertMetaTaskDeletable,
  normalizeMetaTaskEdit,
  planMetaTask,
} from '../../domain/src/tasks/meta-tasks.ts';
import {
  assertCanCompleteMetaTask,
  assertCanCompleteTaskItem,
  assertCanRemoveProject,
  assertCanRestoreProject,
  assertCanUndoMetaTask,
  assertCanUndoTaskItem,
  isContainerTask,
  isPerProjectMetaTask,
  shouldClearStart,
  tasksToJoin,
  type TaskBoardInput,
} from '../../domain/src/tasks/progress.ts';
import { deriveReviewProgress } from '../../domain/src/tasks/review-progress.ts';
import type { MetaTask, Task } from '../../domain/src/tasks/tasks.ts';
import type { ReqBody, UseCaseContext } from './context.ts';
import { afterUndoMaterialRole, checkMaterialRoleBeforeComplete } from './material-lists.ts';
import { notify } from './task-notify.ts';
import { dispatchProjectJoined, dispatchProjectRemoved } from './task-executors.ts';
import { loadReviewFacts } from './task-reviews.ts';

/**
 * 任务按项目拆分后的执行（DOC-02 §8.2）：元任务的调整、完成与撤回，任务项的完成、撤回、
 * 移出与放回。状态一律由记录推出；完成、移出与放回后按元任务上设定的范围发站内通知（task-notify.ts），
 * 我的待办见 task-todos.ts。
 */

export type BoardInput = TaskBoardInput & {
  projects: SkeletonProject[];
  /** 评审任务的评审事实与分派的专家 */
  reviewFacts: Awaited<ReturnType<typeof loadReviewFacts>>;
};

/**
 * 读出一个项目集的任务、元任务、任务项与完成记录；评审任务里专家与系统的元任务，
 * 完成情况由评审推出，并进完成记录（标为推出）。
 */
export async function loadBoardInput(
  repos: RepositoryBundle,
  projectSetId: string,
): Promise<BoardInput> {
  const [tasks, metaTasks, taskItems, stored, projectItems, reviewFacts] = await Promise.all([
    repos.tasks.listTasks(projectSetId),
    repos.tasks.listMetaTasks(projectSetId),
    repos.tasks.listTaskItems(projectSetId),
    repos.tasks.listMetaTaskProgress(projectSetId),
    repos.projects.listProjects({ projectSetId }),
    loadReviewFacts(repos, projectSetId),
  ]);
  const projects = projectItems.map((p) => p.project);
  const factsByTask = new Map(reviewFacts.map((f) => [f.taskId, f]));
  const derived = tasks
    .filter((t) => t.taskKind === 'REVIEW')
    .flatMap((task) =>
      deriveReviewProgress({
        task,
        metaTasks,
        facts: factsByTask.get(task.id),
        activeProjectIds: taskItems
          .filter((r) => r.taskId === task.id && !r.removedAt)
          .map((r) => r.projectId),
      }),
    );
  return {
    tasks,
    metaTasks,
    taskItems,
    progress: [...stored, ...derived],
    projectIds: projects.map((p) => p.id),
    projects,
    reviewFacts,
  };
}

/** 项目加入任务后，评审任务的评审随之加评审项 */
async function joinReviews(
  tx: RepositoryBundle,
  pairs: ReadonlyArray<{ task: Pick<Task, 'id' | 'taskKind'>; projectIds: string[] }>,
  actorId: string,
) {
  for (const { task, projectIds } of pairs) {
    await dispatchProjectJoined(tx, task, projectIds, actorId);
  }
}

/** 新建任务后，把项目集里的项目加进去（研发管理与环节除外）；已登记研发中止或未立项的项目不再加入 */
export async function joinProjectsToNewTasks(
  tx: RepositoryBundle,
  projectSetId: string,
  tasks: readonly Pick<Task, 'id' | 'taskKind'>[],
  actorId: string,
) {
  const all = await tx.projects.listProjects({ projectSetId });
  const ids = all.map((p) => p.project.id);
  const [terminatedList, initiationStates] = await Promise.all([
    tx.taskConclusions.listTerminatedProjectIds(ids),
    tx.taskConclusions.listProjectInitiationStates(ids),
  ]);
  const excluded = new Set(terminatedList);
  for (const s of initiationStates) {
    if (s.initiation === 'NOT_INITIATED' || s.initiationTerminated) excluded.add(s.projectId);
  }
  const projects = all.filter((p) => !excluded.has(p.project.id));
  const leaves = tasks.filter((t) => !isContainerTask(t));
  await tx.tasks.addTaskItems(
    leaves.flatMap((t) => projects.map((p) => ({ taskId: t.id, projectId: p.project.id }))),
  );
  await joinReviews(
    tx,
    leaves.map((task) => ({ task, projectIds: projects.map((p) => p.project.id) })),
    actorId,
  );
}

/** 新加入项目集的项目，加入还没有完成的任务 */
export async function joinNewProjectToTasks(
  tx: RepositoryBundle,
  projectSetId: string,
  projectId: string,
  actorId: string,
) {
  const input = await loadBoardInput(tx, projectSetId);
  const join = tasksToJoin({
    ...input,
    projectIds: input.projectIds.filter((id) => id !== projectId),
  });
  await tx.tasks.addTaskItems(join.map((t) => ({ taskId: t.id, projectId })));
  await joinReviews(
    tx,
    join.map((task) => ({ task, projectIds: [projectId] })),
    actorId,
  );
}

function forbidden(message: string): never {
  throw new DomainError('FORBIDDEN_ROLE', message);
}

async function requireTaskInSet(repos: RepositoryBundle, projectSetId: string, taskId: string) {
  const task = await repos.tasks.findTask(taskId);
  if (!task || task.projectSetId !== projectSetId) throw new DomainError('NOT_FOUND', '任务不存在');
  return task;
}

function requireMeta(input: TaskBoardInput, taskId: string, metaTaskId: string): MetaTask {
  const meta = input.metaTasks.find((m) => m.id === metaTaskId && m.taskId === taskId);
  if (!meta) throw new DomainError('NOT_FOUND', '元任务不存在');
  return meta;
}

const nowIso = () => new Date().toISOString();

async function audit(
  tx: RepositoryBundle,
  ctx: UseCaseContext,
  action: string,
  targetType: 'META_TASK' | 'TASK_ITEM',
  targetId: string,
  diffSnapshot: Record<string, unknown>,
  reason?: string,
) {
  await tx.audit.recordAuditLog({
    traceId: ctx.traceId,
    actorId: ctx.actor.id,
    actorRole: actorRoleOf(ctx.actor),
    action,
    targetType,
    targetId,
    reason,
    diffSnapshot,
    clientIp: ctx.clientIp,
  });
}

// ---------- 元任务的调整 ----------

/** 增加元任务：从启用的元任务模板复制，或临时写一项；任务开始后也可以增加。 */
export async function addMetaTask(
  ctx: UseCaseContext,
  input: { projectSetId: string; taskId: string; body: ReqBody<'addMetaTask'> },
) {
  const { repos } = ctx;
  const task = await requireTaskInSet(repos, input.projectSetId, input.taskId);
  const [existing, templates] = await Promise.all([
    repos.tasks.listMetaTasks(task.projectSetId),
    repos.metaTaskTemplates.listMetaTaskTemplates(),
  ]);
  const meta = planMetaTask(task, existing, input.body, templates, () => crypto.randomUUID());
  await assertAdminsExist(repos, meta.notifyAdminIds);
  await repos.runInTx(async (tx) => {
    await tx.tasks.createMetaTask(meta);
    await audit(tx, ctx, 'META_TASK_ADDED', 'META_TASK', meta.id, {
      taskId: task.id,
      templateCode: meta.templateCode,
      name: meta.name,
      actor: meta.actor,
    });
  });
  return meta;
}

async function assertAdminsExist(repos: RepositoryBundle, ids: readonly string[]) {
  if (ids.length === 0) return;
  const admins = new Set(await repos.projects.listActiveBizAdminIds());
  if (ids.some((id) => !admins.has(id))) {
    throw new DomainError('VALIDATION_ERROR', '指定通知的人须为启用的业务管理员');
  }
}

/** 修改元任务：没有完成记录才能改（必要性随时可改）。 */
export async function updateMetaTask(
  ctx: UseCaseContext,
  input: {
    projectSetId: string;
    taskId: string;
    metaTaskId: string;
    body: ReqBody<'updateMetaTask'>;
  },
) {
  const { repos } = ctx;
  const task = await requireTaskInSet(repos, input.projectSetId, input.taskId);
  const board = await loadBoardInput(repos, task.projectSetId);
  const meta = requireMeta(board, task.id, input.metaTaskId);
  const patch = normalizeMetaTaskEdit(task, meta, input.body, board.progress);
  if (patch.notifyAdminIds) await assertAdminsExist(repos, patch.notifyAdminIds);
  if (Object.keys(patch).length > 0) {
    await repos.runInTx(async (tx) => {
      await tx.tasks.updateMetaTask(meta.id, patch);
      const before = Object.fromEntries(
        Object.keys(patch).map((k) => [k, meta[k as keyof MetaTask]]),
      );
      await audit(tx, ctx, 'META_TASK_UPDATED', 'META_TASK', meta.id, {
        taskId: task.id,
        before,
        after: patch,
      });
    });
  }
  return { ...meta, ...patch };
}

/** 删除元任务：不是必要的，也没有完成记录。 */
export async function deleteMetaTask(
  ctx: UseCaseContext,
  input: { projectSetId: string; taskId: string; metaTaskId: string },
) {
  const { repos } = ctx;
  const task = await requireTaskInSet(repos, input.projectSetId, input.taskId);
  const board = await loadBoardInput(repos, task.projectSetId);
  const meta = requireMeta(board, task.id, input.metaTaskId);
  assertMetaTaskDeletable(meta, board.progress);
  await repos.runInTx(async (tx) => {
    await tx.tasks.deleteMetaTask(meta.id);
    await audit(tx, ctx, 'META_TASK_DELETED', 'META_TASK', meta.id, {
      taskId: task.id,
      name: meta.name,
      templateCode: meta.templateCode,
    });
  });
  return { deleted: true };
}

// ---------- 元任务的完成与撤回 ----------

/**
 * 完成元任务：业务管理员的由能派发任务的人办；项目人员的由本项目的人员办，业务管理员也可代办。
 * 完成第一项即任务开始。办理「发布材料清单」即发布清单；完成「按材料清单提交」前检查本项目的材料。
 */
export async function completeMetaTask(
  ctx: UseCaseContext,
  input: {
    projectSetId: string;
    taskId: string;
    metaTaskId: string;
    body: ReqBody<'completeMetaTask'>;
  },
) {
  const { repos, actor } = ctx;
  const task = await requireTaskInSet(repos, input.projectSetId, input.taskId);
  const before = await loadBoardInput(repos, task.projectSetId);
  const meta = requireMeta(before, task.id, input.metaTaskId);
  const projectId = isPerProjectMetaTask(meta) ? input.body.projectId || null : null;
  const note = input.body.note?.trim() || null;
  const isAdmin = can(actor, 'TASK_MANAGE');
  if (meta.actor === 'BIZ_ADMIN' && !isAdmin) forbidden('业务管理员的元任务由业务管理员办理');
  if (meta.actor === 'PROJECT_MEMBER' && !isAdmin) {
    const mine = projectId
      ? await repos.projects.getProjectMemberRole(projectId, actor.id)
      : undefined;
    if (!mine) forbidden('只能办理本人所在项目的元任务');
  }
  assertCanCompleteMetaTask(before, task, meta, projectId, note);
  const afterMaterial = await checkMaterialRoleBeforeComplete(repos, task, meta, projectId);

  const startedAt = task.startedAt ?? nowIso();
  const row = {
    id: crypto.randomUUID(),
    metaTaskId: meta.id,
    projectId,
    completedAt: nowIso(),
    completedBy: actor.id,
    note,
  };
  await repos.runInTx(async (tx) => {
    await tx.tasks.insertMetaTaskProgress(row);
    if (!task.startedAt) await tx.tasks.setTaskStartedAt(task.id, startedAt);
    if (afterMaterial) await afterMaterial(tx, row.completedAt);
    await audit(tx, ctx, 'META_TASK_COMPLETED', 'META_TASK', meta.id, {
      taskId: task.id,
      name: meta.name,
      projectId,
      note,
      taskStarted: !task.startedAt,
    });
    const after = await loadBoardInput(tx, task.projectSetId);
    await notify(tx, ctx, before, after, { meta, projectId });
  });
  return row;
}

/** 撤回元任务的完成：业务管理员办，须填原因；撤回「发布材料清单」的，清单回到编辑中。 */
export async function undoMetaTask(
  ctx: UseCaseContext,
  input: {
    projectSetId: string;
    taskId: string;
    metaTaskId: string;
    body: ReqBody<'undoMetaTask'>;
  },
) {
  const { repos } = ctx;
  const task = await requireTaskInSet(repos, input.projectSetId, input.taskId);
  const board = await loadBoardInput(repos, task.projectSetId);
  const meta = requireMeta(board, task.id, input.metaTaskId);
  const projectId = input.body.projectId || null;
  const progress = assertCanUndoMetaTask(board, task, meta, projectId);
  const reason = input.body.reason.trim();
  await repos.runInTx(async (tx) => {
    await tx.tasks.deleteMetaTaskProgress(progress.id);
    await afterUndoMaterialRole(tx, task, meta);
    const after = await loadBoardInput(tx, task.projectSetId);
    const cleared = shouldClearStart(after, task);
    if (cleared) await tx.tasks.setTaskStartedAt(task.id, null);
    await audit(
      tx,
      ctx,
      'META_TASK_UNDONE',
      'META_TASK',
      meta.id,
      {
        taskId: task.id,
        name: meta.name,
        projectId: progress.projectId,
        taskBackToNotStarted: cleared,
      },
      reason,
    );
  });
  return { undone: true };
}

// ---------- 任务项 ----------

async function taskItemContext(
  ctx: UseCaseContext,
  input: { projectSetId: string; taskId: string; projectId: string },
) {
  const task = await requireTaskInSet(ctx.repos, input.projectSetId, input.taskId);
  const board = await loadBoardInput(ctx.repos, task.projectSetId);
  const project = board.projects.find((p) => p.id === input.projectId);
  if (!project) throw new DomainError('NOT_FOUND', '项目不在本项目集中');
  return { task, board, project };
}

/** 业务管理员标记任务项完成 */
export async function completeTaskItem(
  ctx: UseCaseContext,
  input: { projectSetId: string; taskId: string; projectId: string },
) {
  const { task, board, project } = await taskItemContext(ctx, input);
  assertCanCompleteTaskItem(board, task, project.id);
  await ctx.repos.runInTx(async (tx) => {
    await tx.tasks.updateTaskItem(task.id, project.id, {
      completedAt: nowIso(),
      completedBy: ctx.actor.id,
    });
    if (!task.startedAt) await tx.tasks.setTaskStartedAt(task.id, nowIso());
    await audit(tx, ctx, 'TASK_ITEM_COMPLETED', 'TASK_ITEM', task.id, {
      taskId: task.id,
      taskName: task.name,
      projectId: project.id,
      projectName: project.name,
    });
    await notify(tx, ctx, board, await loadBoardInput(tx, task.projectSetId), null);
  });
  return { completed: true };
}

/** 撤回任务项的完成：后续任务在本项目还没有进展，须填原因 */
export async function undoTaskItem(
  ctx: UseCaseContext,
  input: { projectSetId: string; taskId: string; projectId: string; body: ReqBody<'undoTaskItem'> },
) {
  const { task, board, project } = await taskItemContext(ctx, input);
  assertCanUndoTaskItem(board, task, project.id);
  await ctx.repos.runInTx(async (tx) => {
    await tx.tasks.updateTaskItem(task.id, project.id, { completedAt: null, completedBy: null });
    const after = await loadBoardInput(tx, task.projectSetId);
    const cleared = shouldClearStart(after, task);
    if (cleared) await tx.tasks.setTaskStartedAt(task.id, null);
    await audit(
      tx,
      ctx,
      'TASK_ITEM_UNDONE',
      'TASK_ITEM',
      task.id,
      {
        taskId: task.id,
        projectId: project.id,
        projectName: project.name,
        taskBackToNotStarted: cleared,
      },
      input.body.reason.trim(),
    );
  });
  return { undone: true };
}

/** 把项目移出任务（例如立项未通过）：移出的不计入完成数，须填原因 */
export async function removeProjectFromTask(
  ctx: UseCaseContext,
  input: {
    projectSetId: string;
    taskId: string;
    projectId: string;
    body: ReqBody<'removeProjectFromTask'>;
  },
) {
  const { task, board, project } = await taskItemContext(ctx, input);
  assertCanRemoveProject(board, task, project.id);
  const reason = input.body.reason.trim();
  await ctx.repos.runInTx(async (tx) => {
    await dispatchProjectRemoved(tx, task, project.id);
    await tx.tasks.updateTaskItem(task.id, project.id, {
      removedAt: nowIso(),
      removedBy: ctx.actor.id,
      removedReason: reason,
    });
    await audit(
      tx,
      ctx,
      'TASK_ITEM_REMOVED',
      'TASK_ITEM',
      task.id,
      { taskId: task.id, taskName: task.name, projectId: project.id, projectName: project.name },
      reason,
    );
    await notify(tx, ctx, board, await loadBoardInput(tx, task.projectSetId), null);
  });
  return { removed: true };
}

/** 把移出的项目放回任务 */
export async function restoreProjectToTask(
  ctx: UseCaseContext,
  input: { projectSetId: string; taskId: string; projectId: string },
) {
  const { task, board, project } = await taskItemContext(ctx, input);
  assertCanRestoreProject(board, task, project.id);
  await ctx.repos.runInTx(async (tx) => {
    await dispatchProjectJoined(tx, task, [project.id], ctx.actor.id);
    await tx.tasks.updateTaskItem(task.id, project.id, {
      removedAt: null,
      removedBy: null,
      removedReason: null,
    });
    await audit(tx, ctx, 'TASK_ITEM_RESTORED', 'TASK_ITEM', task.id, {
      taskId: task.id,
      taskName: task.name,
      projectId: project.id,
      projectName: project.name,
    });
    await notify(tx, ctx, board, await loadBoardInput(tx, task.projectSetId), null);
  });
  return { restored: true };
}
