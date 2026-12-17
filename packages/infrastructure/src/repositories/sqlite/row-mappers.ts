import type {
  ExecutionAssignMode,
  ExecutionExpertAssignment,
  ExecutionLifecycleStatus,
  ExecutionObjectiveValue,
  ExecutionOverallScore,
  ExecutionSubmission,
  Review,
  ReviewExecution,
  ReviewExecutionSummary,
  ReviewKind,
  ReviewStatus,
  RubricRecord,
  RubricSourceType,
  RubricVersionSummary,
} from '../../../../domain/src/activities/review/types.ts';
import { sqliteTimeToIso } from '../../../../db/src/pg/converters.ts';
import type {
  PlatformRole,
  UserRecord,
  UserStatus,
  VisibilityScope,
} from '../../../../domain/src/common/types.ts';
import type { ModelConfigRecord } from '../../../../domain/src/ports/repositories.ts';
import type {
  DispatchParams,
  Task,
  TaskSourceType,
  TaskStatus,
  TaskType,
} from '../../../../domain/src/tasks/types.ts';
import type {
  Activity,
  ActivityStatus,
  ActivityType,
  MaterialRef,
  ProjectBatch,
  SkeletonProject,
  SkeletonStageDefinition,
} from '../../../../domain/src/skeleton/types.ts';
import type {
  ExecutionOutcome,
  ExpertScoreDTO,
  HybridRubricSchemaDTO,
} from '../../../../rubric-core/src/hybrid-types.ts';
import { parseJsonColumn } from '../json-column.ts';

/** 把查询结果的一行转成领域对象。SQLite 的时间是 TEXT，JSON 列是 TEXT。 */
export function mapUserRow(r: Record<string, any>): UserRecord {
  return {
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    empNo: r.emp_no,
    deptCode: r.dept_code,
    industryCode: r.industry_code,
    jobGrade: r.job_grade ?? null,
    isExpert: Boolean(r.is_expert),
    platformRole: r.platform_role as PlatformRole,
    status: r.status as UserStatus,
    failedLoginAttempts: Number(r.failed_login_attempts ?? 0),
    lockedUntil: sqliteTimeToIso(r.locked_until),
    mustChangePwd: Boolean(r.must_change_pwd),
    lastLoginAt: sqliteTimeToIso(r.last_login_at),
    createdAt: sqliteTimeToIso(r.created_at),
  };
}

export function mapModelRow(m: Record<string, any>): ModelConfigRecord {
  return {
    id: m.id,
    displayName: m.display_name,
    providerType: m.provider_type,
    priority: Number(m.priority),
    baseUrl: m.base_url,
    apiKeyEncrypted: m.api_key_encrypted,
    apiKeyMask: m.api_key_mask,
    modelName: m.model_name,
    defaultParams: parseJsonColumn<Record<string, unknown>>(
      'default_params_json',
      m.default_params_json,
      {},
    ),
    timeoutMs: Number(m.timeout_ms),
    isActive: Boolean(m.is_active),
    lastTestedAt: sqliteTimeToIso(m.last_tested_at),
    lastTestStatus: m.last_test_status ?? null,
    lastTestLatencyMs:
      m.last_test_latency_ms === null || m.last_test_latency_ms === undefined
        ? null
        : Number(m.last_test_latency_ms),
    createdAt: sqliteTimeToIso(m.created_at),
  };
}

export function mapStageRow(r: Record<string, any>): SkeletonStageDefinition {
  return {
    stageCode: r.stage_code,
    name: r.name,
    sortOrder: Number(r.sort_order),
    isActive: Boolean(r.is_active),
    projectStatusLabel: r.project_status_label ?? null,
    revision: Number(r.revision ?? 1),
  };
}

export function mapProjectRow(r: Record<string, any>): SkeletonProject {
  return {
    id: r.id,
    projectCode: r.project_code,
    name: r.name,
    description: r.description ?? null,
    deptCode: r.dept_code,
    industryCode: r.industry_code,
    ownerId: r.owner_id,
    currentStageCode: r.current_stage_code ?? null,
    visibilityScope: r.visibility_scope as VisibilityScope,
    batchId: r.batch_id ?? null,
    createdAt: sqliteTimeToIso(r.created_at),
    updatedAt: sqliteTimeToIso(r.updated_at),
  };
}

