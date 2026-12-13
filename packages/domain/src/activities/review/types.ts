import type {
  ExecutionOutcome,
  HybridRubricSchemaDTO,
  HybridVerdictResultDTO,
  RetryPolicyDTO,
  SubmissionResponsesDTO,
} from '../../../../rubric-core/src/hybrid-types.ts';
import type { SubmissionStatus } from '../../common/types.ts';
import type { MaterialRef } from '../../skeleton/types.ts';

export type ExecutionLifecycleStatus = 'PREPARING' | 'SCORING' | 'COMPLETED';

export type ExecutionAssignMode = 'MANUAL' | 'SUGGESTED' | 'CARRY_OVER' | 'REPLACEMENT';

export type RubricStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

export type RubricSourceType = 'MANUAL' | 'EXCEL_AI_COMPILED' | 'CLONE';

export interface RubricRecord {
  id: string;
  code: string;
  name: string;
  version: string;
  status: RubricStatus;
  sourceType: RubricSourceType;
  sourceMetaJson: Record<string, unknown>;
  revision: number;
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
  createdBy: string;
  publishedBy?: string | null;
  publishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewActivitySpec {
  activityId: string;
  rubricId?: string | null;
  retryPolicy: RetryPolicyDTO;
  updatedAt: string;
}

export interface AbortedExecutionSummary {
  abortedBeforeCompletion: true;
  items: [];
}

export type ExecutionResultSummary = HybridVerdictResultDTO | AbortedExecutionSummary;

export interface ReviewExecution {
  id: string;
  activityId: string;
  parentExecutionId: string | null;
  depth: number;
  sequenceNo: number;
  lifecycleStatus: ExecutionLifecycleStatus;
  outcome: ExecutionOutcome | null;
  isRevoked: boolean;
  revokeReason?: string | null;
  revokedBy?: string | null;
  revokedAt?: string | null;
  rubricId?: string | null;
  rubricSnapshot: HybridRubricSchemaDTO;
  sopSnapshot: string;
  materialsSnapshot: MaterialRef[];
  scoreCap?: number | null;
  submittedExpertCount?: number | null;
  avgScore?: number | null;
  finalScore?: number | null;
  isCapped?: boolean | null;
  resultSummary?: ExecutionResultSummary | null;
  summaryComment?: string | null;
  completedBy?: string | null;
  completedAt?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExecutionExpertAssignment {
  id: string;
  executionId: string;
  userId: string;
  assignMode: ExecutionAssignMode;
  status: 'ASSIGNED' | 'REPLACED';
  replacedByUserId?: string | null;
  replaceReason?: string | null;
  assignedBy: string;
  assignedAt: string;
}

export interface ExecutionSubmission {
  id: string;
  executionId: string;
  expertId: string;
  status: SubmissionStatus;
  responses: SubmissionResponsesDTO;
  computedTotalScore?: number | null;
  overallComment: string;
  returnCount: number;
  lastReturnReason?: string | null;
  submittedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * v6：评审种类。长期存在、可新增修改停用的评审类别（如“初验评审”），绑定一个研发阶段，
 * 带出默认评分体系与再评约定。新建评审时从种类取默认值，组织者可在该次评审中改用其他评分体系。
 */
export interface ReviewKind {
  kindCode: string;
  name: string;
  stageCode: string;
  defaultRubricId?: string | null;
  defaultRetryPolicy: RetryPolicyDTO;
  /** 评审进行中可否加入新项目；默认仅立项评审为是。 */
  allowLateJoin: boolean;
  sortOrder: number;
  isActive: boolean;
  revision: number;
}
