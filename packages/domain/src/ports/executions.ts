import type {
  ExpertScoreDTO,
  HybridRubricSchemaDTO,
  OverallScoreDTO,
} from '../../../rubric-core/src/hybrid-types.ts';
import type {
  AbortedExecutionSummary,
  ExecutionAssignMode,
  ExecutionExpertAssignment,
  ExecutionLifecycleStatus,
  ExecutionObjectiveRowInput,
  ExecutionObjectiveValue,
  ExecutionSubmission,
  ReviewActivitySpec,
  ReviewExecution,
  ReviewExecutionSummary,
  ScoreSheetFileRef,
  SubmissionMode,
} from '../review/types.ts';
import type { MaterialRef } from '../research/types.ts';
import type { ConfirmationBasis, ConfirmationMaterialRef } from '../tasks/confirmations.ts';

// 评审执行节点：执行、专家指派、提交与客观数据（同一事务内一起改）的仓储接口。

export interface ExecutionAssignmentWithUser extends ExecutionExpertAssignment {
  username: string;
  displayName: string;
  deptCode: string;
  industryCode: string;
}

export interface ExecutionSubmissionWithUser extends ExecutionSubmission {
  displayName: string;
  username: string;
  deptCode: string;
  industryCode: string;
}

export interface MyScoringExecutionTodo {
  executionId: string;
  activityId: string;
  activityTitle: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  stageName: string;
  depth: number;
  scoreCap: number | null;
  /** 本人是否已提交评分（出分前仍可重新提交）。 */
  submitted: boolean;
  submittedAt: string | null;
}

export interface AdminExecutionTodo {
  executionId: string;
  activityId: string;
  activityTitle: string;
  projectId: string;
  projectName: string;
  stageName: string;
  depth: number;
  lifecycleStatus: ExecutionLifecycleStatus;
  expertTotal: number;
  expertSubmitted: number;
}