export function mapBatchRow(r: Record<string, any>): ProjectBatch {
  return {
    id: r.id,
    batchCode: r.batch_code,
    name: r.name,
    description: r.description ?? null,
    sortOrder: Number(r.sort_order ?? 1),
    createdAt: sqliteTimeToIso(r.created_at),
    updatedAt: sqliteTimeToIso(r.updated_at),
  };
}

export function mapReviewKindRow(r: Record<string, any>): ReviewKind {
  return {
    kindCode: r.kind_code,
    name: r.name,
    stageCode: r.stage_code,
    allowLateJoin: Boolean(r.allow_late_join),
    sortOrder: Number(r.sort_order ?? 1),
    isActive: Boolean(r.is_active),
    revision: Number(r.revision ?? 1),
  };
}

export function mapActivityRow(r: Record<string, any>): Activity {
  return {
    id: r.id,
    projectId: r.project_id,
    activityType: r.activity_type as ActivityType,
    stageCode: r.stage_code,
    stageName: r.stage_name,
    stageOrder: Number(r.stage_order),
    title: r.title,
    description: r.description ?? null,
    sortOrder: Number(r.sort_order),
    dependsOnActivityId: r.depends_on_activity_id ?? null,
    materials: parseJsonColumn<MaterialRef[]>('materials_json', r.materials_json, []),
    status: r.status as ActivityStatus,
    currentExecutionId: r.current_execution_id ?? null,
    createdBy: r.created_by,
    createdAt: sqliteTimeToIso(r.created_at),
    updatedAt: sqliteTimeToIso(r.updated_at),
    reviewId: r.review_id ?? null,
  };
}

export function mapReviewRow(r: Record<string, any>): Review {
  return {
    id: r.id,
    reviewCode: r.review_code,
    title: r.title,
    kindCode: r.kind_code,
    stageCode: r.stage_code,
    rubricId: r.rubric_id ?? null,
    rubricOwned: Boolean(r.rubric_owned),
    rubricConfirmedBy: r.rubric_confirmed_by ?? null,
    rubricConfirmedAt: sqliteTimeToIso(r.rubric_confirmed_at),
    derivedFromReviewId: r.derived_from_review_id ?? null,
    rubricLockUserId: r.rubric_lock_user_id ?? null,
    rubricLockExpiresAt: sqliteTimeToIso(r.rubric_lock_expires_at),
    materials: parseJsonColumn<MaterialRef[]>('materials_json', r.materials_json, []),
    status: r.status as ReviewStatus,
    dispatchParams: parseJsonColumn<DispatchParams | null>(
      'dispatch_params_json',
      r.dispatch_params_json,
      null,
    ),
    createdBy: r.created_by,
    createdAt: sqliteTimeToIso(r.created_at),
    updatedAt: sqliteTimeToIso(r.updated_at),
  };
}

export function mapTaskRow(r: Record<string, any>, projectIds: string[]): Task {
  return {
    id: r.id,
    taskType: r.task_type as TaskType,
    title: r.title,
    assigneeId: r.assignee_id,
    assigneeRole: r.assignee_role,
    sourceType: r.source_type as TaskSourceType,
    sourceId: r.source_id,
    status: r.status as TaskStatus,
    projectIds,
    createdBy: r.created_by,
    createdAt: sqliteTimeToIso(r.created_at),
    updatedAt: sqliteTimeToIso(r.updated_at),
  };
}

export function mapRubricRow(r: Record<string, any>): RubricRecord {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    version: Number(r.version),
    completedAt: sqliteTimeToIso(r.completed_at),
    sourceType: r.source_type as RubricSourceType,
    sourceMetaJson: parseJsonColumn<Record<string, unknown>>(
      'source_meta_json',
      r.source_meta_json,
      {},
    ),
    schemaJson: parseJsonColumn<HybridRubricSchemaDTO>(
      'schema_json',
      r.schema_json,
      {} as HybridRubricSchemaDTO,
    ),
    sopMarkdown: r.sop_markdown ?? '',
    createdBy: r.created_by,
    createdAt: sqliteTimeToIso(r.created_at),
    updatedAt: sqliteTimeToIso(r.updated_at),
  };
}

export function mapRubricVersionRow(r: Record<string, any>): RubricVersionSummary {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    version: Number(r.version),
    completed: !!r.completed_at,
    completedAt: sqliteTimeToIso(r.completed_at),
    ownerReviewId: r.completed_at ? null : (r.owner_review_id ?? null),
    sourceType: r.source_type as RubricSourceType,
    updatedAt: sqliteTimeToIso(r.updated_at),
    usedByReviewCount: Number(r.used_by_review_count ?? 0),
  };
}

