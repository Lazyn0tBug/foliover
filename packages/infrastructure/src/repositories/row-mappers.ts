import type {
  ExecutionAssignMode,
  ExecutionExpertAssignment,
  ExecutionLifecycleStatus,
  ExecutionObjectiveValue,
  ExecutionOverallScore,
  ExecutionSubmission,
  Review,
  ReviewActivitySpec,
  ReviewExecution,
  ReviewExecutionSummary,
  ReviewStatus,
  RubricBaseline,
  RubricBaselineKind,
  RubricBaselineSummary,
  RubricModel,
  RubricSourceType,
  ScoreSheetFileRef,
  SubmissionMode,
} from '../../../domain/src/review/types.ts';
import type { UserRecord, UserStatus, VisibilityScope } from '../../../domain/src/common/types.ts';
import type {
  ConfirmationBasis,
  ConfirmationMaterialRef,
} from '../../../domain/src/tasks/confirmations.ts';
import { parseReviewRule } from '../../../domain/src/review/review-rules.ts';
import type { ModelConfigRecord } from '../../../domain/src/ports/models.ts';
import type {
  DispatchParams,
  ReviewAssignment,
  ReviewAssignmentSourceType,
  ReviewAssignmentStatus,
  ReviewAssignmentType,
} from '../../../domain/src/review/assignments/types.ts';
import type {
  Activity,
  ActivityStatus,
  ActivityType,
  MaterialRef,
  ProjectSet,
  SkeletonProject,
} from '../../../domain/src/research/types.ts';
import type {
  ExecutionOutcome,
  ExpertScoreDTO,
  HybridRubricSchemaDTO,
} from '../../../rubric-core/src/hybrid-types.ts';

/**
 * 两种数据库读出的值只在两处不同：时间列（SQLite 是不带时区的 UTC 文本，PostgreSQL 是 timestamptz）
 * 与 JSON 列（SQLite 是 TEXT，要解析；PostgreSQL 的 jsonb 已由驱动解析）。其余转换（布尔、数字、可空字段）写法相同。
 * 所以行到领域对象的转换只写一份，两处差异由各自的 RowCodec 提供（sqlite/row-mappers.ts、pg/row-mappers.ts）。
 * 新增字段只改这里，两种数据库不会一边漏掉。
 */
export interface RowCodec {
  /** 可空的时间列，转成 ISO 8601 UTC；空值为 null */
  time(raw: unknown): string | null;
  /** 不可空的时间列，转成 ISO 8601 UTC */
  timeRequired(raw: unknown): string;
  /** JSON 列；空值返回 fallback。column 只用于记录坏数据的日志 */
  json<T>(column: string, raw: unknown, fallback: T): T;
}

