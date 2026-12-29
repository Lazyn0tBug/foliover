import type { MetaTaskPatch } from '../tasks/meta-tasks.ts';
import type { MetaTaskProgress, TaskItem } from '../tasks/progress.ts';
import type {
  MaterialList,
  MaterialListEntry,
  MetaTask,
  Task,
  TaskPatch,
  TaskTreePlan,
} from '../tasks/tasks.ts';

// 项目集里的任务、元任务、材料清单与完成情况的仓储接口。

export interface TaskRepository {
  /** 项目集里的全部任务 */
  listTasks(projectSetId: string): Promise<Task[]>;
  findTask(taskId: string): Promise<Task | undefined>;
  /** 项目集里全部任务的元任务 */
  listMetaTasks(projectSetId: string): Promise<MetaTask[]>;
  /** 项目集里全部任务的材料清单 */
  listMaterialLists(projectSetId: string): Promise<MaterialList[]>;
  /** 整体替换一个材料清单的条目，按给出的次序编号 */
  replaceMaterialListEntries(listId: string, entries: readonly MaterialListEntry[]): Promise<void>;
  /** 发布（写入发布时间）或回到编辑中（publishedAt 为空） */
  setMaterialListPublished(listId: string, publishedAt: string | null): Promise<void>;
  /** 写入复制出的任务（上级在前）、元任务与材料清单 */
  createTasks(plan: TaskTreePlan, actorId: string | null): Promise<void>;
  updateTask(taskId: string, patch: TaskPatch, actorId: string): Promise<void>;
  /** 写入或清除开始时间 */
  setTaskStartedAt(taskId: string, startedAt: string | null): Promise<void>;
  /** 删除这些任务，连同元任务与材料清单 */
  deleteTasks(taskIds: string[]): Promise<void>;

  createMetaTask(meta: MetaTask): Promise<void>;
  updateMetaTask(metaTaskId: string, patch: MetaTaskPatch): Promise<void>;
  deleteMetaTask(metaTaskId: string): Promise<void>;

  /** 项目集里全部任务的任务项 */
  listTaskItems(projectSetId: string): Promise<TaskItem[]>;
  /** 把项目加入任务；已在的略过 */
  addTaskItems(rows: Array<{ taskId: string; projectId: string }>): Promise<void>;
  updateTaskItem(
    taskId: string,
    projectId: string,
    patch: Partial<Omit<TaskItem, 'taskId' | 'projectId'>>,
  ): Promise<void>;

  /** 项目集里全部元任务的完成记录 */
  listMetaTaskProgress(projectSetId: string): Promise<MetaTaskProgress[]>;
  insertMetaTaskProgress(row: MetaTaskProgress): Promise<void>;
  deleteMetaTaskProgress(progressId: string): Promise<void>;
}
