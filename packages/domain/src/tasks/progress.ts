import { DomainError } from '../common/errors.ts';
import { taskKindSpec } from './task-kind-spec.ts';
import type { MetaTask, Task } from './tasks.ts';

/**
 * 任务按项目拆分（DOC-02 §4.2、§8.2）。项目集里的每个任务（研发管理与环节除外）在每个项目上
 * 各有一份任务项：项目人员只办本项目的那一份，业务管理员标记各项目完成；全部项目完成，任务才完成。
 * 立项未通过等项目可以移出任务，移出的不计入。研发管理与环节的完成情况由下级推出：
 * 环节的完成看结束点，研发管理看五个环节；进行到哪里看全部下级。
 *
 * 元任务只是属性，彼此不设前置，也不按次序拦截；依赖只在任务上，按同一个项目判断：
 * - 业务管理员的元任务在任务上办一次，前置任务都已开始即可办；完成第一项即任务开始，
 *   开始一个任务是业务管理员在任务树上的决定，开始后其余的元任务才进待办；
 * - 项目人员的元任务按项目办，要等任务开始、本项目的前置任务都完成；
 * - 专家与系统的元任务在评审中完成，由评审的事实推出（review-progress.ts）。
 * 状态一律由这些记录推出，不另存。
 */

export interface TaskItem {
  taskId: string;
  projectId: string;
  completedAt: string | null;
  completedBy: string | null;
  removedAt: string | null;
  removedBy: string | null;
  removedReason: string | null;
}

export interface MetaTaskProgress {
  id: string;
  metaTaskId: string;
  /** 项目人员与专家的元任务按项目记；业务管理员与系统的为空 */
  projectId: string | null;
  completedAt: string;
  completedBy: string | null;
  /** 提供资料的说明 */
  note: string | null;
  /** 由评审推出、不另外记的完成（见 review-progress.ts） */
  derived?: boolean;
}

/** 未开始（前置任务未完成）、可开始、进行中、已完成；任务项另有已移出 */
export type TaskProgressStatus = 'WAITING' | 'READY' | 'IN_PROGRESS' | 'DONE';
export type TaskItemProgress = TaskProgressStatus | 'REMOVED';

export const TASK_PROGRESS_LABELS: Record<TaskItemProgress, string> = {
  WAITING: '未开始',
  READY: '可开始',
  IN_PROGRESS: '进行中',
  DONE: '已完成',
  REMOVED: '已移出',
};

export interface TaskProgressSummary {
  status: TaskProgressStatus;
  /** 已完成的项目数 */
  done: number;
  /** 参与的项目数（不含移出的） */
  total: number;
}

export interface TaskBoardInput {
  tasks: readonly Task[];
  metaTasks: readonly MetaTask[];
  taskItems: readonly TaskItem[];
  progress: readonly MetaTaskProgress[];
  /** 项目集里的项目 */
  projectIds: readonly string[];
}

export interface TaskBoard {
  summary(taskId: string): TaskProgressSummary;
  /** 任务项的状态；项目不在任务里为 undefined */
  projectStatus(taskId: string, projectId: string): TaskItemProgress | undefined;
  /** 元任务的完成记录；业务管理员与系统的 projectId 传 null */
  progressOf(metaTaskId: string, projectId: string | null): MetaTaskProgress | undefined;
  /** 本项目还没完成的前置任务 */
  pendingPredecessorsForProject(task: Task, projectId: string): Task[];
  /** 还没有开始的前置任务 */
  unstartedPredecessors(task: Task): Task[];
  /**
   * 待办：已经开始的任务里还没有完成、由人办的元任务；业务管理员的 projectId 为 null，
   * 项目人员的按项目列（本项目的前置任务都已完成）；系统完成的不列。
   */
  doable(): Array<{ metaTask: MetaTask; task: Task; projectId: string | null }>;
}

export const isContainerTask = (t: Pick<Task, 'taskKind'>) => taskKindSpec(t.taskKind).isContainer;

/** 元任务按项目办（项目人员、专家）还是在任务上办一次（业务管理员、系统） */
export const isPerProjectMetaTask = (m: Pick<MetaTask, 'actor'>) =>
  m.actor === 'PROJECT_MEMBER' || m.actor === 'EXPERT';

const progressKey = (metaTaskId: string, projectId: string | null) =>
  `${metaTaskId}:${projectId ?? ''}`;

