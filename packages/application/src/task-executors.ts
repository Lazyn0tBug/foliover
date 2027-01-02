import crypto from 'node:crypto';
import type { EvaluationItem } from '../../domain/src/check/types.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import {
  createTaskExecutorRegistry,
  type TaskExecutor,
  type TaskUpdatePatch,
} from '../../domain/src/tasks/executor.ts';
import type { MetaTaskProgress, TaskItem } from '../../domain/src/tasks/progress.ts';
import {
  deriveReviewProgress,
  type ReviewTaskFacts,
} from '../../domain/src/tasks/review-progress.ts';
import type { MetaTask, NewTask, Task } from '../../domain/src/tasks/tasks.ts';
import type { UseCaseContext } from './context.ts';
import {
  addProjectsToTaskReview,
  closeOpenReviewItems,
  createReviewsForTasks,
  deleteReviewsOfTasks,
  removeProjectFromTaskReview,
  syncTaskToReview,
} from './task-reviews.ts';

async function copyEvaluationItemsForCheckTasks(
  tx: RepositoryBundle,
  tasks: readonly NewTask[],
): Promise<void> {
  const checkTasks = tasks.filter((t) => t.taskKind === 'CHECK');
  if (checkTasks.length === 0) return;
  const tplCodes = [...new Set(checkTasks.map((t) => t.templateCode))];
  const tplItems = await tx.checks.listEvaluationItemsByTemplates(tplCodes);
  if (tplItems.length === 0) return;
  const now = new Date().toISOString();
  const toCreate: EvaluationItem[] = [];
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

const reviewExecutor: TaskExecutor<RepositoryBundle, UseCaseContext> = {
  kind: 'REVIEW',
  onTasksCreated: async (tx, tasks, actorId) => ({
    reviews: await createReviewsForTasks(tx, tasks, actorId),
  }),
  onTaskUpdated: (tx, task, patch, actorId) => syncTaskToReview(tx, task, patch, actorId),
  onTasksDiscarded: async (tx, tasks) => ({
    reviews: await deleteReviewsOfTasks(tx, tasks),
  }),
  onProjectJoined: (tx, task, projectIds, actorId) =>
    addProjectsToTaskReview(tx, task, projectIds, actorId),
  onProjectRemoved: (tx, task, projectId) => removeProjectFromTaskReview(tx, task, projectId),
  onProjectHalted: (tx, ctx, projectId, reason) => closeOpenReviewItems(tx, ctx, projectId, reason),
  deriveProgress: ({ task, metaTasks, activeProjectIds, facts }) =>
    deriveReviewProgress({
      task,
      metaTasks,
      facts: facts as ReviewTaskFacts | undefined,
      activeProjectIds,
    }),
};

const checkExecutor: TaskExecutor<RepositoryBundle, UseCaseContext> = {
  kind: 'CHECK',
  onTasksCreated: (tx, tasks) => copyEvaluationItemsForCheckTasks(tx, tasks),
};

const affairExecutor: TaskExecutor<RepositoryBundle, UseCaseContext> = {
  kind: 'AFFAIR',
};

export const taskExecutors = createTaskExecutorRegistry<RepositoryBundle, UseCaseContext>([
  reviewExecutor,
  checkExecutor,
  affairExecutor,
]);

/** 派发新建任务生命周期钩子；汇总执行器新建的评审摘要供审计与响应 */
export async function dispatchTasksCreated(
  tx: RepositoryBundle,
  tasks: readonly NewTask[],
  actorId: string,
): Promise<{ reviews: Array<{ taskId: string; reviewId: string; reviewCode: string }> }> {
  const reviews: Array<{ taskId: string; reviewId: string; reviewCode: string }> = [];
  for (const ex of taskExecutors.all()) {
    const matched = tasks.filter((t) => t.taskKind === ex.kind);
    if (matched.length === 0 || !ex.onTasksCreated) continue;
    const effect = await ex.onTasksCreated(tx, matched, actorId);
    if (effect?.reviews) reviews.push(...effect.reviews);
  }
  return { reviews };
}

/** 派发任务更新生命周期钩子 */
export async function dispatchTaskUpdated(
  tx: RepositoryBundle,
  task: Task,
  patch: TaskUpdatePatch,
  actorId: string,
): Promise<void> {
  await taskExecutors.get(task.taskKind)?.onTaskUpdated?.(tx, task, patch, actorId);
}

/** 派发任务废弃生命周期钩子；汇总被删除的评审摘要供审计 */
export async function dispatchTasksDiscarded(
  tx: RepositoryBundle,
  tasks: readonly Pick<Task, 'id' | 'taskKind' | 'name'>[],
): Promise<{ reviews: Array<{ reviewId: string; reviewCode: string }> }> {
  const reviews: Array<{ reviewId: string; reviewCode: string }> = [];
  for (const ex of taskExecutors.all()) {
    const matched = tasks.filter((t) => t.taskKind === ex.kind);
    if (matched.length === 0 || !ex.onTasksDiscarded) continue;
    const effect = await ex.onTasksDiscarded(tx, matched);
    if (effect?.reviews) reviews.push(...effect.reviews);
  }
  return { reviews };
}

/** 派发项目加入/放回任务钩子 */
export async function dispatchProjectJoined(
  tx: RepositoryBundle,
  task: Pick<Task, 'id' | 'taskKind'>,
  projectIds: readonly string[],
  actorId: string,
): Promise<void> {
  await taskExecutors.get(task.taskKind)?.onProjectJoined?.(tx, task, projectIds, actorId);
}

/** 派发项目移出任务钩子 */
export async function dispatchProjectRemoved(
  tx: RepositoryBundle,
  task: Pick<Task, 'id' | 'taskKind'>,
  projectId: string,
): Promise<void> {
  await taskExecutors.get(task.taskKind)?.onProjectRemoved?.(tx, task, projectId);
}

/** 派发项目终止钩子（研发中止、未立项退回/撤回），收集执行器关闭统计 */
export async function dispatchProjectHalted(
  tx: RepositoryBundle,
  ctx: UseCaseContext,
  projectId: string,
  reason: string,
): Promise<{ closed: number; voided: number }> {
  let closed = 0;
  let voided = 0;
  for (const ex of taskExecutors.all()) {
    if (!ex.onProjectHalted) continue;
    const effect = await ex.onProjectHalted(tx, ctx, projectId, reason);
    if (effect) {
      closed += effect.closed ?? 0;
      voided += effect.voided ?? 0;
    }
  }
  return { closed, voided };
}

/** 派发执行器的派生进度钩子（如评审任务由评审事实自动推出的元任务完成记录） */
export function dispatchDeriveProgress(input: {
  tasks: readonly Task[];
  metaTasks: readonly MetaTask[];
  taskItems: readonly Pick<TaskItem, 'taskId' | 'projectId' | 'removedAt'>[];
  factsByTask: ReadonlyMap<string, unknown>;
}): MetaTaskProgress[] {
  const out: MetaTaskProgress[] = [];
  for (const task of input.tasks) {
    const derive = taskExecutors.get(task.taskKind)?.deriveProgress;
    if (!derive) continue;
    const activeProjectIds = input.taskItems
      .filter((r) => r.taskId === task.id && !r.removedAt)
      .map((r) => r.projectId);
    out.push(
      ...derive({
        task,
        metaTasks: input.metaTasks,
        activeProjectIds,
        facts: input.factsByTask.get(task.id),
      }),
    );
  }
  return out;
}
