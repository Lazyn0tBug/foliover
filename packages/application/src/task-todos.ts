import { can } from '../../domain/src/common/permissions.ts';
import { buildTaskBoard } from '../../domain/src/tasks/progress.ts';
import { sortTaskTree } from '../../domain/src/tasks/tasks.ts';
import type { MetaTask } from '../../domain/src/tasks/tasks.ts';
import type { UseCaseContext } from './context.ts';
import { loadBoardInput } from './task-progress.ts';

const PHASE_ORDER = { PREPARE: 1, EXECUTE: 2, CONFIRM: 3 } as const;

export interface TaskTodoGroup {
  projectSetId: string;
  projectSetName: string;
  taskId: string;
  taskName: string;
  items: Array<{
    metaTaskId: string;
    name: string;
    actor: MetaTask['actor'];
    completionMode: MetaTask['completionMode'];
    provides: string[];
    phase: MetaTask['phase'];
    projectId: string | null;
    projectName: string | null;
  }>;
}

/**
 * 我的待办，按任务分组，按任务树的次序排：已经开始的任务里，业务管理员看业务管理员的元任务，项目人员看本人所在项目的元任务。
 * 一个人在多个项目里，按项目分开列。
 */
export async function listMyTaskTodos(ctx: UseCaseContext): Promise<TaskTodoGroup[]> {
  const { repos, actor } = ctx;
  const isAdmin = can(actor, 'TASK_MANAGE');
  const memberProjects = new Set(await repos.projects.listMemberProjectIds(actor.id));
  if (!isAdmin && memberProjects.size === 0) return [];
  const sets = await repos.projectSets.listProjectSets();
  const out: TaskTodoGroup[] = [];
  for (const set of sets) {
    const input = await loadBoardInput(repos, set.id);
    if (!isAdmin && !input.projectIds.some((id) => memberProjects.has(id))) continue;
    const names = new Map(input.projects.map((p) => [p.id, p.name]));
    const groups = new Map<string, TaskTodoGroup>();
    for (const d of buildTaskBoard(input).doable()) {
      const mine =
        d.metaTask.actor === 'BIZ_ADMIN'
          ? isAdmin
          : d.projectId !== null && memberProjects.has(d.projectId);
      if (!mine) continue;
      const g = groups.get(d.task.id) ?? {
        projectSetId: set.id,
        projectSetName: set.name,
        taskId: d.task.id,
        taskName: d.task.name,
        items: [],
      };
      g.items.push({
        metaTaskId: d.metaTask.id,
        name: d.metaTask.name,
        actor: d.metaTask.actor,
        completionMode: d.metaTask.completionMode,
        provides: d.metaTask.provides,
        phase: d.metaTask.phase,
        projectId: d.projectId,
        projectName: d.projectId ? (names.get(d.projectId) ?? null) : null,
      });
      groups.set(d.task.id, g);
    }
    const order = new Map(sortTaskTree(input.tasks).map((t, i) => [t.id, i]));
    const metaOrder = new Map(input.metaTasks.map((m) => [m.id, m.sortOrder]));
    const phase = (p: MetaTask['phase']) => (p ? PHASE_ORDER[p] : 0);
    for (const g of groups.values()) {
      // 元任务按段（准备、实施、确认）与次序排，同一项按项目名称
      g.items.sort(
        (a, b) =>
          phase(a.phase) - phase(b.phase) ||
          (metaOrder.get(a.metaTaskId) ?? 0) - (metaOrder.get(b.metaTaskId) ?? 0) ||
          (a.projectName ?? '').localeCompare(b.projectName ?? '', 'zh'),
      );
    }
    out.push(
      ...[...groups.values()].sort(
        (a, b) => (order.get(a.taskId) ?? 0) - (order.get(b.taskId) ?? 0),
      ),
    );
  }
  return out;
}
