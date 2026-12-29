import type { MaterialList, MetaTask, Task, TaskPatch, TaskTreePlan } from '../tasks/tasks.ts';

// 项目集里的任务、元任务与材料清单的仓储接口。

export interface TaskRepository {
  /** 项目集里的全部任务 */
  listTasks(projectSetId: string): Promise<Task[]>;
  findTask(taskId: string): Promise<Task | undefined>;
  /** 项目集里全部任务的元任务 */
  listMetaTasks(projectSetId: string): Promise<MetaTask[]>;
  /** 项目集里全部任务的材料清单 */
  listMaterialLists(projectSetId: string): Promise<MaterialList[]>;
  /** 写入复制出的任务（上级在前）、元任务与材料清单 */
  createTasks(plan: TaskTreePlan, actorId: string | null): Promise<void>;
  updateTask(taskId: string, patch: TaskPatch, actorId: string): Promise<void>;
  /** 删除这些任务，连同元任务与材料清单 */
  deleteTasks(taskIds: string[]): Promise<void>;
}
