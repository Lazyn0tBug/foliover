import type { VisibilityScope } from '../common/types.ts';

export type ActivityType = 'REVIEW' | 'MONTHLY_AUDIT' | 'CHECKPOINT';

export type ActivityStatus =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'PASSED'
  | 'FAILED_RETRYABLE'
  | 'FAILED_FINAL'
  | 'CLOSED';

export type SkeletonProjectStatus = 'ACTIVE' | 'COMPLETED' | 'ARCHIVED';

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
  status: SkeletonProjectStatus;
  visibilityScope: VisibilityScope;
  createdAt: string;
  updatedAt: string;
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
