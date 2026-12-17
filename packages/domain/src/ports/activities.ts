import type { Activity, ActivityStatus, ActivityType, MaterialRef } from '../skeleton/types.ts';

// 评审项（活动）的仓储接口。

export interface ActivityRepository {
  listActivitiesByProject(projectId: string): Promise<Activity[]>;
  findActivityById(activityId: string): Promise<Activity | undefined>;
  findActivityByIdForUpdate(activityId: string): Promise<Activity | undefined>;
  createActivity(input: {
    id: string;
    projectId: string;
    activityType: ActivityType;
    stageCode: string;
    stageName: string;
    stageOrder: number;
    title: string;
    description?: string | null;
    sortOrder: number;
    dependsOnActivityId?: string | null;
    materials: MaterialRef[];
    createdBy: string;
    reviewId?: string | null;
  }): Promise<void>;
  /** v6：某次评审的全部评审项。 */
  listActivitiesByReview(reviewId: string): Promise<Activity[]>;
  /** v6：删除尚未开评的评审项，连同其筹备中的执行与专家安排。调用方先检查。 */
  deleteUnstartedActivity(activityId: string): Promise<void>;
  updateActivity(
    activityId: string,
    patch: {
      title?: string;
      description?: string | null;
      stageCode?: string;
      stageName?: string;
      stageOrder?: number;
      sortOrder?: number;
      dependsOnActivityId?: string | null;
      materials?: MaterialRef[];
    },
  ): Promise<void>;
  updateActivityProjection(
    activityId: string,
    status: ActivityStatus,
    currentExecutionId: string | null,
  ): Promise<void>;
}
