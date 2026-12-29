import type {
  ReviewAssignment,
  ReviewAssignmentSourceType,
  ReviewAssignmentStatus,
  ReviewAssignmentType,
} from '../review/assignments/types.ts';

// 任务的仓储接口。

/** 通用任务。任务内项目的先后顺序随任务保存。 */
export interface ReviewAssignmentRepository {
  listTasks(filter: {
    taskType?: ReviewAssignmentType;
    sourceType?: ReviewAssignmentSourceType;
    sourceId?: string;
    assigneeId?: string;
    projectId?: string;
    statuses?: ReviewAssignmentStatus[];
  }): Promise<ReviewAssignment[]>;
  findTaskById(taskId: string): Promise<ReviewAssignment | undefined>;
  createTask(input: Omit<ReviewAssignment, 'status' | 'createdAt' | 'updatedAt'>): Promise<void>;
  updateTask(
    taskId: string,
    patch: { title?: string; status?: ReviewAssignmentStatus },
  ): Promise<void>;
  /** 整表替换任务内的项目（按给定顺序）。 */
  setTaskProjects(taskId: string, projectIds: string[]): Promise<void>;
  /** 删除来源的全部任务（含任务内项目），废弃评审时使用。返回删除的任务数。 */
  deleteTasksBySource(sourceType: ReviewAssignmentSourceType, sourceId: string): Promise<number>;
}
