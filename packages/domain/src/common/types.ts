import type {
  ScoringRubricSchemaDTO,
  SubmissionScoresDTO,
} from '../../../rubric-core/src/types.ts';

export type PlatformRole = 'SYS_ADMIN' | 'BIZ_ADMIN' | 'USER';
export type UserStatus = 'ACTIVE' | 'DISABLED';
export type VisibilityScope = 'PUBLIC_INTERNAL' | 'DEPT_ONLY' | 'RESTRICTED';
export type ProjectRole = 'OWNER' | 'MEMBER';
export type ProjectStatus = 'IN_PROGRESS' | 'COMPLETED' | 'SUSPENDED';
export type NodeStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'IN_REVIEW' | 'COMPLETED';
export type ReviewTaskStatus =
  | 'NOT_STARTED'
  | 'WAITING'
  | 'IN_REVIEW'
  | 'FAILED'
  | 'PASSED'
  | 'TERMINATED';
export type RoundStatus = 'SCORING' | 'COMPLETED' | 'VOIDED';
export type AssignMode = 'MANUAL' | 'SUGGESTED' | 'REPLACEMENT';
export type ExpertAssignStatus = 'ASSIGNED' | 'REPLACED';
export type ReviewerType = 'HUMAN' | 'AI_AGENT';
export type SubmissionStatus = 'DRAFT' | 'SUBMITTED' | 'DISCARDED';
export type SkillPackageStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export type SkillPackageType = 'SCORING_RUBRIC' | 'AUDIT_POLICY';
export type CapabilityType = 'CHAT' | 'VISION' | 'EMBEDDING';

export interface UserRecord {
  id: string;
  username: string;
  displayName: string;
  empNo?: string | null;
  deptCode: string;
  industryCode: string;
  isExpert: boolean;
  platformRole: PlatformRole;
  status: UserStatus;
  failedLoginAttempts: number;
  lockedUntil?: string | null;
  mustChangePwd: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
}

export interface StageDefinitionRecord {
  stageCode: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  reviewPackageCodes: string[];
}

export interface ProjectRecord {
  id: string;
  projectCode: string;
  name: string;
  description?: string | null;
  deptCode: string;
  industryCode: string;
  ownerId: string;
  currentNodeId?: string | null;
  status: ProjectStatus;
  visibilityScope: VisibilityScope;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectNodeRecord {
  id: string;
  projectId: string;
  stageCode: string;
  stageName: string;
  stageOrder: number;
  nodeStatus: NodeStatus;
  submittedBy?: string | null;
  submittedAt?: string | null;
  completedAt?: string | null;
}

export interface ReviewTaskRecord {
  id: string;
  projectId: string;
  nodeId: string;
  packageCode: string;
  displayName: string;
  sortOrder: number;
  rubricPackageId?: string | null;
  status: ReviewTaskStatus;
  currentRoundId?: string | null;
}

export interface SkillPackageRecord {
  id: string;
  packageCode: string;
  packageType: SkillPackageType;
  name: string;
  version: string;
  status: SkillPackageStatus;
  revision: number;
  schemaJson: ScoringRubricSchemaDTO;
  sopMarkdown: string;
  changeSummary?: string | null;
  createdBy: string;
  publishedBy?: string | null;
  publishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewRoundRecord {
  id: string;
  taskId: string;
  roundNo: number;
  rubricPackageId: string;
  scoreCap: number;
  passScore: number;
  status: RoundStatus;
  submittedExpertCount?: number | null;
  avgScore?: number | null;
  finalScore?: number | null;
  isCapped?: boolean | null;
  isPassed?: boolean | null;
  summaryComment?: string | null;
  completedBy?: string | null;
  completedAt?: string | null;
  voidReason?: string | null;
  voidedBy?: string | null;
  voidedAt?: string | null;
  createdBy: string;
  createdAt: string;
}

export interface ExpertAssignmentRecord {
  id: string;
  roundId: string;
  userId: string;
  assignMode: AssignMode;
  status: ExpertAssignStatus;
  replacedByUserId?: string | null;
  replaceReason?: string | null;
  assignedBy: string;
  assignedAt: string;
}

export interface ReviewSubmissionRecord {
  id: string;
  roundId: string;
  reviewerType: ReviewerType;
  reviewerId?: string | null;
  agentTraceId?: string | null;
  status: SubmissionStatus;
  scoresJson: SubmissionScoresDTO;
  totalScore?: number | null;
  overallComment: string;
  evidenceRefs: unknown[];
  returnCount: number;
  lastReturnReason?: string | null;
  submittedAt?: string | null;
  updatedAt: string;
}

export type ReviewTaskResultChangedEvent = {
  projectId: string;
  nodeId: string;
  taskId: string;
  newTaskStatus: ReviewTaskStatus;
  reason: 'ROUND_COMPLETED' | 'ROUND_VOIDED';
};
