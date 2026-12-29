import crypto from 'node:crypto';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import type { SkeletonProject } from '../../domain/src/research/types.ts';
import { buildTaskBoard, type TaskBoardInput } from '../../domain/src/tasks/progress.ts';
import type { MetaTask } from '../../domain/src/tasks/tasks.ts';
import type { UseCaseContext } from './context.ts';
import type { BoardInput } from './task-progress.ts';

/**
 * 元任务的站内通知（DOC-02 §8.2）：按元任务上设定的范围，「完成时」在它完成时发，
 * 「开始时」在它变得可以办理时发（比较操作前后可以办理的元任务）。专家是评审任务的评审分派的专家，
 * 按项目发的只发给分到这个项目的专家。由评审推出的元任务，完成时不在这里发。
 */

const doableKeys = (input: TaskBoardInput) =>
  new Set(
    buildTaskBoard(input)
      .doable()
      .map((d) => `${d.metaTask.id}:${d.projectId ?? ''}`),
  );

/** 元任务的通知对象：按项目人员（负责人或全部成员）、业务管理员（全部或指定的人）、专家展开 */
async function recipientsOf(
  tx: RepositoryBundle,
  meta: MetaTask,
  projects: readonly SkeletonProject[],
  experts: ReadonlyArray<{ userId: string; projectIds: string[] }>,
): Promise<string[]> {
  const out = new Set<string>();
  if (meta.notifyRoles.includes('PROJECT_MEMBER') && projects.length > 0) {
    if (meta.notifyMemberScope === 'OWNER') {
      for (const p of projects) out.add(p.ownerId);
    } else {
      for (const p of projects) out.add(p.ownerId);
      for (const r of await tx.projects.listProjectMemberIdsByProjectIds(
        projects.map((p) => p.id),
      )) {
        out.add(r.userId);
      }
    }
  }
  if (meta.notifyRoles.includes('BIZ_ADMIN')) {
    const admins = await tx.projects.listActiveBizAdminIds();
    const picked =
      meta.notifyAdminIds.length > 0
        ? admins.filter((id) => meta.notifyAdminIds.includes(id))
        : admins;
    for (const id of picked) out.add(id);
  }
  if (meta.notifyRoles.includes('EXPERT')) {
    const inScope = new Set(projects.map((p) => p.id));
    for (const e of experts) {
      if (e.projectIds.some((id) => inScope.has(id))) out.add(e.userId);
    }
  }
  return [...out];
}

export async function notify(
  tx: RepositoryBundle,
  ctx: UseCaseContext,
  before: TaskBoardInput,
  after: BoardInput,
  completed: { meta: MetaTask; projectId: string | null } | null,
) {
  const tasksById = new Map(after.tasks.map((t) => [t.id, t]));
  const projectsById = new Map(after.projects.map((p) => [p.id, p]));
  const activeProjectsOf = (taskId: string) =>
    after.taskItems
      .filter((r) => r.taskId === taskId && !r.removedAt)
      .flatMap((r) => projectsById.get(r.projectId) ?? []);
  const send = async (meta: MetaTask, projectId: string | null, at: 'START' | 'DONE') => {
    if (meta.notifyAt !== at) return;
    const task = tasksById.get(meta.taskId);
    if (!task) return;
    const project = projectId ? projectsById.get(projectId) : undefined;
    const scope = project ? [project] : activeProjectsOf(task.id);
    const experts = after.reviewFacts.find((f) => f.taskId === task.id)?.experts ?? [];
    const ids = (await recipientsOf(tx, meta, scope, experts)).filter((id) => id !== ctx.actor.id);
    const where = project ? `（${project.name}）` : '';
    for (const recipientId of ids) {
      await tx.notifications.insertNotification({
        id: crypto.randomUUID(),
        recipientId,
        category: at === 'START' ? 'TODO_COMPLETE' : 'NODE_COMPLETED',
        title:
          at === 'START'
            ? `可以办理：${task.name} · ${meta.name}${where}`
            : `已完成：${task.name} · ${meta.name}${where}`,
        content:
          at === 'START'
            ? `「${meta.name}」现在可以办理，请在工作台的待办中查看。`
            : `「${meta.name}」已经完成。`,
        targetUrl: at === 'START' ? '/' : `/project-sets/${task.projectSetId}/tasks`,
        refEntityId: meta.id,
      });
    }
  };
  if (completed) await send(completed.meta, completed.projectId, 'DONE');
  const was = doableKeys(before);
  for (const d of buildTaskBoard(after).doable()) {
    if (!was.has(`${d.metaTask.id}:${d.projectId ?? ''}`)) {
      await send(d.metaTask, d.projectId, 'START');
    }
  }
}
