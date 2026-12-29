import type { AvoidanceReason } from './avoidance.ts';

/**
 * 通用任务（DOC-02 §3.3 评审分派）：一个任务 = 一位承办人 + 分派给这位承办人的若干项目。
 * 任务模块只认识“项目”和“承办人”，不认识评分表、打分等评审细节；
 * 各任务类型的状态投影、锁定判断与工作入口由该类型的处理器提供。
 */

export type ReviewAssignmentType = 'REVIEW';
export type ReviewAssignmentStatus = 'OPEN' | 'DONE' | 'CANCELLED';
export type ReviewAssignmentSourceType = 'REVIEW';

export interface ReviewAssignmentSourceRef {
  type: ReviewAssignmentSourceType;
  id: string;
}

export interface ReviewAssignment {
  id: string;
  taskType: ReviewAssignmentType;
  title: string;
  assigneeId: string;
  assigneeRole: string;
  sourceType: ReviewAssignmentSourceType;
  sourceId: string;
  status: ReviewAssignmentStatus;
  /** 任务内的项目，按加入顺序。 */
  projectIds: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** 评审任务的分派参数：每个项目需要几位专家、每位专家最多几个项目（不填表示不限）。 */
export interface DispatchParams {
  expertsPerProject: number;
  maxProjectsPerExpert: number | null;
}

export interface DispatchPlanTask {
  title: string;
  assigneeUserId: string;
  projectIds: string[];
}

export interface DispatchConflict {
  projectId: string;
  userId: string;
  reasons: AvoidanceReason[];
}

/** 分派预案（只计算，不写库）。 */
export interface DispatchPlan {
  taskType: ReviewAssignmentType;
  sourceRef: ReviewAssignmentSourceRef;
  params: DispatchParams;
  /** 本次分派的项目范围；确认时只调整未锁定任务里属于这个范围的项目。 */
  projectIds: string[];
  tasks: DispatchPlanTask[];
  conflicts: DispatchConflict[];
  /** 不冲突且未满额的候选人不足，未能凑够人数的项目。 */
  unfilledProjectIds: string[];
}
