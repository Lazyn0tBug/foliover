import type { VisibilityScope } from '../common/types.ts';

export type ActivityType = 'REVIEW' | 'MONTHLY_AUDIT' | 'CHECKPOINT';

export type ActivityStatus =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'PASSED'
  | 'FAILED_RETRYABLE'
  | 'FAILED_FINAL'
  | 'CLOSED';

export interface MaterialRef {
  id: string;
  title: string;
  description?: string;
  versionTag?: string;
  isOnline: boolean;
  onlineUrl?: string;
  artifactId?: string;
  previewUrl?: string;
  mimeType?: string;
}

export interface SkeletonStageDefinition {
  stageCode: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  /** v6：该阶段评审通过后项目呈现的状态，如“开始”“研发完成”“交付”；为空表示不改变项目状态。 */
  projectStatusLabel?: string | null;
  revision: number;
}

export interface SkeletonProject {
  id: string;
  projectCode: string;
  name: string;
  description?: string | null;
  deptCode: string;
  industryCode: string;
  ownerId: string;
  currentStageCode?: string | null;
  visibilityScope: VisibilityScope;
  /** v6：所属项目批次（只是分组与分析维度）。 */
  batchId?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** v6：项目批次，例如“26 年第一批”。它只是项目的一个属性（可选值表），用于筛选与分析。 */
export interface ProjectBatch {
  id: string;
  batchCode: string;
  name: string;
  description?: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/** v6：由研发阶段评审结果得出的项目状态。 */
export interface ProjectProgress {
  /** 给出该状态的阶段编码；尚无评审通过的阶段时为 null。 */
  stageCode: string | null;
  label: string;
}

export interface Activity {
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
  status: ActivityStatus;
  currentExecutionId?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** v6：评审项所属的评审；非评审活动为 null。 */
  reviewId?: string | null;
}

export interface ActivityProjectionResult {
  status: ActivityStatus;
  currentExecutionId: string | null;
}

export interface ActivityPlugin<TSpec = unknown> {
  readonly activityType: ActivityType;
  readonly displayLabel: string;
  readonly supported: boolean;
  describeSpec?(spec: TSpec): string;
}