/** 一组状态合成一个：全部完成为完成，有进行或完成的为进行中，有可开始的为可开始 */
function combine(statuses: TaskItemProgress[]): TaskItemProgress | undefined {
  if (statuses.length === 0) return undefined;
  const active = statuses.filter((s) => s !== 'REMOVED');
  if (active.length === 0) return 'REMOVED';
  if (active.every((s) => s === 'DONE')) return 'DONE';
  if (active.some((s) => s === 'IN_PROGRESS' || s === 'DONE')) return 'IN_PROGRESS';
  if (active.some((s) => s === 'READY')) return 'READY';
  return 'WAITING';
}

export function buildTaskBoard(input: TaskBoardInput): TaskBoard {
  const byId = new Map(input.tasks.map((t) => [t.id, t]));
  const children = new Map<string, Task[]>();
  for (const t of input.tasks) {
    if (!t.parentId) continue;
    const list = children.get(t.parentId) ?? [];
    list.push(t);
    children.set(t.parentId, list);
  }
  const rows = new Map<string, Map<string, TaskItem>>();
  for (const r of input.taskItems) {
    const m = rows.get(r.taskId) ?? new Map<string, TaskItem>();
    m.set(r.projectId, r);
    rows.set(r.taskId, m);
  }
  const progress = new Map(input.progress.map((p) => [progressKey(p.metaTaskId, p.projectId), p]));
  const metasByTask = new Map<string, MetaTask[]>();
  for (const m of input.metaTasks) {
    const list = metasByTask.get(m.taskId) ?? [];
    list.push(m);
    metasByTask.set(m.taskId, list);
  }

  const preds = (t: Task) => t.predecessorIds.flatMap((id) => byId.get(id) ?? []);

  /** 前置任务在本项目完成；项目不在前置任务里的不拦（例如前置任务完成后才加入的项目） */
  const pendingPredecessorsForProject = (t: Task, projectId: string): Task[] =>
    preds(t).filter((p) => {
      const r = rows.get(p.id)?.get(projectId);
      return r ? r.removedAt !== null || r.completedAt === null : false;
    });

  const unstartedPredecessors = (t: Task): Task[] => preds(t).filter((p) => !p.startedAt);

  const memberProgressOn = (t: Task, projectId: string) =>
    (metasByTask.get(t.id) ?? []).some(
      (m) => isPerProjectMetaTask(m) && progress.has(progressKey(m.id, projectId)),
    );

  const cache = new Map<string, TaskItemProgress | undefined>();
  const projectStatus = (taskId: string, projectId: string): TaskItemProgress | undefined => {
    const key = `${taskId}:${projectId}`;
    if (cache.has(key)) return cache.get(key);
    cache.set(key, undefined); // 防环
    const t = byId.get(taskId);
    let s: TaskItemProgress | undefined;
    if (!t) s = undefined;
    else if (isContainerTask(t)) {
      // 完成看结束点（研发管理看各环节）；进行到哪里看全部下级
      const below = combine(
        (children.get(t.id) ?? []).flatMap((c) => projectStatus(c.id, projectId) ?? []),
      );
      const exits =
        t.taskKind === 'STAGE' && t.exitTaskIds.length > 0
          ? combine(t.exitTaskIds.flatMap((id) => projectStatus(id, projectId) ?? []))
          : below;
      s =
        exits === 'DONE' || exits === 'REMOVED' ? exits : below === 'DONE' ? 'IN_PROGRESS' : below;
    } else {
      const r = rows.get(t.id)?.get(projectId);
      if (!r) s = undefined;
      else if (r.removedAt) s = 'REMOVED';
      else if (r.completedAt) s = 'DONE';
      else if (pendingPredecessorsForProject(t, projectId).length > 0) s = 'WAITING';
      else if (t.startedAt || memberProgressOn(t, projectId)) s = 'IN_PROGRESS';
      else s = 'READY';
    }
    cache.set(key, s);
    return s;
  };

  const summary = (taskId: string): TaskProgressSummary => {
    const t = byId.get(taskId);
    if (!t) return { status: 'WAITING', done: 0, total: 0 };
    const statuses = input.projectIds.flatMap((pid) => projectStatus(taskId, pid) ?? []);
    const active = statuses.filter((s) => s !== 'REMOVED');
    const done = active.filter((s) => s === 'DONE').length;
    const total = active.length;
    let status: TaskProgressStatus;
    if (total > 0 && done === total) status = 'DONE';
    else if (isContainerTask(t)) {
      const c = combine(active);
      status = c === undefined || c === 'REMOVED' ? 'WAITING' : c;
    } else if (t.startedAt || active.some((s) => s === 'IN_PROGRESS')) status = 'IN_PROGRESS';
    else if (unstartedPredecessors(t).length === 0) status = 'READY';
    else status = 'WAITING';
    return { status, done, total };
  };

  const doable = () => {
    const out: Array<{ metaTask: MetaTask; task: Task; projectId: string | null }> = [];
    for (const t of input.tasks) {
      if (isContainerTask(t)) continue;
      const taskDone = summary(t.id).status === 'DONE';
      for (const m of metasByTask.get(t.id) ?? []) {
        if (m.completionMode === 'SYSTEM') continue; // 由系统在评审中完成
        if (m.actor === 'BIZ_ADMIN') {
          // 开始一个任务是业务管理员在任务树上的决定，开始后其余的元任务才进待办
          if (!t.startedAt || taskDone || progress.has(progressKey(m.id, null))) continue;
          out.push({ metaTask: m, task: t, projectId: null });
        } else if (m.actor === 'PROJECT_MEMBER') {
          if (!t.startedAt) continue;
          for (const pid of input.projectIds) {
            if (projectStatus(t.id, pid) !== 'IN_PROGRESS') continue;
            if (progress.has(progressKey(m.id, pid))) continue;
            out.push({ metaTask: m, task: t, projectId: pid });
          }
        }
      }
    }
    return out;
  };

  return {
    summary,
    projectStatus,
    progressOf: (metaTaskId, projectId) => progress.get(progressKey(metaTaskId, projectId)),
    pendingPredecessorsForProject,
    unstartedPredecessors,
    doable,
  };
}