export interface ReviewExecutionRepository {
  findReviewSpec(activityId: string): Promise<ReviewActivitySpec | undefined>;
  /** 批量取多个活动的评审规格（项目详情用，避免逐活动查询）。 */
  listReviewSpecsByActivityIds(activityIds: readonly string[]): Promise<ReviewActivitySpec[]>;
  upsertReviewSpec(spec: { activityId: string; rubricBaselineId?: string | null }): Promise<void>;
  listExecutionsByActivity(activityId: string): Promise<ReviewExecution[]>;
  /** 批量取多个活动的完整执行节点（含快照，项目看板用）；同一活动内顺序与 listExecutionsByActivity 一致。 */
  listExecutionsByActivityIds(activityIds: readonly string[]): Promise<ReviewExecution[]>;
  /**
   * 批量取多个活动的执行节点概要（不含三份快照）；同一活动内的顺序与 listExecutionsByActivity 一致。
   * 需要评分模型或材料快照时按单个活动或单个节点取。
   */
  listExecutionSummariesByActivityIds(
    activityIds: readonly string[],
  ): Promise<ReviewExecutionSummary[]>;
  findExecutionById(executionId: string): Promise<ReviewExecution | undefined>;
  findExecutionByIdForUpdate(executionId: string): Promise<ReviewExecution | undefined>;
  /** 批量查询给定执行 ID 中已完成评审确认的 ID 列表（单次 IN 查询，避免 N+1） */
  listConfirmedExecutionIds(executionIds: readonly string[]): Promise<string[]>;
  createExecutionWithExperts(input: {
    execution: Omit<ReviewExecution, 'createdAt' | 'updatedAt'>;
    experts: Array<{
      id: string;
      userId: string;
      assignMode: ExecutionAssignMode;
      assignedBy: string;
    }>;
  }): Promise<void>;
  updatePreparingExecution(
    executionId: string,
    patch: {
      rubricBaselineId?: string | null;
      rubricSnapshot?: HybridRubricSchemaDTO;
      sopSnapshot?: string;
      materialsSnapshot?: MaterialRef[];
      scoreCap?: number | null;
      experts?: Array<{
        id: string;
        userId: string;
        assignMode: ExecutionAssignMode;
        assignedBy: string;
      }>;
    },
  ): Promise<void>;
  startExecution(
    executionId: string,
    snapshot: {
      rubricSnapshot: HybridRubricSchemaDTO;
      sopSnapshot: string;
      materialsSnapshot: MaterialRef[];
    },
  ): Promise<void>;
  listExecutionAssignments(executionId: string): Promise<ExecutionExpertAssignment[]>;
  listExecutionAssignmentsWithUsers(executionId: string): Promise<ExecutionAssignmentWithUser[]>;
  findActiveExecutionAssignment(
    executionId: string,
    userId: string,
  ): Promise<ExecutionExpertAssignment | undefined>;
  /** 批量取多个执行节点上的全部专家指派（含已更换，按 assigned_at 升序）。 */
  listAssignmentsByExecutionIds(
    executionIds: readonly string[],
  ): Promise<ExecutionExpertAssignment[]>;
  /** 批量取多个执行节点上仍有效（ASSIGNED）的专家指派。 */
  listActiveAssignmentsByExecutionIds(
    executionIds: readonly string[],
  ): Promise<ExecutionExpertAssignment[]>;
  replaceExecutionExpert(params: {
    oldAssignmentId: string;
    executionId: string;
    newAssignmentId: string;
    newUserId: string;
    reason: string;
    actorId: string;
  }): Promise<void>;
  /** 执行节点上全部专家评分（每位专家至多一份，均为已提交）。 */
  listExecutionSubmissions(executionId: string): Promise<ExecutionSubmission[]>;
  listExecutionSubmissionsWithUsers(executionId: string): Promise<ExecutionSubmissionWithUser[]>;
  findExecutionSubmission(
    executionId: string,
    expertId: string,
  ): Promise<ExecutionSubmission | undefined>;
  /** 批量取多个执行节点上的专家评分。 */
  listSubmissionsByExecutionIds(executionIds: readonly string[]): Promise<ExecutionSubmission[]>;
  /** 提交专家评分；同一专家已提交过则整份覆盖并更新提交时间（id 保持不变）。 */
  upsertExecutionSubmission(input: {
    id: string;
    executionId: string;
    expertId: string;
    score: ExpertScoreDTO;
    overallComment: string;
    mode?: SubmissionMode;
    sheetFile?: ScoreSheetFileRef | null;
  }): Promise<void>;
  /** 执行节点上已录入的客观数据（结果在保存时已算出），按评估项排序，带录入人姓名。 */
  listExecutionObjectiveValues(executionId: string): Promise<ExecutionObjectiveValue[]>;
  /** 按评估项整条写入（已有则覆盖）。 */
  upsertExecutionObjectiveValues(
    executionId: string,
    rows: ExecutionObjectiveRowInput[],
  ): Promise<void>;
  /** 删除指定评估项的录入。 */
  deleteExecutionObjectiveValues(executionId: string, itemIds: string[]): Promise<void>;
  completeExecution(
    executionId: string,
    params: {
      submittedExpertCount: number;
      overallScore: OverallScoreDTO;
      summaryComment: string | null;
      completedBy: string;
    },
  ): Promise<void>;
  revokeOrAbortExecution(
    executionId: string,
    params: {
      lifecycleStatus: ExecutionLifecycleStatus;
      outcome: 'PASSED' | 'FAILED';
      revokedBy: string;
      reason: string;
      submittedExpertCount?: number;
      overallScore?: AbortedExecutionSummary;
    },
  ): Promise<void>;
  confirmExecution(
    executionId: string,
    params: {
      confirmBasis: ConfirmationBasis;
      confirmMaterials: ConfirmationMaterialRef[];
      confirmNote: string | null;
      confirmedBy: string;
      confirmedAt: string;
    },
  ): Promise<void>;
  listMyScoringExecutions(userId: string): Promise<MyScoringExecutionTodo[]>;
  listInFlightExecutionsForAdmin(): Promise<AdminExecutionTodo[]>;
}