export function createRowMappers(c: RowCodec) {
  function mapUserRow(r: Record<string, any>): UserRecord {
    return {
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      empNo: r.emp_no,
      deptCode: r.dept_code,
      industryCode: r.industry_code,
      jobGrade: r.job_grade ?? null,
      accountKind: r.account_kind === 'ADMIN' ? 'ADMIN' : 'PERSON',
      isLeader: Boolean(r.is_leader),
      isBizAdmin: Boolean(r.is_biz_admin),
      isExpert: Boolean(r.is_expert),
      status: r.status as UserStatus,
      failedLoginAttempts: Number(r.failed_login_attempts ?? 0),
      lockedUntil: c.time(r.locked_until),
      mustChangePwd: Boolean(r.must_change_pwd),
      lastLoginAt: c.time(r.last_login_at),
      createdAt: c.timeRequired(r.created_at),
    };
  }

  function mapModelRow(m: Record<string, any>): ModelConfigRecord {
    return {
      id: m.id,
      displayName: m.display_name,
      providerType: m.provider_type,
      priority: Number(m.priority),
      baseUrl: m.base_url,
      apiKeyEncrypted: m.api_key_encrypted,
      apiKeyMask: m.api_key_mask,
      modelName: m.model_name,
      defaultParams: c.json<Record<string, unknown>>(
        'default_params_json',
        m.default_params_json,
        {},
      ),
      timeoutMs: Number(m.timeout_ms),
      isActive: Boolean(m.is_active),
      lastTestedAt: c.time(m.last_tested_at),
      lastTestStatus: m.last_test_status ?? null,
      lastTestLatencyMs:
        m.last_test_latency_ms === null || m.last_test_latency_ms === undefined
          ? null
          : Number(m.last_test_latency_ms),
      lastCallOkAt: c.time(m.last_call_ok_at),
      lastCallFailedAt: c.time(m.last_call_failed_at),
      lastCallError: m.last_call_error ?? null,
      consecutiveCallFailures: Number(m.consecutive_call_failures ?? 0),
      createdAt: c.timeRequired(m.created_at),
    };
  }

  function mapProjectRow(r: Record<string, any>): SkeletonProject {
    return {
      id: r.id,
      projectCode: r.project_code,
      name: r.name,
      description: r.description ?? null,
      deptCode: r.dept_code,
      industryCode: r.industry_code,
      ownerId: r.owner_id,
      visibilityScope: r.visibility_scope as VisibilityScope,
      projectSetId: r.project_set_id ?? null,
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  function mapProjectSetRow(r: Record<string, any>): ProjectSet {
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description ?? null,
      sortOrder: Number(r.sort_order ?? 1),
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  function mapActivityRow(r: Record<string, any>): Activity {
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
      materials: c.json<MaterialRef[]>('materials_json', r.materials_json, []),
      status: r.status as ActivityStatus,
      currentExecutionId: r.current_execution_id ?? null,
      createdBy: r.created_by,
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
      reviewId: r.review_id ?? null,
    };
  }

  function mapReviewRow(r: Record<string, any>): Review {
    return {
      id: r.id,
      reviewCode: r.review_code,
      title: r.title,
      kindCode: r.kind_code,
      stageCode: r.stage_code,
      taskId: r.task_id ?? null,
      derivedFromReviewId: r.derived_from_review_id ?? null,
      reviewModelId: r.review_model_id ? String(r.review_model_id) : null,
      reviewRule: parseReviewRule(c.json<unknown>('review_rule_json', r.review_rule_json, null)),
      expertGroupId: r.expert_group_id ? String(r.expert_group_id) : null,
      materials: c.json<MaterialRef[]>('materials_json', r.materials_json, []),
      status: r.status as ReviewStatus,
      dispatchParams: c.json<DispatchParams | null>(
        'dispatch_params_json',
        r.dispatch_params_json,
        null,
      ),
      createdBy: r.created_by,
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  function mapTaskRow(r: Record<string, any>, projectIds: string[]): ReviewAssignment {
    return {
      id: r.id,
      taskType: r.task_type as ReviewAssignmentType,
      title: r.title,
      assigneeId: r.assignee_id,
      assigneeRole: r.assignee_role,
      sourceType: r.source_type as ReviewAssignmentSourceType,
      sourceId: r.source_id,
      status: r.status as ReviewAssignmentStatus,
      projectIds,
      createdBy: r.created_by,
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  function mapRubricModelRow(r: Record<string, any>): RubricModel {
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      boundReviewId: r.bound_review_id ?? null,
      createdBy: r.created_by,
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  /** 基线概要：基线行加上评分模型的 code、name（rubric_code、rubric_name）与评审的编码、标题、种类。 */
  function mapRubricBaselineSummaryRow(r: Record<string, any>): RubricBaselineSummary {
    return {
      id: r.id,
      rubricId: r.rubric_id,
      code: r.rubric_code,
      name: r.rubric_name,
      kind: r.kind as RubricBaselineKind,
      reviewId: r.review_id ?? null,
      frozenAt: c.time(r.frozen_at),
      revision: Number(r.revision),
      confirmedBy: r.confirmed_by ?? null,
      confirmedAt: c.time(r.confirmed_at),
      confirmedRevision:
        r.confirmed_revision === null || r.confirmed_revision === undefined
          ? null
          : Number(r.confirmed_revision),
      copiedFromBaselineId: r.copied_from_baseline_id ?? null,
      sourceType: r.source_type as RubricSourceType,
      createdBy: r.created_by,
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
      reviewCode: r.review_code ?? null,
      reviewTitle: r.review_title ?? null,
      reviewKindCode: r.review_kind_code ?? null,
    };
  }

  function mapRubricBaselineRow(r: Record<string, any>): RubricBaseline {
    const {
      reviewCode: _c,
      reviewTitle: _t,
      reviewKindCode: _k,
      ...head
    } = mapRubricBaselineSummaryRow(r);
    return {
      ...head,
      sourceMetaJson: c.json<Record<string, unknown>>('source_meta_json', r.source_meta_json, {}),
      schemaJson: c.json<HybridRubricSchemaDTO>(
        'schema_json',
        r.schema_json,
        {} as HybridRubricSchemaDTO,
      ),
      sopMarkdown: r.sop_markdown ?? '',
    };
  }

  function mapReviewSpecRow(r: Record<string, any>): ReviewActivitySpec {
    return {
      activityId: r.activity_id,
      rubricBaselineId: r.rubric_baseline_id ?? null,
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  /** 执行节点概要：不含三份快照（列表只读 EXECUTION_SUMMARY_COLUMNS）。 */
  function mapExecutionSummaryRow(r: Record<string, any>): ReviewExecutionSummary {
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
      revokedAt: c.time(r.revoked_at),
      rubricBaselineId: r.rubric_baseline_id ?? null,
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
        ? c.json<ExecutionOverallScore>('overall_score_json', r.overall_score_json, {
            abortedBeforeCompletion: true,
            items: [],
          })
        : null,
      summaryComment: r.summary_comment ?? null,
      completedBy: r.completed_by ?? null,
      completedAt: c.time(r.completed_at),
      confirmBasis: r.confirm_basis ? (String(r.confirm_basis) as ConfirmationBasis) : null,
      confirmMaterials: c.json<ConfirmationMaterialRef[]>(
        'confirm_material_refs_json',
        r.confirm_material_refs_json,
        [],
      ),
      confirmNote: r.confirm_note ?? null,
      confirmedBy: r.confirmed_by ?? null,
      confirmedAt: c.time(r.confirmed_at),
      createdBy: r.created_by,
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  function mapExecutionRow(r: Record<string, any>): ReviewExecution {
    return {
      ...mapExecutionSummaryRow(r),
      rubricSnapshot: c.json<HybridRubricSchemaDTO>(
        'rubric_snapshot_json',
        r.rubric_snapshot_json,
        {} as HybridRubricSchemaDTO,
      ),
      sopSnapshot: r.sop_snapshot ?? '',
      materialsSnapshot: c.json<MaterialRef[]>(
        'materials_snapshot_json',
        r.materials_snapshot_json,
        [],
      ),
    };
  }

  function mapAssignmentRow(r: Record<string, any>): ExecutionExpertAssignment {
    return {
      id: r.id,
      executionId: r.execution_id,
      userId: r.user_id,
      assignMode: r.assign_mode as ExecutionAssignMode,
      status: r.status as 'ASSIGNED' | 'REPLACED',
      replacedByUserId: r.replaced_by_user_id ?? null,
      replaceReason: r.replace_reason ?? null,
      assignedBy: r.assigned_by,
      assignedAt: c.timeRequired(r.assigned_at),
    };
  }

  function mapSubmissionRow(r: Record<string, any>): ExecutionSubmission {
    return {
      id: r.id,
      executionId: r.execution_id,
      expertId: r.expert_id,
      score: c.json<ExpertScoreDTO>('score_json', r.score_json, {
        items: [],
        overallComment: '',
      }),
      overallComment: r.overall_comment ?? '',
      mode: (r.submission_mode === 'UPLOAD' ? 'UPLOAD' : 'ONLINE') as SubmissionMode,
      sheetFile: r.sheet_file_json
        ? c.json<ScoreSheetFileRef | null>('sheet_file_json', r.sheet_file_json, null)
        : null,
      submittedAt: c.timeRequired(r.submitted_at),
    };
  }

  function mapObjectiveRow(r: Record<string, any>): ExecutionObjectiveValue {
    return {
      executionId: r.execution_id,
      itemId: r.item_id,
      notApplicable: Boolean(r.not_applicable),
      target:
        r.target_count === null || r.target_count === undefined ? null : Number(r.target_count),
      actual:
        r.actual_count === null || r.actual_count === undefined ? null : Number(r.actual_count),
      resultScore:
        r.result_score === null || r.result_score === undefined ? null : Number(r.result_score),
      resultPassed:
        r.result_passed === null || r.result_passed === undefined ? null : Boolean(r.result_passed),
      comment: r.comment ?? '',
      enteredBy: r.entered_by,
      enteredByName: r.entered_by_name ?? undefined,
      enteredAt: c.timeRequired(r.entered_at),
    };
  }

  return {
    mapUserRow,
    mapModelRow,
    mapProjectRow,
    mapProjectSetRow,
    mapActivityRow,
    mapReviewRow,
    mapTaskRow,
    mapRubricModelRow,
    mapRubricBaselineRow,
    mapRubricBaselineSummaryRow,
    mapReviewSpecRow,
    mapExecutionSummaryRow,
    mapExecutionRow,
    mapAssignmentRow,
    mapSubmissionRow,
    mapObjectiveRow,
  };
}