/** 执行节点概要：不含三份快照（列表只读 EXECUTION_SUMMARY_COLUMNS）。 */
export function mapExecutionSummaryRow(r: Record<string, any>): ReviewExecutionSummary {
  return {
    id: r.id,
    activityId: r.activity_id,
    parentExecutionId: r.parent_execution_id ?? null,
    depth: Number(r.depth),
    sequenceNo: Number(r.sequence_no),
    lifecycleStatus: r.lifecycle_status as ExecutionLifecycleStatus,
    outcome: (r.outcome ?? null) as ExecutionOutcome | null,
    isRevoked: Boolean(r.is_revoked),
    revokeReason: r.revoke_reason ?? null,
    revokedBy: r.revoked_by ?? null,
    revokedAt: sqliteTimeToIso(r.revoked_at),
    rubricId: r.rubric_id ?? null,
    scoreCap: r.score_cap === null || r.score_cap === undefined ? null : Number(r.score_cap),
    submittedExpertCount:
      r.submitted_expert_count === null || r.submitted_expert_count === undefined
        ? null
        : Number(r.submitted_expert_count),
    totalScore:
      r.total_score === null || r.total_score === undefined ? null : Number(r.total_score),
    finalScore:
      r.final_score === null || r.final_score === undefined ? null : Number(r.final_score),
    isCapped: r.is_capped === null || r.is_capped === undefined ? null : Boolean(r.is_capped),
    overallScore: r.overall_score_json
      ? parseJsonColumn<ExecutionOverallScore>('overall_score_json', r.overall_score_json, {
          abortedBeforeCompletion: true,
          items: [],
        })
      : null,
    summaryComment: r.summary_comment ?? null,
    completedBy: r.completed_by ?? null,
    completedAt: sqliteTimeToIso(r.completed_at),
    createdBy: r.created_by,
    createdAt: sqliteTimeToIso(r.created_at),
    updatedAt: sqliteTimeToIso(r.updated_at),
  };
}

export function mapExecutionRow(r: Record<string, any>): ReviewExecution {
  return {
    ...mapExecutionSummaryRow(r),
    rubricSnapshot: parseJsonColumn<HybridRubricSchemaDTO>(
      'rubric_snapshot_json',
      r.rubric_snapshot_json,
      {} as HybridRubricSchemaDTO,
    ),
    sopSnapshot: r.sop_snapshot ?? '',
    materialsSnapshot: parseJsonColumn<MaterialRef[]>(
      'materials_snapshot_json',
      r.materials_snapshot_json,
      [],
    ),
  };
}

export function mapAssignmentRow(r: Record<string, any>): ExecutionExpertAssignment {
  return {
    id: r.id,
    executionId: r.execution_id,
    userId: r.user_id,
    assignMode: r.assign_mode as ExecutionAssignMode,
    status: r.status as 'ASSIGNED' | 'REPLACED',
    replacedByUserId: r.replaced_by_user_id ?? null,
    replaceReason: r.replace_reason ?? null,
    assignedBy: r.assigned_by,
    assignedAt: sqliteTimeToIso(r.assigned_at),
  };
}

export function mapSubmissionRow(r: Record<string, any>): ExecutionSubmission {
  return {
    id: r.id,
    executionId: r.execution_id,
    expertId: r.expert_id,
    score: parseJsonColumn<ExpertScoreDTO>('score_json', r.score_json, {
      items: [],
      overallComment: '',
    }),
    overallComment: r.overall_comment ?? '',
    submittedAt: sqliteTimeToIso(r.submitted_at),
  };
}

export function mapObjectiveRow(r: Record<string, any>): ExecutionObjectiveValue {
  return {
    executionId: r.execution_id,
    itemId: r.item_id,
    notApplicable: Boolean(r.not_applicable),
    target: r.target_count === null || r.target_count === undefined ? null : Number(r.target_count),
    actual: r.actual_count === null || r.actual_count === undefined ? null : Number(r.actual_count),
    resultScore:
      r.result_score === null || r.result_score === undefined ? null : Number(r.result_score),
    resultPassed:
      r.result_passed === null || r.result_passed === undefined ? null : Boolean(r.result_passed),
    comment: r.comment ?? '',
    enteredBy: r.entered_by,
    enteredByName: r.entered_by_name ?? undefined,
    enteredAt: sqliteTimeToIso(r.entered_at),
  };
}
