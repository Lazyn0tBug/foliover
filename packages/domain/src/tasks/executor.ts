import { DomainError } from '../common/errors.ts';
import type { MetaTaskProgress } from './progress.ts';
import type { TaskKind } from './task-templates.ts';
import type { MetaTask, NewTask, Task } from './tasks.ts';

/** 可挂载到任务调度引擎的执行器种类（MANAGEMENT / STAGE 是容器节点，无执行器） */
export type TaskExecutorKind = Extract<TaskKind, 'REVIEW' | 'CHECK' | 'AFFAIR'>;

export interface TaskUpdatePatch {
  name?: string;
  reviewModelId?: string | null;
  rubricId?: string | null;
}

export interface TaskCreatedEffect {
  reviews?: Array<{ taskId: string; reviewId: string; reviewCode: string }>;
}

export interface TaskDiscardedEffect {
  reviews?: Array<{ reviewId: string; reviewCode: string }>;
}

export interface ProjectHaltedEffect {
  closed?: number;
  voided?: number;
}

export interface DeriveProgressContext<Facts = unknown> {
  task: Task;
  metaTasks: readonly MetaTask[];
  activeProjectIds: readonly string[];
  facts: Facts;
}

/**
 * 任务执行器契约（DOC-04 §1.1）：
 * 调度引擎（tasks）不反向引用具体业务执行器（评审、检查、线下事务），而是通过统一钩子向下派发：
 * - onTasksCreated: 新建任务树或新增任务后初始化执行器侧实体（如评审、评价项副本）
 * - onTaskUpdated: 任务属性变更后同步至执行器（如改名、改评审/评分模型）
 * - onTasksDiscarded: 废弃任务或删除项目集前级联清理执行器侧实体
 * - onProjectJoined: 项目加入或放回任务时扩展执行器范围
 * - onProjectRemoved: 项目移出任务时收缩执行器范围
 * - onProjectHalted: 项目终止（研发中止/未立项）时关闭未终结执行项与待开评日程
 */
export interface TaskExecutor<Tx, Ctx = unknown> {
  readonly kind: TaskExecutorKind;
  onTasksCreated?(
    tx: Tx,
    tasks: readonly NewTask[],
    actorId: string,
  ): Promise<TaskCreatedEffect | void>;
  onTaskUpdated?(tx: Tx, task: Task, patch: TaskUpdatePatch, actorId: string): Promise<void>;
  onTasksDiscarded?(
    tx: Tx,
    tasks: readonly Pick<Task, 'id' | 'taskKind' | 'name'>[],
  ): Promise<TaskDiscardedEffect | void>;
  onProjectJoined?(
    tx: Tx,
    task: Pick<Task, 'id' | 'taskKind'>,
    projectIds: readonly string[],
    actorId: string,
  ): Promise<void>;
  onProjectRemoved?(tx: Tx, task: Pick<Task, 'id' | 'taskKind'>, projectId: string): Promise<void>;
  onProjectHalted?(
    tx: Tx,
    ctx: Ctx,
    projectId: string,
    reason: string,
  ): Promise<ProjectHaltedEffect | void>;
  /** 派生该执行器负责的任务元任务进度（如评审任务中由系统/专家自动推出的进度） */
  deriveProgress?(input: DeriveProgressContext): MetaTaskProgress[];
}

export interface TaskExecutorRegistry<Tx, Ctx = unknown> {
  get(kind: TaskKind): TaskExecutor<Tx, Ctx> | undefined;
  all(): readonly TaskExecutor<Tx, Ctx>[];
}

export function createTaskExecutorRegistry<Tx, Ctx = unknown>(
  executors: readonly TaskExecutor<Tx, Ctx>[],
): TaskExecutorRegistry<Tx, Ctx> {
  const byKind = new Map<TaskKind, TaskExecutor<Tx, Ctx>>();
  for (const ex of executors) {
    if (byKind.has(ex.kind)) {
      throw new DomainError('VALIDATION_ERROR', `重复注册任务执行器：${ex.kind}`);
    }
    byKind.set(ex.kind, ex);
  }
  return {
    get: (kind) => byKind.get(kind),
    all: () => executors,
  };
}
