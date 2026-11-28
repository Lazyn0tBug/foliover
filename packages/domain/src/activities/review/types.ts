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