function invalid(message: string): never {
  throw new DomainError('VALIDATION_ERROR', message);
}

const names = (ts: readonly Task[]) => ts.map((t) => `「${t.name}」`).join('、');

function requireRow(input: TaskBoardInput, task: Task, projectId: string): TaskItem {
  if (isContainerTask(task)) invalid('研发管理与环节的完成情况由下级任务推出');
  const r = input.taskItems.find((x) => x.taskId === task.id && x.projectId === projectId);
  if (!r) invalid('这个项目不在本任务中');
  return r;
}

/**
 * 完成元任务前的检查（DOC-02 §8.2 completeMetaTask）：
 * - 专家与系统的元任务在评审中完成，这里不能办；
 * - 业务管理员的元任务在任务上办一次，前置任务都已有项目开始；
 * - 项目人员的元任务按项目办：任务已经开始，项目没有移出、没有完成，本项目的前置任务都已完成；
 * - 「提供资料后完成」须填写说明（发布清单与按清单提交的除外）。
 * 材料清单的发布与提交检查在用例里做（要读清单与项目材料）。
 */
export function assertCanCompleteMetaTask(
  input: TaskBoardInput,
  task: Task,
  meta: MetaTask,
  projectId: string | null,
  note: string | null,
) {
  const board = buildTaskBoard(input);
  if (meta.actor === 'EXPERT') invalid('专家的元任务在评审中完成');
  if (meta.actor === 'SYSTEM' || meta.completionMode === 'SYSTEM') {
    invalid('系统完成的元任务由系统在评审中完成');
  }
  // 与材料清单有关的元任务，清单与项目材料就是提供的资料，不必另填说明
  if (meta.completionMode === 'PROVIDED' && !meta.materialRole && !note) {
    invalid('请填写提供的资料说明');
  }
  if (meta.actor === 'BIZ_ADMIN') {
    if (projectId) invalid('业务管理员的元任务在任务上完成，不按项目');
    if (isContainerTask(task)) invalid('研发管理与环节没有元任务');
    if (board.progressOf(meta.id, null)) invalid(`「${meta.name}」已经完成`);
    const unstarted = board.unstartedPredecessors(task);
    if (unstarted.length > 0) invalid(`前置任务${names(unstarted)}还没有开始`);
    return;
  }
  if (!projectId) invalid('项目人员的元任务按项目完成，请选择项目');
  const row = requireRow(input, task, projectId);
  if (!task.startedAt) invalid('任务还没有开始，项目人员的元任务要等任务开始后办理');
  if (row.removedAt) invalid('本项目已移出这个任务');
  if (row.completedAt) invalid('本项目的这个任务已经完成');
  const pending = board.pendingPredecessorsForProject(task, projectId);
  if (pending.length > 0) invalid(`本项目的前置任务${names(pending)}还没有完成`);
  if (board.progressOf(meta.id, projectId)) invalid(`「${meta.name}」在本项目已经完成`);
}

/** 撤回元任务的完成：有完成记录；项目人员的，本项目的任务没有标记完成。 */
export function assertCanUndoMetaTask(
  input: TaskBoardInput,
  task: Task,
  meta: MetaTask,
  projectId: string | null,
): MetaTaskProgress {
  const board = buildTaskBoard(input);
  const key = isPerProjectMetaTask(meta) ? projectId : null;
  if (isPerProjectMetaTask(meta) && !projectId) invalid('请选择项目');
  const p = board.progressOf(meta.id, key);
  if (!p) invalid(`「${meta.name}」还没有完成`);
  if (p.derived) invalid(`「${meta.name}」的完成由评审推出，不能撤回`);
  if (key) {
    const row = requireRow(input, task, key);
    if (row.completedAt) invalid('本项目的这个任务已标记完成，请先撤回完成');
  }
  return p;
}

/** 后续任务（以它为前置任务的）在这个项目上已经有进展的 */
function startedSuccessorsOn(input: TaskBoardInput, task: Task, projectId: string): Task[] {
  return input.tasks.filter((s) => {
    if (!s.predecessorIds.includes(task.id)) return false;
    const r = input.taskItems.find((x) => x.taskId === s.id && x.projectId === projectId);
    if (r?.completedAt) return true;
    const metaIds = new Set(
      input.metaTasks.filter((m) => m.taskId === s.id && isPerProjectMetaTask(m)).map((m) => m.id),
    );
    return input.progress.some((p) => p.projectId === projectId && metaIds.has(p.metaTaskId));
  });
}

/**
 * 业务管理员标记任务项完成（DOC-02 §8.2 completeTaskItem）：项目在任务里、没有移出、
 * 没有完成；本项目的前置任务都已完成，前置任务都已开始。不检查元任务：必要性只防误删。
 */
export function assertCanCompleteTaskItem(input: TaskBoardInput, task: Task, projectId: string) {
  const row = requireRow(input, task, projectId);
  if (row.removedAt) invalid('这个项目已移出本任务');
  if (row.completedAt) invalid('这个项目的任务已经完成');
  const board = buildTaskBoard(input);
  const pending = board.pendingPredecessorsForProject(task, projectId);
  if (pending.length > 0) invalid(`本项目的前置任务${names(pending)}还没有完成`);
  const unstarted = board.unstartedPredecessors(task);
  if (unstarted.length > 0) invalid(`前置任务${names(unstarted)}还没有开始`);
}

/** 撤回任务项的完成：已经完成，后续任务在本项目还没有进展。 */
export function assertCanUndoTaskItem(input: TaskBoardInput, task: Task, projectId: string) {
  const row = requireRow(input, task, projectId);
  if (!row.completedAt) invalid('这个项目的任务还没有完成');
  const started = startedSuccessorsOn(input, task, projectId);
  if (started.length > 0) invalid(`后续任务${names(started)}在本项目已经开始，不能撤回`);
}

/** 把项目移出任务：在任务里、没有移出、没有完成。已有的元任务完成记录保留。 */
export function assertCanRemoveProject(input: TaskBoardInput, task: Task, projectId: string) {
  const row = requireRow(input, task, projectId);
  if (row.removedAt) invalid('这个项目已经移出本任务');
  if (row.completedAt) invalid('这个项目的任务已经完成，不能移出');
}

export function assertCanRestoreProject(input: TaskBoardInput, task: Task, projectId: string) {
  const row = requireRow(input, task, projectId);
  if (!row.removedAt) invalid('这个项目没有移出本任务');
}

/**
 * 撤回后任务是否回到未开始：没有元任务完成记录、没有项目完成，后续任务也都没有开始。
 */
export function shouldClearStart(input: TaskBoardInput, task: Task): boolean {
  if (!task.startedAt) return false;
  const metaIds = new Set(input.metaTasks.filter((m) => m.taskId === task.id).map((m) => m.id));
  if (input.progress.some((p) => !p.derived && metaIds.has(p.metaTaskId))) return false;
  if (input.taskItems.some((r) => r.taskId === task.id && r.completedAt)) return false;
  return !input.tasks.some((s) => s.predecessorIds.includes(task.id) && s.startedAt);
}

/** 新加入项目集的项目要加入的任务：研发管理与环节以外、还没有完成的任务 */
export function tasksToJoin(input: TaskBoardInput): Task[] {
  const board = buildTaskBoard(input);
  return input.tasks.filter((t) => !isContainerTask(t) && board.summary(t.id).status !== 'DONE');
}
