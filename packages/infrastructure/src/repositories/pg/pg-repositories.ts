import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Sql } from 'postgres';
import { UpdateBuilder } from '../update-builder.ts';
import { DASHBOARD_ANALYSIS_HEAD_COLUMNS, EXECUTION_SUMMARY_COLUMNS } from '../columns.ts';
import { readJsonbColumn } from '../json-column.ts';
import { createLogThrottle, log } from '../../logger.ts';
import {
  parsePgDumpMajorVersion,
  parseServerMajorVersionNum,
  toIsoString,
  toIsoStringRequired,
} from '../../../../db/src/pg/converters.ts';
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
  ReviewKind,
  ReviewStatus,
  RubricRecord,
  RubricSourceType,
  RubricVersionSummary,
} from '../../../../domain/src/activities/review/types.ts';
import type {
  DashboardAnalysisHead,
  DashboardAnalysisOutput,
  DashboardAnalysisRecord,
  DashboardAnalysisScope,
} from '../../../../domain/src/activities/review/dashboard-analysis.ts';
import { DomainError } from '../../../../domain/src/common/errors.ts';
import type {
  PlatformRole,
  UserRecord,
  UserStatus,
  VisibilityScope,
} from '../../../../domain/src/common/types.ts';
import type {
  AdminRepository,
  AgentTraceRepository,
  AuditLogItemRecord,
  AuditRepository,
  AuthRepository,
  ConfigItemRecord,
  DatabaseMaintenancePort,
  DictItemRecord,
  ExpertListItem,
  ModelConfigRecord,
  NotificationRecord,
  ProjectMemberDetail,
  SessionWithUserRecord,
  UserAuthRecord,
} from '../../../../domain/src/ports/repositories.ts';
import type {
  ActivityRepository,
  AdminExecutionTodo,
  ExecutionAssignmentWithUser,
  ExecutionSubmissionWithUser,
  MyScoringExecutionTodo,
  ProjectBatchRepository,
  ReviewExecutionRepository,
  ReviewKindRepository,
  ReviewRepository,
  RubricRepository,
  SkeletonProjectListItem,
  SkeletonProjectRepository,
  StageCatalogRepository,
  NotificationRepository,
  RepositoryBundle,
  RepositoryContext,
  TaskRepository,
  DashboardAnalysisRepository,
  DashboardRepository,
} from '../../../../domain/src/ports/repository-context.ts';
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
import { pgDumpInvocation } from './pg-dump.ts';
import { childProcessEnv } from '../../env.ts';

const execFileAsync = promisify(execFile);
// 备份客户端检查在监控页每次打开时都会跑，同一问题一小时只记一条
const backupCheckThrottle = createLogThrottle(60 * 60 * 1000);

function mapUserRow(r: Record<string, any>): UserRecord {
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
    lockedUntil: toIsoString(r.locked_until),
    mustChangePwd: Boolean(r.must_change_pwd),
    lastLoginAt: toIsoString(r.last_login_at),
    createdAt: toIsoStringRequired(r.created_at),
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
    defaultParams: readJsonbColumn<Record<string, unknown>>(m.default_params_json, {}),
    timeoutMs: Number(m.timeout_ms),
    isActive: Boolean(m.is_active),
    lastTestedAt: toIsoString(m.last_tested_at),
    lastTestStatus: m.last_test_status ?? null,
    lastTestLatencyMs:
      m.last_test_latency_ms === null || m.last_test_latency_ms === undefined
        ? null
        : Number(m.last_test_latency_ms),
    createdAt: toIsoStringRequired(m.created_at),
  };
}

function mapStageRow(r: Record<string, any>): SkeletonStageDefinition {
  return {
    stageCode: r.stage_code,
    name: r.name,
    sortOrder: Number(r.sort_order),
    isActive: Boolean(r.is_active),
    revision: Number(r.revision ?? 1),
    projectStatusLabel: r.project_status_label ?? null,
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
    currentStageCode: r.current_stage_code ?? null,
    visibilityScope: r.visibility_scope as VisibilityScope,
    batchId: r.batch_id ?? null,
    createdAt: toIsoStringRequired(r.created_at),
    updatedAt: toIsoStringRequired(r.updated_at),
  };
}

function mapBatchRow(r: Record<string, any>): ProjectBatch {
  return {
    id: r.id,
    batchCode: r.batch_code,
    name: r.name,
    description: r.description ?? null,
    sortOrder: Number(r.sort_order ?? 1),
    createdAt: toIsoStringRequired(r.created_at),
    updatedAt: toIsoStringRequired(r.updated_at),
  };
}

function mapReviewKindRow(r: Record<string, any>): ReviewKind {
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
    materials: readJsonbColumn<MaterialRef[]>(r.materials_json, []),
    status: r.status as ActivityStatus,
    currentExecutionId: r.current_execution_id ?? null,
    createdBy: r.created_by,
    createdAt: toIsoStringRequired(r.created_at),
    updatedAt: toIsoStringRequired(r.updated_at),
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
    rubricId: r.rubric_id ?? null,
    rubricOwned: Boolean(r.rubric_owned),
    rubricConfirmedBy: r.rubric_confirmed_by ?? null,
    rubricConfirmedAt: toIsoString(r.rubric_confirmed_at),
    derivedFromReviewId: r.derived_from_review_id ?? null,
    rubricLockUserId: r.rubric_lock_user_id ?? null,
    rubricLockExpiresAt: toIsoString(r.rubric_lock_expires_at),
    materials: readJsonbColumn<MaterialRef[]>(r.materials_json, []),
    status: r.status as ReviewStatus,
    dispatchParams: readJsonbColumn<DispatchParams | null>(r.dispatch_params_json, null),
    createdBy: r.created_by,
    createdAt: toIsoStringRequired(r.created_at),
    updatedAt: toIsoStringRequired(r.updated_at),
  };
}

function mapTaskRow(r: Record<string, any>, projectIds: string[]): Task {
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
    createdAt: toIsoStringRequired(r.created_at),
    updatedAt: toIsoStringRequired(r.updated_at),
  };
}

function mapRubricRow(r: Record<string, any>): RubricRecord {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    version: Number(r.version),
    completedAt: toIsoString(r.completed_at),
    sourceType: r.source_type as RubricSourceType,
    sourceMetaJson: readJsonbColumn<Record<string, unknown>>(r.source_meta_json, {}),
    schemaJson: readJsonbColumn<HybridRubricSchemaDTO>(r.schema_json, {} as HybridRubricSchemaDTO),
    sopMarkdown: r.sop_markdown ?? '',
    createdBy: r.created_by,
    createdAt: toIsoStringRequired(r.created_at),
    updatedAt: toIsoStringRequired(r.updated_at),
  };
}

function mapRubricVersionRow(r: Record<string, any>): RubricVersionSummary {
  const completedAt = toIsoString(r.completed_at);
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    version: Number(r.version),
    completed: !!completedAt,
    completedAt,
    ownerReviewId: completedAt ? null : (r.owner_review_id ?? null),
    sourceType: r.source_type as RubricSourceType,
    updatedAt: toIsoStringRequired(r.updated_at),
    usedByReviewCount: Number(r.used_by_review_count ?? 0),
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
    revokedAt: toIsoString(r.revoked_at),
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
      ? readJsonbColumn<ExecutionOverallScore>(r.overall_score_json, {
          abortedBeforeCompletion: true,
          items: [],
        })
      : null,
    summaryComment: r.summary_comment ?? null,
    completedBy: r.completed_by ?? null,
    completedAt: toIsoString(r.completed_at),
    createdBy: r.created_by,
    createdAt: toIsoStringRequired(r.created_at),
    updatedAt: toIsoStringRequired(r.updated_at),
  };
}

function mapExecutionRow(r: Record<string, any>): ReviewExecution {
  return {
    ...mapExecutionSummaryRow(r),
    rubricSnapshot: readJsonbColumn<HybridRubricSchemaDTO>(
      r.rubric_snapshot_json,
      {} as HybridRubricSchemaDTO,
    ),
    sopSnapshot: r.sop_snapshot ?? '',
    materialsSnapshot: readJsonbColumn<MaterialRef[]>(r.materials_snapshot_json, []),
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
    assignedAt: toIsoStringRequired(r.assigned_at),
  };
}

function mapSubmissionRow(r: Record<string, any>): ExecutionSubmission {
  return {
    id: r.id,
    executionId: r.execution_id,
    expertId: r.expert_id,
    score: readJsonbColumn<ExpertScoreDTO>(r.score_json, {
      items: [],
      overallComment: '',
    }),
    overallComment: r.overall_comment ?? '',
    submittedAt: toIsoStringRequired(r.submitted_at),
  };
}

function mapObjectiveRow(r: Record<string, any>): ExecutionObjectiveValue {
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
    enteredAt: toIsoStringRequired(r.entered_at),
  };
}

export function createPgRepositoryContext(sql: Sql, databaseUrl: string): RepositoryContext {
  const buildBundle = (q: Sql): RepositoryBundle => {
    const auth: AuthRepository = {
      async findSessionWithUserByTokenHash(tokenHash): Promise<SessionWithUserRecord | undefined> {
        const rows = await q<Record<string, any>[]>`
          SELECT s.id AS session_id, s.expires_at, s.revoked_at,
                 u.id, u.username, u.display_name, u.emp_no, u.dept_code, u.industry_code, u.job_grade,
                 u.is_expert, u.platform_role, u.status, u.failed_login_attempts, u.locked_until,
                 u.must_change_pwd, u.last_login_at, u.created_at
          FROM sys_session s
          JOIN sys_user u ON u.id = s.user_id
          WHERE s.token_hash = ${tokenHash}
        `;
        const row = rows[0];
        if (!row) return undefined;
        return {
          sessionId: row.session_id,
          expiresAt: toIsoStringRequired(row.expires_at),
          revokedAt: toIsoString(row.revoked_at),
          user: mapUserRow(row),
        };
      },

      async findUserAuthByUsername(username): Promise<UserAuthRecord | undefined> {
        const rows = await q<
          Record<string, any>[]
        >`SELECT * FROM sys_user WHERE username = ${username}`;
        const row = rows[0];
        if (!row) return undefined;
        return { user: mapUserRow(row), passwordHash: row.password_hash };
      },

      async findUserPasswordHash(userId) {
        const rows = await q<
          { password_hash: string }[]
        >`SELECT password_hash FROM sys_user WHERE id = ${userId}`;
        return rows[0]?.password_hash;
      },

      async recordFailedLogin(userId, maxAttempts, lockedUntilIfReached) {
        // 在库内加 1，并发的失败登录各自累加，不会因为读到同一个旧值而漏算。
        const rows = await q<{ failed_login_attempts: number }[]>`
          UPDATE sys_user
          SET failed_login_attempts = failed_login_attempts + 1,
              locked_until = CASE
                WHEN failed_login_attempts + 1 >= ${maxAttempts}
                  THEN ${lockedUntilIfReached}::timestamptz
                ELSE locked_until
              END,
              updated_at = NOW()
          WHERE id = ${userId}
          RETURNING failed_login_attempts
        `;
        const attempts = Number(rows[0]?.failed_login_attempts ?? 0);
        return { attempts, locked: attempts >= maxAttempts };
      },

      async upgradePasswordHash(userId, passwordHash) {
        await q`UPDATE sys_user SET password_hash = ${passwordHash}, updated_at = NOW() WHERE id = ${userId}`;
      },

      async recordLoginSuccessAndCreateSession(userId, session) {
        await q`
          UPDATE sys_user
          SET failed_login_attempts = 0, locked_until = NULL, last_login_at = NOW(), updated_at = NOW()
          WHERE id = ${userId}
        `;
        await q`
          INSERT INTO sys_session (id, user_id, token_hash, ip_address, user_agent, expires_at)
          VALUES (${session.id}, ${userId}, ${session.tokenHash}, ${session.ipAddress ?? null}, ${session.userAgent ?? null}, ${session.expiresAt}::timestamptz)
        `;
      },

      async revokeSessionById(sessionId) {
        await q`UPDATE sys_session SET revoked_at = NOW() WHERE id = ${sessionId}`;
      },

      async revokeActiveSessionsForUser(userId, exceptSessionId) {
        if (exceptSessionId) {
          await q`
            UPDATE sys_session SET revoked_at = NOW()
            WHERE user_id = ${userId} AND revoked_at IS NULL AND id <> ${exceptSessionId}
          `;
          return;
        }
        await q`UPDATE sys_session SET revoked_at = NOW() WHERE user_id = ${userId} AND revoked_at IS NULL`;
      },

      async updatePasswordAndClearMustChange(userId, passwordHash) {
        await q`
          UPDATE sys_user
          SET password_hash = ${passwordHash}, must_change_pwd = false, updated_at = NOW()
          WHERE id = ${userId}
        `;
      },
    };

    const admin: AdminRepository = {
      async getConfigValue<T>(key: string, fallback: T): Promise<T> {
        const rows = await q<
          { config_value: unknown }[]
        >`SELECT config_value FROM sys_config WHERE config_key = ${key}`;
        if (!rows[0]) return fallback;
        return readJsonbColumn<T>(rows[0].config_value, fallback);
      },

      async listConfigs(): Promise<ConfigItemRecord[]> {
        const rows = await q<
          Record<string, any>[]
        >`SELECT * FROM sys_config ORDER BY config_key ASC`;
        return rows.map((r) => ({
          configKey: r.config_key,
          value: readJsonbColumn(r.config_value, null),
          description: r.description ?? null,
          updatedAt: toIsoStringRequired(r.updated_at),
        }));
      },

      async upsertConfig(configKey, value, actorId) {
        await q`
          INSERT INTO sys_config (config_key, config_value, updated_by, updated_at)
          VALUES (${configKey}, ${q.json(value as any)}, ${actorId}, NOW())
          ON CONFLICT (config_key) DO UPDATE SET
            config_value = EXCLUDED.config_value,
            updated_by = EXCLUDED.updated_by,
            updated_at = NOW()
        `;
      },

      async listDicts(dictType, includeInactive): Promise<DictItemRecord[]> {
        const rows = includeInactive
          ? await q<Record<string, any>[]>`
              SELECT id, dict_type, dict_code, dict_label, sort_order, extra_json, is_active
              FROM sys_dict
              WHERE dict_type = ${dictType}
              ORDER BY sort_order ASC, dict_code ASC
            `
          : await q<Record<string, any>[]>`
              SELECT id, dict_type, dict_code, dict_label, sort_order, extra_json, is_active
              FROM sys_dict
              WHERE dict_type = ${dictType} AND is_active = true
              ORDER BY sort_order ASC, dict_code ASC
            `;
        return rows.map((r) => ({
          id: r.id,
          dictType: r.dict_type,
          code: r.dict_code,
          label: r.dict_label,
          sortOrder: Number(r.sort_order),
          extra: readJsonbColumn<Record<string, unknown>>(r.extra_json, {}),
          isActive: Boolean(r.is_active),
        }));
      },

      async upsertDict(input) {
        await q`
          INSERT INTO sys_dict (id, dict_type, dict_code, dict_label, sort_order, extra_json, is_active)
          VALUES (${input.id}, ${input.dictType}, ${input.dictCode}, ${input.dictLabel}, ${input.sortOrder}, ${q.json(input.extra as any)}, ${input.isActive})
          ON CONFLICT (dict_type, dict_code) DO UPDATE SET
            dict_label = EXCLUDED.dict_label,
            sort_order = EXCLUDED.sort_order,
            extra_json = EXCLUDED.extra_json,
            is_active = EXCLUDED.is_active
        `;
      },

      async listUsers(filter) {
        const conditions: string[] = ['1=1'];
        const args: any[] = [];
        if (filter.keyword) {
          const idx = args.length + 1;
          conditions.push(
            `(username ILIKE $${idx} OR display_name ILIKE $${idx} OR COALESCE(emp_no, '') ILIKE $${idx})`,
          );
          args.push(`%${filter.keyword}%`);
        }
        if (filter.deptCode) {
          args.push(filter.deptCode);
          conditions.push(`dept_code = $${args.length}`);
        }
        if (filter.industryCode) {
          args.push(filter.industryCode);
          conditions.push(`industry_code = $${args.length}`);
        }
        if (filter.platformRole) {
          args.push(filter.platformRole);
          conditions.push(`platform_role = $${args.length}`);
        }
        if (typeof filter.isExpert === 'boolean') {
          args.push(filter.isExpert);
          conditions.push(`is_expert = $${args.length}`);
        }
        if (filter.status) {
          args.push(filter.status);
          conditions.push(`status = $${args.length}`);
        }
        const whereSql = conditions.join(' AND ');
        const countRows = await q.unsafe<{ total: number }[]>(
          `SELECT COUNT(*)::int AS total FROM sys_user WHERE ${whereSql}`,
          args,
        );
        const limitIdx = args.length + 1;
        const offsetIdx = args.length + 2;
        const rows = await q.unsafe<Record<string, any>[]>(
          `SELECT * FROM sys_user WHERE ${whereSql} ORDER BY created_at DESC LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
          [...args, filter.pageSize, (filter.page - 1) * filter.pageSize],
        );
        return { items: rows.map(mapUserRow), total: Number(countRows[0]?.total ?? 0) };
      },

      async countUsersByRole() {
        const rows = await q<{ platform_role: PlatformRole; c: number }[]>`
          SELECT platform_role, COUNT(*)::int AS c FROM sys_user GROUP BY platform_role
        `;
        const counts: Record<PlatformRole, number> = { SYS_ADMIN: 0, BIZ_ADMIN: 0, USER: 0 };
        for (const r of rows) {
          if (r.platform_role in counts) {
            counts[r.platform_role] = Number(r.c);
          }
        }
        return counts;
      },

      async listExperts(filter) {
        const conditions: string[] = ['1=1'];
        const args: any[] = [];
        if (!filter.includeNonExperts) {
          conditions.push(`u.is_expert = true`);
        }
        if (filter.industryCode) {
          args.push(filter.industryCode);
          conditions.push(`u.industry_code = $${args.length}`);
        }
        if (filter.keyword) {
          args.push(`%${filter.keyword}%`);
          conditions.push(
            `(u.username ILIKE $${args.length} OR u.display_name ILIKE $${args.length})`,
          );
        }
        const whereSql = conditions.join(' AND ');
        const rows = await q.unsafe<Record<string, any>[]>(
          `SELECT u.id, u.username, u.display_name, u.dept_code, u.industry_code, u.is_expert,
             (
               SELECT COUNT(*)::int
               FROM review_execution_expert ee
               JOIN review_execution e ON e.id = ee.execution_id
               WHERE ee.user_id = u.id AND ee.status = 'ASSIGNED' AND e.lifecycle_status = 'SCORING' AND e.is_revoked = false
             ) AS pending_count
           FROM sys_user u
           WHERE ${whereSql}
           ORDER BY u.is_expert DESC, u.display_name ASC`,
          args,
        );
        return rows.map((r): ExpertListItem => ({
          userId: r.id,
          username: r.username,
          displayName: r.display_name,
          deptCode: r.dept_code,
          industryCode: r.industry_code,
          isExpert: Boolean(r.is_expert),
          pendingCount: Number(r.pending_count ?? 0),
        }));
      },

      async updateExpertStatus(userId, isExpert) {
        await q`UPDATE sys_user SET is_expert = ${isExpert}, updated_at = NOW() WHERE id = ${userId}`;
      },

      async findUserById(userId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM sys_user WHERE id = ${userId}`;
        return rows[0] ? mapUserRow(rows[0]) : undefined;
      },

      async findUsersByIds(userIds) {
        if (userIds.length === 0) return [];
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM sys_user WHERE id = ANY(${[...new Set(userIds)]}::uuid[])
        `;
        return rows.map(mapUserRow);
      },

      async findUserIdByUsername(username) {
        const rows = await q<
          { id: string }[]
        >`SELECT id FROM sys_user WHERE username = ${username}`;
        return rows[0]?.id;
      },

      async createUser(input) {
        await q`
          INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, job_grade, is_expert, platform_role, status, must_change_pwd)
          VALUES (${input.id}, ${input.username}, ${input.passwordHash}, ${input.displayName}, ${input.empNo ?? null}, ${input.deptCode}, ${input.industryCode}, ${input.jobGrade ?? null}, ${input.isExpert}, ${input.platformRole}, 'ACTIVE', true)
        `;
      },

      async updateUser(userId, patch) {
        await q`
          UPDATE sys_user
          SET display_name = ${patch.displayName},
              dept_code = ${patch.deptCode},
              industry_code = ${patch.industryCode},
              job_grade = ${patch.jobGrade},
              platform_role = ${patch.platformRole},
              status = ${patch.status},
              is_expert = ${patch.isExpert},
              updated_at = NOW()
          WHERE id = ${userId}
        `;
      },

      async resetUserPassword(userId, passwordHash) {
        await q`
          UPDATE sys_user
          SET password_hash = ${passwordHash},
              must_change_pwd = true,
              failed_login_attempts = 0,
              locked_until = NULL,
              updated_at = NOW()
          WHERE id = ${userId}
        `;
      },

      async listAuditLogs(filter) {
        const conditions: string[] = ['1=1'];
        const args: any[] = [];
        if (filter.action) {
          args.push(filter.action);
          conditions.push(`a.action = $${args.length}`);
        }
        if (filter.targetType) {
          args.push(filter.targetType);
          conditions.push(`a.target_type = $${args.length}`);
        }
        if (filter.targetId) {
          args.push(filter.targetId);
          conditions.push(`a.target_id = $${args.length}`);
        }
        const whereSql = conditions.join(' AND ');
        const countRows = await q.unsafe<{ c: number }[]>(
          `SELECT COUNT(*)::int AS c FROM business_audit_log a WHERE ${whereSql}`,
          args,
        );
        const limitIdx = args.length + 1;
        const offsetIdx = args.length + 2;
        const rows = await q.unsafe<Record<string, any>[]>(
          `SELECT a.*, u.display_name AS actor_name
           FROM business_audit_log a
           LEFT JOIN sys_user u ON u.id = a.actor_id
           WHERE ${whereSql}
           ORDER BY a.id DESC LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
          [...args, filter.pageSize, (filter.page - 1) * filter.pageSize],
        );

        return {
          items: rows.map((r): AuditLogItemRecord => ({
            id: Number(r.id),
            traceId: r.trace_id,
            actorId: r.actor_id ?? null,
            actorName: r.actor_name ?? 'SYSTEM',
            actorRole: r.actor_role,
            action: r.action,
            targetType: r.target_type,
            targetId: r.target_id,
            reason: r.reason ?? null,
            diffSnapshot: readJsonbColumn<Record<string, unknown>>(r.diff_snapshot, {}),
            clientIp: r.client_ip ?? null,
            createdAt: toIsoStringRequired(r.created_at),
          })),
          total: Number(countRows[0]?.c ?? 0),
        };
      },

      async pingDbLatency() {
        const start = Date.now();
        await q`SELECT 1 AS ok`;
        return Date.now() - start;
      },

      async listModels() {
        const rows = await q<
          Record<string, any>[]
        >`SELECT * FROM ai_model_config ORDER BY priority ASC, created_at ASC`;
        return rows.map(mapModelRow);
      },

      async findModelById(modelId) {
        const rows = await q<
          Record<string, any>[]
        >`SELECT * FROM ai_model_config WHERE id = ${modelId}`;
        return rows[0] ? mapModelRow(rows[0]) : undefined;
      },

      async createModel(input) {
        await q`
          INSERT INTO ai_model_config
            (id, display_name, provider_type, priority, base_url, api_key_encrypted, api_key_mask, model_name, default_params_json, timeout_ms, is_active, created_by)
          VALUES (${input.id}, ${input.displayName}, 'OPENAI_COMPATIBLE', (SELECT COALESCE(MAX(priority), 0) + 1 FROM ai_model_config), ${input.baseUrl}, ${input.apiKeyEncrypted}, ${input.apiKeyMask}, ${input.modelName}, ${q.json(input.defaultParams as any)}, ${input.timeoutMs}, true, ${input.createdBy})
        `;
      },

      async updateModel(modelId, patch) {
        await q`
          UPDATE ai_model_config
          SET display_name = ${patch.displayName},
              base_url = ${patch.baseUrl},
              api_key_encrypted = ${patch.apiKeyEncrypted},
              api_key_mask = ${patch.apiKeyMask},
              model_name = ${patch.modelName},
              default_params_json = ${q.json(patch.defaultParams as any)},
              timeout_ms = ${patch.timeoutMs},
              is_active = ${patch.isActive},
              updated_by = ${patch.updatedBy},
              updated_at = NOW()
          WHERE id = ${modelId}
        `;
      },

      async recordModelTestResult(modelId, status, latencyMs) {
        await q`
          UPDATE ai_model_config
          SET last_tested_at = NOW(), last_test_status = ${status}, last_test_latency_ms = ${latencyMs}, updated_at = NOW()
          WHERE id = ${modelId}
        `;
      },

      async deleteModel(modelId) {
        await q`DELETE FROM ai_model_config WHERE id = ${modelId}`;
      },

      async reorderModels(orderedIds, actorId) {
        for (const [index, id] of orderedIds.entries()) {
          await q`
            UPDATE ai_model_config
            SET priority = ${index + 1}, updated_by = ${actorId}, updated_at = NOW()
            WHERE id = ${id}
          `;
        }
      },
    };

    const stages: StageCatalogRepository = {
      async listStageDefinitions(includeInactive) {
        const rows = includeInactive
          ? await q<Record<string, any>[]>`
              SELECT stage_code, name, sort_order, is_active, revision, project_status_label
              FROM stage_definition
              ORDER BY sort_order ASC, stage_code ASC
            `
          : await q<Record<string, any>[]>`
              SELECT stage_code, name, sort_order, is_active, revision, project_status_label
              FROM stage_definition
              WHERE is_active = true
              ORDER BY sort_order ASC, stage_code ASC
            `;
        return rows.map(mapStageRow);
      },

      async listUsedStageCodes() {
        const rows = await q<{ stage_code: string }[]>`
          SELECT DISTINCT stage_code FROM activity
          UNION
          SELECT DISTINCT current_stage_code AS stage_code FROM project WHERE current_stage_code IS NOT NULL
        `;
        return rows.map((r) => r.stage_code);
      },

      async replaceStageDefinitions(params) {
        await q`UPDATE stage_definition SET is_active = false`;
        for (const s of params.stages) {
          await q`
            INSERT INTO stage_definition (stage_code, name, sort_order, is_active, revision, project_status_label, updated_by, updated_at)
            VALUES (${s.stageCode}, ${s.name}, ${s.sortOrder}, ${s.isActive}, ${params.nextRevision}, ${s.projectStatusLabel ?? null}, ${params.actorId}, NOW())
            ON CONFLICT (stage_code) DO UPDATE SET
              name = EXCLUDED.name,
              project_status_label = EXCLUDED.project_status_label,
              sort_order = EXCLUDED.sort_order,
              is_active = EXCLUDED.is_active,
              revision = EXCLUDED.revision,
              updated_by = EXCLUDED.updated_by,
              updated_at = NOW()
          `;
        }
      },
    };

    const batches: ProjectBatchRepository = {
      async listBatches() {
        const rows = await q<Record<string, any>[]>`
          SELECT b.*, (SELECT COUNT(*)::int FROM project p WHERE p.batch_id = b.id) AS project_count
          FROM project_batch b
          ORDER BY b.sort_order ASC, b.created_at DESC
        `;
        return rows.map((r) => ({ ...mapBatchRow(r), projectCount: Number(r.project_count ?? 0) }));
      },

      async findBatchById(batchId) {
        const rows = await q<
          Record<string, any>[]
        >`SELECT * FROM project_batch WHERE id = ${batchId}`;
        return rows[0] ? mapBatchRow(rows[0]) : undefined;
      },

      async findBatchByCode(batchCode) {
        const rows = await q<
          Record<string, any>[]
        >`SELECT * FROM project_batch WHERE batch_code = ${batchCode}`;
        return rows[0] ? mapBatchRow(rows[0]) : undefined;
      },

      async createBatch(input) {
        await q`
          INSERT INTO project_batch (id, batch_code, name, description, sort_order)
          VALUES (${input.id}, ${input.batchCode}, ${input.name}, ${input.description ?? null}, ${input.sortOrder})
        `;
      },

      async updateBatch(batchId, patch) {
        const update = new UpdateBuilder('postgres', 'project_batch')
          .set('name', patch.name)
          .set('description', patch.description)
          .set('sort_order', patch.sortOrder);
        if (!update.hasChanges) return;
        const statement = update.buildById(batchId);
        await q.unsafe(statement.sql, statement.args as any[]);
      },

      async deleteBatch(batchId) {
        await q`DELETE FROM project_batch WHERE id = ${batchId}`;
      },

      async setProjectsBatch(projectIds, batchId) {
        for (const id of projectIds) {
          await q`UPDATE project SET batch_id = ${batchId}, updated_at = NOW() WHERE id = ${id}`;
        }
      },
    };

    const reviewKinds: ReviewKindRepository = {
      async listReviewKinds(includeInactive) {
        const rows = includeInactive
          ? await q<Record<string, any>[]>`
              SELECT * FROM review_kind ORDER BY sort_order ASC, kind_code ASC
            `
          : await q<Record<string, any>[]>`
              SELECT * FROM review_kind WHERE is_active = true ORDER BY sort_order ASC, kind_code ASC
            `;
        return rows.map(mapReviewKindRow);
      },

      async findReviewKind(kindCode) {
        const rows = await q<
          Record<string, any>[]
        >`SELECT * FROM review_kind WHERE kind_code = ${kindCode}`;
        return rows[0] ? mapReviewKindRow(rows[0]) : undefined;
      },

      async replaceReviewKinds(params) {
        await q`UPDATE review_kind SET is_active = false`;
        for (const k of params.kinds) {
          await q`
            INSERT INTO review_kind (kind_code, name, stage_code, allow_late_join, sort_order, is_active, revision, updated_by, updated_at)
            VALUES (${k.kindCode}, ${k.name}, ${k.stageCode}, ${k.allowLateJoin}, ${k.sortOrder}, ${k.isActive}, ${params.nextRevision}, ${params.actorId}, NOW())
            ON CONFLICT (kind_code) DO UPDATE SET
              name = EXCLUDED.name,
              stage_code = EXCLUDED.stage_code,
              allow_late_join = EXCLUDED.allow_late_join,
              sort_order = EXCLUDED.sort_order,
              is_active = EXCLUDED.is_active,
              revision = EXCLUDED.revision,
              updated_by = EXCLUDED.updated_by,
              updated_at = NOW()
          `;
        }
      },
    };

    const projects: SkeletonProjectRepository = {
      async listProjects(filter) {
        const batchId = filter?.batchId ?? null;
        const rows = await q<Record<string, any>[]>`
          SELECT p.*, u.display_name AS owner_name, sd.name AS current_stage_name, pb.name AS batch_name,
            (SELECT COUNT(*)::int FROM activity a WHERE a.project_id = p.id) AS activity_count,
            (SELECT COUNT(*)::int FROM activity a WHERE a.project_id = p.id AND a.status = 'PASSED') AS passed_count
          FROM project p
          LEFT JOIN sys_user u ON u.id = p.owner_id
          LEFT JOIN stage_definition sd ON sd.stage_code = p.current_stage_code
          LEFT JOIN project_batch pb ON pb.id = p.batch_id
          WHERE (${batchId}::uuid IS NULL OR p.batch_id = ${batchId})
          ORDER BY p.updated_at DESC, p.created_at DESC
        `;
        return rows.map((r): SkeletonProjectListItem => ({
          project: mapProjectRow(r),
          ownerName: r.owner_name ?? null,
          currentStageName: r.current_stage_name ?? null,
          batchName: r.batch_name ?? null,
          activityCount: Number(r.activity_count ?? 0),
          passedCount: Number(r.passed_count ?? 0),
        }));
      },

      async listPassedReviewStages(projectIds) {
        if (projectIds && projectIds.length === 0) return [];
        // 只查需要的项目，避免详情页读出全部评审项再筛。
        const rows = projectIds
          ? await q<{ project_id: string; stage_code: string }[]>`
              SELECT DISTINCT project_id, stage_code FROM activity
              WHERE activity_type = 'REVIEW' AND status = 'PASSED'
                AND project_id = ANY(${projectIds}::uuid[])
            `
          : await q<{ project_id: string; stage_code: string }[]>`
              SELECT DISTINCT project_id, stage_code FROM activity
              WHERE activity_type = 'REVIEW' AND status = 'PASSED'
            `;
        return rows.map((r) => ({ projectId: r.project_id, stageCode: r.stage_code }));
      },

      async listMemberProjectIds(userId) {
        const rows = await q<
          { project_id: string }[]
        >`SELECT project_id FROM project_member WHERE user_id = ${userId}`;
        return rows.map((r) => r.project_id);
      },

      async listExpertAssignedProjectIds(userId) {
        const rows = await q<{ project_id: string }[]>`
          SELECT DISTINCT a.project_id
          FROM review_execution_expert ee
          JOIN review_execution e ON e.id = ee.execution_id
          JOIN activity a ON a.id = e.activity_id
          WHERE ee.user_id = ${userId} AND ee.status = 'ASSIGNED' AND e.is_revoked = false
        `;
        return rows.map((r) => r.project_id);
      },

      async findProjectById(projectId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM project WHERE id = ${projectId}`;
        return rows[0] ? mapProjectRow(rows[0]) : undefined;
      },

      async findProjectsByIds(projectIds) {
        if (projectIds.length === 0) return [];
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM project WHERE id = ANY(${[...new Set(projectIds)]}::uuid[])
        `;
        return rows.map(mapProjectRow);
      },

      async findProjectByCode(projectCode) {
        const rows = await q<
          Record<string, any>[]
        >`SELECT * FROM project WHERE project_code = ${projectCode}`;
        return rows[0] ? mapProjectRow(rows[0]) : undefined;
      },

      async listProjectMembersWithUsers(projectId) {
        const rows = await q<Record<string, any>[]>`
          SELECT pm.user_id, pm.project_role, u.username, u.display_name, u.dept_code, u.industry_code
          FROM project_member pm
          JOIN sys_user u ON u.id = pm.user_id
          WHERE pm.project_id = ${projectId}
          ORDER BY CASE WHEN pm.project_role = 'OWNER' THEN 0 ELSE 1 END, u.display_name ASC
        `;
        return rows.map((r): ProjectMemberDetail => ({
          userId: r.user_id,
          role: r.project_role as 'OWNER' | 'MEMBER',
          username: r.username,
          displayName: r.display_name,
          deptCode: r.dept_code,
          industryCode: r.industry_code,
        }));
      },

      async getProjectMemberRole(projectId, userId) {
        const rows = await q<{ project_role: string }[]>`
          SELECT project_role FROM project_member WHERE project_id = ${projectId} AND user_id = ${userId}
        `;
        return rows[0]?.project_role;
      },

      async getProjectMemberIds(projectId) {
        const rows = await q<
          { user_id: string }[]
        >`SELECT user_id FROM project_member WHERE project_id = ${projectId}`;
        return rows.map((r) => r.user_id);
      },

      async isExpertAssignedOnProject(projectId, userId) {
        const rows = await q<{ ok: number }[]>`
          SELECT 1 AS ok
          FROM review_execution_expert ee
          JOIN review_execution e ON e.id = ee.execution_id
          JOIN activity a ON a.id = e.activity_id
          WHERE a.project_id = ${projectId} AND ee.user_id = ${userId} AND ee.status = 'ASSIGNED' AND e.is_revoked = false
          LIMIT 1
        `;
        return rows.length > 0;
      },

      async listActiveBizAdminIds() {
        const rows = await q<{ id: string }[]>`
          SELECT id FROM sys_user WHERE platform_role = 'BIZ_ADMIN' AND status = 'ACTIVE'
        `;
        return rows.map((r) => r.id);
      },

      async createProject(input) {
        await q`
          INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, current_stage_code, visibility_scope, batch_id)
          VALUES (${input.id}, ${input.projectCode}, ${input.name}, ${input.description ?? null}, ${input.deptCode}, ${input.industryCode}, ${input.ownerId}, ${input.currentStageCode ?? null}, ${input.visibilityScope}, ${input.batchId ?? null})
        `;
        await q`
          INSERT INTO project_member (id, project_id, user_id, project_role)
          VALUES (${crypto.randomUUID()}, ${input.id}, ${input.ownerId}, 'OWNER')
          ON CONFLICT (project_id, user_id) DO NOTHING
        `;
        for (const uid of input.memberIds) {
          if (uid && uid !== input.ownerId) {
            await q`
              INSERT INTO project_member (id, project_id, user_id, project_role)
              VALUES (${crypto.randomUUID()}, ${input.id}, ${uid}, 'MEMBER')
              ON CONFLICT (project_id, user_id) DO NOTHING
            `;
          }
        }
      },

      async updateProject(projectId, patch) {
        const update = new UpdateBuilder('postgres', 'project')
          .set('name', patch.name)
          .set('description', patch.description)
          .set('current_stage_code', patch.currentStageCode)
          .set('visibility_scope', patch.visibilityScope)
          .set('batch_id', patch.batchId);
        if (!update.hasChanges) return;
        const statement = update.buildById(projectId);
        await q.unsafe(statement.sql, statement.args as any[]);
      },

      async replaceProjectMembers(projectId, members, primaryOwnerId) {
        await q`DELETE FROM project_member WHERE project_id = ${projectId}`;
        for (const m of members) {
          await q`
            INSERT INTO project_member (id, project_id, user_id, project_role)
            VALUES (${crypto.randomUUID()}, ${projectId}, ${m.userId}, ${m.role})
          `;
        }
        await q`UPDATE project SET owner_id = ${primaryOwnerId}, updated_at = NOW() WHERE id = ${projectId}`;
      },
    };

    const reviews: ReviewRepository = {
      async listReviews(filter) {
        const conditions: string[] = [];
        const args: any[] = [];
        if (filter.stageCode) {
          args.push(filter.stageCode);
          conditions.push(`r.stage_code = $${args.length}`);
        }
        if (filter.kindCode) {
          args.push(filter.kindCode);
          conditions.push(`r.kind_code = $${args.length}`);
        }
        if (filter.status) {
          args.push(filter.status);
          conditions.push(`r.status = $${args.length}`);
        }
        if (filter.batchId) {
          args.push(filter.batchId);
          conditions.push(
            `EXISTS (SELECT 1 FROM activity a2 JOIN project p2 ON p2.id = a2.project_id
                     WHERE a2.review_id = r.id AND p2.batch_id = $${args.length})`,
          );
        }
        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const rows = await q.unsafe<Record<string, any>[]>(
          `SELECT r.*, k.name AS kind_name, s.name AS stage_name,
                  COUNT(a.id)::int AS item_count,
                  COUNT(a.id) FILTER (WHERE a.status = 'PASSED')::int AS passed_count,
                  COUNT(a.id) FILTER (WHERE a.status = 'FAILED_FINAL')::int AS failed_count,
                  COUNT(a.id) FILTER (WHERE a.status IN ('IN_PROGRESS', 'FAILED_RETRYABLE'))::int AS in_progress_count
           FROM review r
           LEFT JOIN review_kind k ON k.kind_code = r.kind_code
           LEFT JOIN stage_definition s ON s.stage_code = r.stage_code
           LEFT JOIN activity a ON a.review_id = r.id
           ${where}
           GROUP BY r.id, k.name, s.name
           ORDER BY r.created_at DESC, r.review_code DESC`,
          args,
        );
        return rows.map((r) => ({
          ...mapReviewRow(r),
          kindName: r.kind_name ?? null,
          stageName: r.stage_name ?? null,
          itemCount: Number(r.item_count ?? 0),
          passedCount: Number(r.passed_count ?? 0),
          failedCount: Number(r.failed_count ?? 0),
          inProgressCount: Number(r.in_progress_count ?? 0),
        }));
      },

      async allocateReviewCodeSeq(year) {
        // 计数表一行一年：INSERT ... ON CONFLICT DO UPDATE 在行锁内加一，并发新建拿到不同序号；
        // 该年第一次分配时从已有编码的最大序号接着编。
        // 注意：substring(x FROM 参数) 在参数推断为文本时是正则截取，这里用 split_part 取第三段。
        const pattern = `^RV-${year}-[0-9]+$`;
        const rows = await q<{ last_seq: number }[]>`
          INSERT INTO review_code_seq (year, last_seq)
          VALUES (
            ${year},
            (SELECT COALESCE(MAX(split_part(review_code, '-', 3)::int), 0) + 1
               FROM review
              WHERE review_code ~ ${pattern})
          )
          ON CONFLICT (year) DO UPDATE SET last_seq = review_code_seq.last_seq + 1
          RETURNING last_seq
        `;
        return Number(rows[0]!.last_seq);
      },

      async findReviewById(reviewId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM review WHERE id = ${reviewId}`;
        return rows[0] ? mapReviewRow(rows[0]) : undefined;
      },

      async findReviewByIdForUpdate(reviewId) {
        const rows = await q<
          Record<string, any>[]
        >`SELECT * FROM review WHERE id = ${reviewId} FOR UPDATE`;
        return rows[0] ? mapReviewRow(rows[0]) : undefined;
      },

      async createReview(input) {
        await q`
          INSERT INTO review (id, review_code, title, kind_code, stage_code, rubric_id, derived_from_review_id, materials_json, status, created_by)
          VALUES (${input.id}, ${input.reviewCode}, ${input.title}, ${input.kindCode}, ${input.stageCode}, ${input.rubricId ?? null}, ${input.derivedFromReviewId ?? null}, ${q.json((input.materials ?? []) as any)}, 'PLANNING', ${input.createdBy})
        `;
      },

      async updateReview(reviewId, patch) {
        const update = new UpdateBuilder('postgres', 'review')
          .set('title', patch.title)
          .setJson('materials_json', patch.materials)
          .set('rubric_id', patch.rubricId)
          .setBoolean('rubric_owned', patch.rubricOwned);
        if (patch.rubricConfirmation) {
          update
            .set('rubric_confirmed_by', patch.rubricConfirmation.confirmedBy)
            .setNow('rubric_confirmed_at');
        } else if (patch.rubricConfirmation === null) {
          update.setNull('rubric_confirmed_by').setNull('rubric_confirmed_at');
        }
        if (patch.rubricLock) {
          update
            .set('rubric_lock_user_id', patch.rubricLock.userId)
            .setTimestamp('rubric_lock_expires_at', patch.rubricLock.expiresAt);
        } else if (patch.rubricLock === null) {
          update.setNull('rubric_lock_user_id').setNull('rubric_lock_expires_at');
        }
        update.set('status', patch.status).setJson('dispatch_params_json', patch.dispatchParams);
        if (!update.hasChanges) return;
        const statement = update.buildById(reviewId);
        await q.unsafe(statement.sql, statement.args as any[]);
      },

      async deleteReview(reviewId) {
        await q`DELETE FROM review WHERE id = ${reviewId}`;
      },
    };

    const loadTaskProjectIds = async (taskIds: string[]): Promise<Map<string, string[]>> => {
      const map = new Map<string, string[]>(taskIds.map((id) => [id, []]));
      if (taskIds.length === 0) return map;
      const rows = await q<{ task_id: string; project_id: string }[]>`
        SELECT task_id, project_id FROM task_project
        WHERE task_id = ANY(${taskIds}::uuid[])
        ORDER BY sort_order, project_id
      `;
      for (const r of rows) map.get(r.task_id)?.push(r.project_id);
      return map;
    };

    const tasks: TaskRepository = {
      async listTasks(filter) {
        const conditions: string[] = [];
        const args: any[] = [];
        if (filter.taskType) {
          args.push(filter.taskType);
          conditions.push(`t.task_type = $${args.length}`);
        }
        if (filter.sourceType) {
          args.push(filter.sourceType);
          conditions.push(`t.source_type = $${args.length}`);
        }
        if (filter.sourceId) {
          args.push(filter.sourceId);
          conditions.push(`t.source_id = $${args.length}`);
        }
        if (filter.assigneeId) {
          args.push(filter.assigneeId);
          conditions.push(`t.assignee_id = $${args.length}`);
        }
        if (filter.projectId) {
          args.push(filter.projectId);
          conditions.push(
            `EXISTS (SELECT 1 FROM task_project tp WHERE tp.task_id = t.id AND tp.project_id = $${args.length})`,
          );
        }
        if (filter.statuses && filter.statuses.length > 0) {
          args.push(filter.statuses);
          conditions.push(`t.status = ANY($${args.length}::text[])`);
        }
        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const rows = await q.unsafe<Record<string, any>[]>(
          `SELECT t.* FROM task t ${where} ORDER BY t.created_at DESC, t.id`,
          args,
        );
        const projectIds = await loadTaskProjectIds(rows.map((r) => r.id));
        return rows.map((r) => mapTaskRow(r, projectIds.get(r.id) ?? []));
      },

      async findTaskById(taskId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM task WHERE id = ${taskId}`;
        if (!rows[0]) return undefined;
        const projectIds = await loadTaskProjectIds([rows[0].id]);
        return mapTaskRow(rows[0], projectIds.get(rows[0].id) ?? []);
      },

      async createTask(input) {
        await q`
          INSERT INTO task (id, task_type, title, assignee_id, assignee_role, source_type, source_id, status, created_by)
          VALUES (${input.id}, ${input.taskType}, ${input.title}, ${input.assigneeId}, ${input.assigneeRole}, ${input.sourceType}, ${input.sourceId}, 'OPEN', ${input.createdBy})
        `;
        await tasks.setTaskProjects(input.id, input.projectIds);
      },

      async updateTask(taskId, patch) {
        const update = new UpdateBuilder('postgres', 'task')
          .set('title', patch.title)
          .set('status', patch.status);
        if (!update.hasChanges) return;
        const statement = update.buildById(taskId);
        await q.unsafe(statement.sql, statement.args as any[]);
      },

      async setTaskProjects(taskId, projectIds) {
        await q`DELETE FROM task_project WHERE task_id = ${taskId}`;
        for (const [i, projectId] of projectIds.entries()) {
          await q`
            INSERT INTO task_project (task_id, project_id, sort_order)
            VALUES (${taskId}, ${projectId}, ${i + 1})
          `;
        }
        await q`UPDATE task SET updated_at = NOW() WHERE id = ${taskId}`;
      },

      async deleteTasksBySource(sourceType, sourceId) {
        await q`
          DELETE FROM task_project
           WHERE task_id IN (SELECT id FROM task WHERE source_type = ${sourceType} AND source_id = ${sourceId})
        `;
        const rows = await q<{ id: string }[]>`
          DELETE FROM task WHERE source_type = ${sourceType} AND source_id = ${sourceId} RETURNING id
        `;
        return rows.length;
      },
    };

    const activities: ActivityRepository = {
      async listActivitiesByProject(projectId) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM activity
          WHERE project_id = ${projectId}
          ORDER BY stage_order ASC, sort_order ASC, created_at ASC
        `;
        return rows.map(mapActivityRow);
      },

      async findActivityById(activityId) {
        const rows = await q<
          Record<string, any>[]
        >`SELECT * FROM activity WHERE id = ${activityId}`;
        return rows[0] ? mapActivityRow(rows[0]) : undefined;
      },

      async findActivityByIdForUpdate(activityId) {
        const rows = await q<
          Record<string, any>[]
        >`SELECT * FROM activity WHERE id = ${activityId} FOR UPDATE`;
        return rows[0] ? mapActivityRow(rows[0]) : undefined;
      },

      async createActivity(input) {
        await q`
          INSERT INTO activity
            (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, created_by, review_id)
          VALUES (${input.id}, ${input.projectId}, ${input.activityType}, ${input.stageCode}, ${input.stageName}, ${input.stageOrder}, ${input.title}, ${input.description ?? null}, ${input.sortOrder}, ${input.dependsOnActivityId ?? null}, ${q.json((input.materials ?? []) as any)}, 'PENDING', ${input.createdBy}, ${input.reviewId ?? null})
        `;
      },

      async listActivitiesByReview(reviewId) {
        const rows = await q<Record<string, any>[]>`
          SELECT a.* FROM activity a
          JOIN project p ON p.id = a.project_id
          WHERE a.review_id = ${reviewId}
          ORDER BY p.project_code ASC
        `;
        return rows.map(mapActivityRow);
      },

      async deleteUnstartedActivity(activityId) {
        await q`
          DELETE FROM review_execution_expert
          WHERE execution_id IN (SELECT id FROM review_execution WHERE activity_id = ${activityId})
        `;
        await q`DELETE FROM review_execution WHERE activity_id = ${activityId}`;
        await q`DELETE FROM review_activity_spec WHERE activity_id = ${activityId}`;
        await q`DELETE FROM activity WHERE id = ${activityId}`;
      },

      async updateActivity(activityId, patch) {
        const update = new UpdateBuilder('postgres', 'activity')
          .set('title', patch.title)
          .set('description', patch.description)
          .set('stage_code', patch.stageCode)
          .set('stage_name', patch.stageName)
          .set('stage_order', patch.stageOrder)
          .set('sort_order', patch.sortOrder)
          .set('depends_on_activity_id', patch.dependsOnActivityId)
          .setJson('materials_json', patch.materials);
        if (!update.hasChanges) return;
        const statement = update.buildById(activityId);
        await q.unsafe(statement.sql, statement.args as any[]);
      },

      async updateActivityProjection(activityId, status, currentExecutionId) {
        await q`
          UPDATE activity
          SET status = ${status}, current_execution_id = ${currentExecutionId}, updated_at = NOW()
          WHERE id = ${activityId}
        `;
      },
    };

    const rubrics: RubricRepository = {
      async listRubricVersions(filter) {
        const conditions: string[] = ['1=1'];
        const args: any[] = [];
        if (filter.code) {
          args.push(filter.code);
          conditions.push(`r.code = $${args.length}`);
        }
        if (filter.keyword) {
          args.push(`%${filter.keyword}%`);
          conditions.push(`(r.name ILIKE $${args.length} OR r.code ILIKE $${args.length})`);
        }
        const rows = await q.unsafe<Record<string, any>[]>(
          `SELECT r.id, r.code, r.name, r.version, r.completed_at, r.source_type, r.updated_at,
                  (SELECT v.id FROM review v WHERE v.rubric_id = r.id AND v.rubric_owned LIMIT 1) AS owner_review_id,
                  (SELECT COUNT(*)::int FROM review v WHERE v.rubric_id = r.id) AS used_by_review_count
             FROM rubric r
            WHERE ${conditions.join(' AND ')}
            ORDER BY r.code, r.version DESC`,
          args,
        );
        return rows.map(mapRubricVersionRow);
      },

      async findRubricById(rubricId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM rubric WHERE id = ${rubricId}`;
        return rows[0] ? mapRubricRow(rows[0]) : undefined;
      },

      async findLatestCompletedRubric(code) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM rubric WHERE code = ${code} AND completed_at IS NOT NULL
          ORDER BY version DESC LIMIT 1
        `;
        return rows[0] ? mapRubricRow(rows[0]) : undefined;
      },

      async createRubricVersion(input) {
        // 同一编码的版本号串行分配：事务级咨询锁，避免并发时取到同一个 MAX + 1。
        await q`SELECT pg_advisory_xact_lock(hashtext(${'rubric:' + input.code}))`;
        const rows = await q<{ version: number }[]>`
          INSERT INTO rubric
            (id, code, name, version, completed_at, source_type, source_meta_json, schema_json, sop_markdown, created_by)
          VALUES (
            ${input.id}, ${input.code}, ${input.name},
            (SELECT COALESCE(MAX(version), 0) + 1 FROM rubric WHERE code = ${input.code}),
            NULL, ${input.sourceType}, ${q.json((input.sourceMetaJson ?? {}) as any)},
            ${q.json(input.schemaJson as any)}, ${input.sopMarkdown ?? ''}, ${input.createdBy}
          )
          RETURNING version
        `;
        return Number(rows[0]!.version);
      },

      async updateRubricContent(rubricId, patch) {
        const updated = patch.sourceMetaJson
          ? await q<{ id: string }[]>`
              UPDATE rubric
              SET name = ${patch.name},
                  schema_json = ${q.json(patch.schemaJson as any)},
                  sop_markdown = ${patch.sopMarkdown},
                  source_meta_json = ${q.json(patch.sourceMetaJson as any)},
                  updated_at = NOW()
              WHERE id = ${rubricId} AND completed_at IS NULL
              RETURNING id
            `
          : await q<{ id: string }[]>`
              UPDATE rubric
              SET name = ${patch.name},
                  schema_json = ${q.json(patch.schemaJson as any)},
                  sop_markdown = ${patch.sopMarkdown},
                  updated_at = NOW()
              WHERE id = ${rubricId} AND completed_at IS NULL
              RETURNING id
            `;
        if (updated.length === 0) {
          throw new DomainError('VERSION_CONFLICT', '评分模型已完成，不能再原地修改', 409);
        }
      },

      async markRubricCompleted(rubricId) {
        const rows = await q<{ id: string }[]>`
          UPDATE rubric SET completed_at = NOW(), updated_at = NOW()
          WHERE id = ${rubricId} AND completed_at IS NULL
          RETURNING id
        `;
        return rows.length > 0;
      },

      async countRubricUsage(rubricId) {
        const rows = await q<{ c: number }[]>`
          SELECT (SELECT COUNT(*) FROM review WHERE rubric_id = ${rubricId})
               + (SELECT COUNT(*) FROM review_activity_spec WHERE rubric_id = ${rubricId})
               + (SELECT COUNT(*) FROM review_execution WHERE rubric_id = ${rubricId}) AS c
        `;
        return Number(rows[0]?.c ?? 0);
      },

      async deleteRubric(rubricId) {
        await q`DELETE FROM rubric WHERE id = ${rubricId}`;
      },
    };

    const executions: ReviewExecutionRepository = {
      async findReviewSpec(activityId) {
        const rows = await q<
          Record<string, any>[]
        >`SELECT * FROM review_activity_spec WHERE activity_id = ${activityId}`;
        const row = rows[0];
        if (!row) return undefined;
        return {
          activityId: row.activity_id,
          rubricId: row.rubric_id ?? null,
          retryPolicy: {
            allowRetry: Boolean(row.allow_retry),
            maxAttempts:
              row.max_attempts === null || row.max_attempts === undefined
                ? null
                : Number(row.max_attempts),
            attemptScoreCaps: readJsonbColumn<number[]>(row.retry_score_caps_json, []),
          },
          updatedAt: toIsoStringRequired(row.updated_at),
        } satisfies ReviewActivitySpec;
      },

      async upsertReviewSpec(spec) {
        await q`
          INSERT INTO review_activity_spec (activity_id, rubric_id, allow_retry, max_attempts, retry_score_caps_json, updated_at)
          VALUES (${spec.activityId}, ${spec.rubricId ?? null}, ${spec.retryPolicy.allowRetry}, ${spec.retryPolicy.maxAttempts ?? null}, ${q.json((spec.retryPolicy.attemptScoreCaps ?? []) as any)}, NOW())
          ON CONFLICT (activity_id) DO UPDATE SET
            rubric_id = EXCLUDED.rubric_id,
            allow_retry = EXCLUDED.allow_retry,
            max_attempts = EXCLUDED.max_attempts,
            retry_score_caps_json = EXCLUDED.retry_score_caps_json,
            updated_at = NOW()
        `;
      },

      async listExecutionsByActivity(activityId) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM review_execution
          WHERE activity_id = ${activityId}
          ORDER BY sequence_no ASC, depth ASC, created_at ASC
        `;
        return rows.map(mapExecutionRow);
      },

      async listExecutionSummariesByActivityIds(activityIds) {
        if (activityIds.length === 0) return [];
        const rows = await q<Record<string, any>[]>`
          SELECT ${q(EXECUTION_SUMMARY_COLUMNS)} FROM review_execution
          WHERE activity_id = ANY(${[...new Set(activityIds)]}::uuid[])
          ORDER BY activity_id ASC, sequence_no ASC, depth ASC, created_at ASC
        `;
        return rows.map(mapExecutionSummaryRow);
      },

      async findExecutionById(executionId) {
        const rows = await q<
          Record<string, any>[]
        >`SELECT * FROM review_execution WHERE id = ${executionId}`;
        return rows[0] ? mapExecutionRow(rows[0]) : undefined;
      },

      async findExecutionByIdForUpdate(executionId) {
        const rows = await q<
          Record<string, any>[]
        >`SELECT * FROM review_execution WHERE id = ${executionId} FOR UPDATE`;
        return rows[0] ? mapExecutionRow(rows[0]) : undefined;
      },

      async createExecutionWithExperts(input) {
        const e = input.execution;
        await q`
          INSERT INTO review_execution
            (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked,
             rubric_id, rubric_snapshot_json, sop_snapshot, materials_snapshot_json, score_cap, created_by)
          VALUES (${e.id}, ${e.activityId}, ${e.parentExecutionId}, ${e.depth}, ${e.sequenceNo}, ${e.lifecycleStatus}, ${e.outcome ?? null}, ${e.isRevoked}, ${e.rubricId ?? null}, ${q.json(e.rubricSnapshot as any)}, ${e.sopSnapshot ?? ''}, ${q.json((e.materialsSnapshot ?? []) as any)}, ${e.scoreCap ?? null}, ${e.createdBy})
        `;
        for (const exp of input.experts) {
          await q`
            INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
            VALUES (${exp.id}, ${e.id}, ${exp.userId}, ${exp.assignMode}, 'ASSIGNED', ${exp.assignedBy})
          `;
        }
      },

      async updatePreparingExecution(executionId, patch) {
        const update = new UpdateBuilder('postgres', 'review_execution')
          .set('rubric_id', patch.rubricId)
          .setJson('rubric_snapshot_json', patch.rubricSnapshot)
          .set('sop_snapshot', patch.sopSnapshot)
          .setJson('materials_snapshot_json', patch.materialsSnapshot)
          .set('score_cap', patch.scoreCap);
        if (update.hasChanges) {
          const statement = update.buildById(executionId, {
            extraWhereSql: "lifecycle_status = 'PREPARING'",
          });
          await q.unsafe(statement.sql, statement.args as any[]);
        }

        if (patch.experts !== undefined) {
          await q`DELETE FROM review_execution_expert WHERE execution_id = ${executionId}`;
          for (const exp of patch.experts) {
            await q`
              INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
              VALUES (${exp.id}, ${executionId}, ${exp.userId}, ${exp.assignMode}, 'ASSIGNED', ${exp.assignedBy})
            `;
          }
        }
      },

      async startExecution(executionId, snapshot) {
        await q`
          UPDATE review_execution
          SET lifecycle_status = 'SCORING',
              rubric_snapshot_json = ${q.json(snapshot.rubricSnapshot as any)},
              sop_snapshot = ${snapshot.sopSnapshot},
              materials_snapshot_json = ${q.json(snapshot.materialsSnapshot as any)},
              updated_at = NOW()
          WHERE id = ${executionId} AND lifecycle_status = 'PREPARING'
        `;
      },

      async listExecutionAssignments(executionId) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM review_execution_expert WHERE execution_id = ${executionId} ORDER BY assigned_at ASC
        `;
        return rows.map(mapAssignmentRow);
      },

      async listExecutionAssignmentsWithUsers(executionId) {
        const rows = await q<Record<string, any>[]>`
          SELECT ee.*, u.username, u.display_name, u.dept_code, u.industry_code
          FROM review_execution_expert ee
          JOIN sys_user u ON u.id = ee.user_id
          WHERE ee.execution_id = ${executionId}
          ORDER BY ee.assigned_at ASC
        `;
        return rows.map((r): ExecutionAssignmentWithUser => ({
          ...mapAssignmentRow(r),
          username: r.username,
          displayName: r.display_name,
          deptCode: r.dept_code,
          industryCode: r.industry_code,
        }));
      },

      async findActiveExecutionAssignment(executionId, userId) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM review_execution_expert
          WHERE execution_id = ${executionId} AND user_id = ${userId} AND status = 'ASSIGNED'
        `;
        return rows[0] ? mapAssignmentRow(rows[0]) : undefined;
      },

      async listActiveAssignmentsByExecutionIds(executionIds) {
        if (executionIds.length === 0) return [];
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM review_execution_expert
          WHERE execution_id = ANY(${[...new Set(executionIds)]}::uuid[]) AND status = 'ASSIGNED'
        `;
        return rows.map(mapAssignmentRow);
      },

      async replaceExecutionExpert(params) {
        await q`
          UPDATE review_execution_expert
          SET status = 'REPLACED', replaced_by_user_id = ${params.newUserId}, replace_reason = ${params.reason}
          WHERE id = ${params.oldAssignmentId}
        `;
        await q`
          INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
          VALUES (${params.newAssignmentId}, ${params.executionId}, ${params.newUserId}, 'REPLACEMENT', 'ASSIGNED', ${params.actorId})
          ON CONFLICT (execution_id, user_id) DO UPDATE SET
            assign_mode = 'REPLACEMENT',
            status = 'ASSIGNED',
            replaced_by_user_id = NULL,
            replace_reason = NULL,
            assigned_by = EXCLUDED.assigned_by,
            assigned_at = NOW()
        `;
      },

      async listExecutionSubmissions(executionId) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM review_submission WHERE execution_id = ${executionId}
          ORDER BY submitted_at ASC, id ASC
        `;
        return rows.map(mapSubmissionRow);
      },

      async listExecutionSubmissionsWithUsers(executionId) {
        const rows = await q<Record<string, any>[]>`
          SELECT s.*, u.username, u.display_name, u.dept_code, u.industry_code
          FROM review_submission s
          JOIN sys_user u ON u.id = s.expert_id
          WHERE s.execution_id = ${executionId}
          ORDER BY s.submitted_at ASC, s.id ASC
        `;
        return rows.map((r): ExecutionSubmissionWithUser => ({
          ...mapSubmissionRow(r),
          username: r.username,
          displayName: r.display_name,
          deptCode: r.dept_code,
          industryCode: r.industry_code,
        }));
      },

      async findExecutionSubmission(executionId, expertId) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM review_submission
          WHERE execution_id = ${executionId} AND expert_id = ${expertId}
        `;
        return rows[0] ? mapSubmissionRow(rows[0]) : undefined;
      },

      async listSubmissionsByExecutionIds(executionIds) {
        if (executionIds.length === 0) return [];
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM review_submission
          WHERE execution_id = ANY(${[...new Set(executionIds)]}::uuid[])
        `;
        return rows.map(mapSubmissionRow);
      },

      async upsertExecutionSubmission(input) {
        await q`
          INSERT INTO review_submission (id, execution_id, expert_id, score_json, overall_comment, submitted_at)
          VALUES (${input.id}, ${input.executionId}, ${input.expertId}, ${q.json(input.score as any)}, ${input.overallComment ?? ''}, NOW())
          ON CONFLICT (execution_id, expert_id) DO UPDATE SET
            score_json = EXCLUDED.score_json,
            overall_comment = EXCLUDED.overall_comment,
            submitted_at = NOW()
        `;
      },

      async listExecutionObjectiveValues(executionId) {
        const rows = await q<Record<string, any>[]>`
          SELECT o.*, u.display_name AS entered_by_name
          FROM review_execution_objective o
          LEFT JOIN sys_user u ON u.id = o.entered_by
          WHERE o.execution_id = ${executionId}
          ORDER BY o.item_id ASC
        `;
        return rows.map(mapObjectiveRow);
      },

      async upsertExecutionObjectiveValues(executionId, rows) {
        for (const r of rows) {
          await q`
            INSERT INTO review_execution_objective
              (execution_id, item_id, not_applicable, target_count, actual_count, result_score, result_passed, comment, entered_by, entered_at)
            VALUES (${executionId}, ${r.itemId}, ${r.notApplicable}, ${r.target}, ${r.actual}, ${r.resultScore}, ${r.resultPassed}, ${r.comment}, ${r.enteredBy}, COALESCE(${r.enteredAt ?? null}::timestamptz, NOW()))
            ON CONFLICT (execution_id, item_id) DO UPDATE SET
              not_applicable = EXCLUDED.not_applicable,
              target_count = EXCLUDED.target_count,
              actual_count = EXCLUDED.actual_count,
              result_score = EXCLUDED.result_score,
              result_passed = EXCLUDED.result_passed,
              comment = EXCLUDED.comment,
              entered_by = EXCLUDED.entered_by,
              entered_at = EXCLUDED.entered_at
          `;
        }
      },

      async deleteExecutionObjectiveValues(executionId, itemIds) {
        if (itemIds.length === 0) return;
        await q`
          DELETE FROM review_execution_objective
          WHERE execution_id = ${executionId} AND item_id = ANY(${itemIds}::text[])
        `;
      },

      async completeExecution(executionId, params) {
        const overall = params.overallScore;
        await q`
          UPDATE review_execution
          SET lifecycle_status = 'COMPLETED',
              outcome = ${overall.outcome},
              submitted_expert_count = ${params.submittedExpertCount},
              total_score = ${overall.totalScore ?? null},
              final_score = ${overall.finalScore ?? null},
              is_capped = ${overall.capped},
              overall_score_json = ${q.json(overall as any)},
              summary_comment = ${params.summaryComment ?? null},
              completed_by = ${params.completedBy},
              completed_at = NOW(),
              updated_at = NOW()
          WHERE id = ${executionId}
        `;
      },

      async revokeOrAbortExecution(executionId, params) {
        await q`
          UPDATE review_execution
          SET lifecycle_status = ${params.lifecycleStatus},
              outcome = ${params.outcome},
              is_revoked = true,
              revoke_reason = ${params.reason},
              revoked_by = ${params.revokedBy},
              revoked_at = NOW(),
              submitted_expert_count = COALESCE(${params.submittedExpertCount ?? null}, submitted_expert_count),
              overall_score_json = COALESCE(${params.overallScore ? q.json(params.overallScore as any) : null}, overall_score_json),
              updated_at = NOW()
          WHERE id = ${executionId}
        `;
      },

      async listMyScoringExecutions(userId) {
        const rows = await q<Record<string, any>[]>`
          SELECT e.id AS execution_id, e.activity_id, a.title AS activity_title,
                 p.id AS project_id, p.name AS project_name, p.project_code,
                 a.stage_name, e.depth, e.score_cap,
                 s.submitted_at
          FROM review_execution_expert ee
          JOIN review_execution e ON e.id = ee.execution_id
          JOIN activity a ON a.id = e.activity_id
          JOIN project p ON p.id = a.project_id
          LEFT JOIN review_submission s ON s.execution_id = e.id AND s.expert_id = ${userId}
          WHERE ee.user_id = ${userId} AND ee.status = 'ASSIGNED' AND e.lifecycle_status = 'SCORING' AND e.is_revoked = false
          ORDER BY e.created_at DESC
        `;
        return rows.map((r): MyScoringExecutionTodo => ({
          executionId: r.execution_id,
          activityId: r.activity_id,
          activityTitle: r.activity_title,
          projectId: r.project_id,
          projectName: r.project_name,
          projectCode: r.project_code,
          stageName: r.stage_name,
          depth: Number(r.depth),
          scoreCap: r.score_cap === null || r.score_cap === undefined ? null : Number(r.score_cap),
          submitted: !!r.submitted_at,
          submittedAt: toIsoString(r.submitted_at),
        }));
      },

      async listInFlightExecutionsForAdmin() {
        const rows = await q<Record<string, any>[]>`
          SELECT e.id AS execution_id, e.activity_id, a.title AS activity_title,
                 p.id AS project_id, p.name AS project_name, a.stage_name,
                 e.depth, e.lifecycle_status,
                 (SELECT COUNT(*)::int FROM review_execution_expert ee WHERE ee.execution_id = e.id AND ee.status = 'ASSIGNED') AS expert_total,
                 (SELECT COUNT(*)::int FROM review_submission s
                    JOIN review_execution_expert x
                      ON x.execution_id = s.execution_id AND x.user_id = s.expert_id AND x.status = 'ASSIGNED'
                   WHERE s.execution_id = e.id) AS expert_submitted
          FROM review_execution e
          JOIN activity a ON a.id = e.activity_id
          JOIN project p ON p.id = a.project_id
          WHERE e.lifecycle_status IN ('PREPARING', 'SCORING') AND e.is_revoked = false
          ORDER BY e.created_at DESC
        `;
        return rows.map((r): AdminExecutionTodo => ({
          executionId: r.execution_id,
          activityId: r.activity_id,
          activityTitle: r.activity_title,
          projectId: r.project_id,
          projectName: r.project_name,
          stageName: r.stage_name,
          depth: Number(r.depth),
          lifecycleStatus: r.lifecycle_status as ExecutionLifecycleStatus,
          expertTotal: Number(r.expert_total ?? 0),
          expertSubmitted: Number(r.expert_submitted ?? 0),
        }));
      },
    };

    const notifications: NotificationRepository = {
      async insertNotification(input) {
        await q`
          INSERT INTO sys_notification (id, recipient_id, category, title, content, target_url, ref_entity_id)
          VALUES (${input.id}, ${input.recipientId}, ${input.category}, ${input.title}, ${input.content}, ${input.targetUrl}, ${input.refEntityId ?? null})
        `;
      },

      async listNotifications(recipientId, isReadFilter, page, pageSize) {
        const conditions = ['recipient_id = $1'];
        const args: any[] = [recipientId];
        if (isReadFilter === true) conditions.push('is_read = true');
        if (isReadFilter === false) conditions.push('is_read = false');
        const whereSql = conditions.join(' AND ');
        const countRows = await q.unsafe<{ c: number }[]>(
          `SELECT COUNT(*)::int AS c FROM sys_notification WHERE ${whereSql}`,
          args,
        );
        const rows = await q.unsafe<Record<string, any>[]>(
          `SELECT * FROM sys_notification WHERE ${whereSql} ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
          [recipientId, pageSize, (page - 1) * pageSize],
        );
        return {
          items: rows.map((n): NotificationRecord => ({
            id: n.id,
            category: n.category,
            title: n.title,
            content: n.content ?? null,
            targetUrl: n.target_url ?? null,
            refEntityId: n.ref_entity_id ?? null,
            isRead: Boolean(n.is_read),
            createdAt: toIsoStringRequired(n.created_at),
          })),
          total: Number(countRows[0]?.c ?? 0),
        };
      },

      async countUnreadNotifications(recipientId) {
        const rows = await q<{ cnt: number }[]>`
          SELECT COUNT(*)::int AS cnt FROM sys_notification WHERE recipient_id = ${recipientId} AND is_read = false
        `;
        return Number(rows[0]?.cnt ?? 0);
      },

      async findNotificationRecipient(notificationId) {
        const rows = await q<{ recipient_id: string }[]>`
          SELECT recipient_id FROM sys_notification WHERE id = ${notificationId}
        `;
        return rows[0]?.recipient_id;
      },

      async markNotificationRead(notificationId, recipientId) {
        await q`UPDATE sys_notification SET is_read = true WHERE id = ${notificationId} AND recipient_id = ${recipientId}`;
      },

      async markAllNotificationsRead(recipientId) {
        await q`UPDATE sys_notification SET is_read = true WHERE recipient_id = ${recipientId} AND is_read = false`;
      },
    };

    const audit: AuditRepository = {
      async recordAuditLog(entry) {
        await q`
          INSERT INTO business_audit_log
            (trace_id, actor_id, actor_role, action, target_type, target_id, reason, diff_snapshot, client_ip)
          VALUES (${entry.traceId}, ${entry.actorId ?? null}, ${entry.actorRole}, ${entry.action}, ${entry.targetType}, ${entry.targetId}, ${entry.reason ?? null}, ${q.json((entry.diffSnapshot ?? {}) as any)}, ${entry.clientIp ?? null})
        `;
      },
    };

    const traces: AgentTraceRepository = {
      async createRunTrace(input) {
        await q`
          INSERT INTO agent_run_trace
            (id, trace_id, agent_type, business_ref_id, triggered_by, model_config_id, model_name, skill_package_id, ontology_version, status, input_snapshot)
          VALUES (${input.id}, ${input.traceId}, ${input.agentType}, ${input.businessRefId ?? null}, ${input.triggeredBy ?? null}, ${input.modelConfigId}, ${input.modelName}, ${input.skillPackageId ?? null}, ${input.ontologyVersion ?? null}, 'RUNNING', ${q.json(input.inputSnapshot as any)})
        `;
      },

      async completeRunTrace(traceRecordId, patch) {
        await q`
          UPDATE agent_run_trace
          SET status = ${patch.status},
              steps_json = ${q.json(patch.steps as any)},
              output_json = ${q.json(patch.outputPayload as any)},
              retry_count = ${patch.retryCount},
              prompt_tokens = ${patch.promptTokens},
              completion_tokens = ${patch.completionTokens},
              latency_ms = ${patch.latencyMs},
              model_config_id = COALESCE(${patch.modelConfigId ?? null}, model_config_id),
              model_name = COALESCE(${patch.modelName ?? null}, model_name)
          WHERE id = ${traceRecordId}
        `;
      },

      async listRunTraceRefsBefore(createdBefore) {
        const rows = await q<Record<string, any>[]>`
          SELECT id, agent_type, business_ref_id FROM agent_run_trace
          WHERE created_at < ${createdBefore}::timestamptz
        `;
        return rows.map((r) => ({
          id: String(r.id),
          agentType: String(r.agent_type),
          businessRefId: r.business_ref_id ? String(r.business_ref_id) : null,
        }));
      },

      async deleteRunTraces(ids) {
        if (ids.length === 0) return 0;
        const result = await q`
          DELETE FROM agent_run_trace WHERE id = ANY(${[...new Set(ids)]}::uuid[])
        `;
        return result.count;
      },
    };

    const dashboard: DashboardRepository = {
      async listDashboardItems(filter) {
        const conditions: string[] = ['a.review_id IS NOT NULL'];
        const args: any[] = [];
        if (filter.batchId) {
          args.push(filter.batchId);
          conditions.push(`p.batch_id = $${args.length}`);
        }
        if (filter.stageCode) {
          args.push(filter.stageCode);
          conditions.push(`a.stage_code = $${args.length}`);
        }
        if (filter.reviewId) {
          args.push(filter.reviewId);
          conditions.push(`a.review_id = $${args.length}`);
        }
        const where = `WHERE ${conditions.join(' AND ')}`;
        const rows = await q.unsafe<Record<string, any>[]>(
          `SELECT a.id AS activity_id, a.review_id, a.stage_code, a.status, a.current_execution_id,
                  p.id AS project_id, p.project_code, p.name AS project_name, p.batch_id,
                  (SELECT COUNT(*)::int FROM review_execution e
                    WHERE e.activity_id = a.id AND NOT e.is_revoked
                      AND e.lifecycle_status <> 'PREPARING') AS round_count,
                  (SELECT COUNT(*)::int FROM review_execution_expert x
                     JOIN review_execution e ON e.id = x.execution_id
                    WHERE e.id = a.current_execution_id AND e.lifecycle_status = 'SCORING'
                      AND x.status = 'ASSIGNED') AS scoring_assigned,
                  (SELECT COUNT(*)::int FROM review_submission s
                     JOIN review_execution e ON e.id = s.execution_id
                     JOIN review_execution_expert x
                       ON x.execution_id = e.id AND x.user_id = s.expert_id AND x.status = 'ASSIGNED'
                    WHERE e.id = a.current_execution_id AND e.lifecycle_status = 'SCORING') AS scoring_submitted
           FROM activity a
           JOIN project p ON p.id = a.project_id
           ${where}
           ORDER BY a.stage_order, p.project_code, a.sort_order`,
          args,
        );
        return rows.map((r) => ({
          activityId: String(r.activity_id),
          reviewId: String(r.review_id),
          stageCode: String(r.stage_code),
          projectId: String(r.project_id),
          projectCode: String(r.project_code),
          projectName: String(r.project_name),
          batchId: r.batch_id ? String(r.batch_id) : null,
          status: r.status as ActivityStatus,
          currentExecutionId: r.current_execution_id ? String(r.current_execution_id) : null,
          roundCount: Number(r.round_count ?? 0),
          scoringAssigned: Number(r.scoring_assigned ?? 0),
          scoringSubmitted: Number(r.scoring_submitted ?? 0),
        }));
      },
    };

    const toAnalysis = (r: Record<string, any>): DashboardAnalysisRecord => ({
      id: String(r.id),
      scopeType: r.scope_type,
      scopeKey: String(r.scope_key),
      scope: readJsonbColumn(r.scope_json, {
        type: 'OVERVIEW',
      } as DashboardAnalysisScope),
      dataFingerprint: String(r.data_fingerprint),
      inputSnapshot: readJsonbColumn(r.input_snapshot_json, {} as Record<string, unknown>),
      output: readJsonbColumn(r.output_json, {
        summary: '',
        findings: [],
        watchItems: [],
      } as DashboardAnalysisOutput),
      modelName: String(r.model_name),
      traceRecordId: r.trace_record_id ? String(r.trace_record_id) : null,
      createdBy: String(r.created_by),
      createdAt: toIsoStringRequired(r.created_at),
    });

    const dashboardAnalyses: DashboardAnalysisRepository = {
      async createAnalysis(record) {
        await q`
          INSERT INTO dashboard_analysis
            (id, scope_type, scope_key, scope_json, data_fingerprint, input_snapshot_json, output_json, model_name, trace_record_id, created_by)
          VALUES (${record.id}, ${record.scopeType}, ${record.scopeKey}, ${q.json(record.scope as any)}, ${record.dataFingerprint}, ${q.json(record.inputSnapshot as any)}, ${q.json(record.output as any)}, ${record.modelName}, ${record.traceRecordId}, ${record.createdBy})
        `;
      },
      async listAnalysisHeads(scopeKey, limit) {
        const rows = await q<Record<string, any>[]>`
          SELECT ${q(DASHBOARD_ANALYSIS_HEAD_COLUMNS)} FROM dashboard_analysis
          WHERE scope_key = ${scopeKey}
          ORDER BY created_at DESC, id DESC LIMIT ${limit}
        `;
        return rows.map((r): DashboardAnalysisHead => ({
          id: String(r.id),
          modelName: String(r.model_name),
          createdAt: toIsoStringRequired(r.created_at),
        }));
      },
      async findAnalysisById(analysisId) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM dashboard_analysis WHERE id = ${analysisId}
        `;
        return rows[0] ? toAnalysis(rows[0]) : undefined;
      },
      async listAnalysisScopesByTraceIds(traceIds) {
        if (traceIds.length === 0) return [];
        const rows = await q<Record<string, any>[]>`
          SELECT trace_record_id, scope_json FROM dashboard_analysis
          WHERE trace_record_id = ANY(${[...new Set(traceIds)]}::uuid[])
        `;
        return rows.map((r) => ({
          traceRecordId: String(r.trace_record_id),
          scope: readJsonbColumn(r.scope_json, {
            type: 'OVERVIEW',
          } as DashboardAnalysisScope),
        }));
      },
    };

    return {
      auth,
      admin,
      stages,
      batches,
      reviewKinds,
      reviews,
      tasks,
      projects,
      activities,
      rubrics,
      executions,
      notifications,
      audit,
      traces,
      dashboard,
      dashboardAnalyses,
    };
  };

  const maintenance: DatabaseMaintenancePort = {
    driver: 'postgres',
    storageEngineLabel: 'PostgreSQL 17 · v5.3 Dual-Engine',
    backupFileExtension: '.dump',

    async backupDatabaseSnapshot(backupFilePath) {
      const { args, env } = pgDumpInvocation(databaseUrl, backupFilePath);
      await execFileAsync('pg_dump', args, {
        timeout: 120_000,
        env: childProcessEnv(env),
      });
    },

    async isBackupClientAligned() {
      try {
        const [{ stdout }, verRows] = await Promise.all([
          execFileAsync('pg_dump', ['--version'], { timeout: 5_000 }),
          sql<{ server_version_num: string }[]>`SHOW server_version_num`,
        ]);
        const clientMajor = parsePgDumpMajorVersion(stdout);
        const serverMajor = parseServerMajorVersionNum(verRows[0]?.server_version_num ?? '');
        if (!clientMajor || !serverMajor || clientMajor !== serverMajor) {
          const { emit, suppressed } = backupCheckThrottle('mismatch');
          if (emit) {
            log.warn('backup.client_mismatch', {
              clientMajor: clientMajor ?? null,
              serverMajor: serverMajor ?? null,
              suppressedSinceLast: suppressed,
            });
          }
          return false;
        }
        return true;
      } catch (err) {
        // 多半是找不到 pg_dump（未安装或不在 PATH 中），自动备份会失败
        const { emit, suppressed } = backupCheckThrottle('unavailable');
        if (emit) log.warn('backup.client_unavailable', { suppressedSinceLast: suppressed, err });
        return false;
      }
    },

    async close() {
      await sql.end({ timeout: 5 });
    },
  };

  const rootBundle = buildBundle(sql);

  const runInTx = async <T>(fn: (txRepos: RepositoryBundle) => Promise<T>): Promise<T> => {
    const res = await sql.begin(async (tx) => fn(buildBundle(tx as unknown as Sql)));
    return res as T;
  };

  return {
    ...rootBundle,
    maintenance,
    runInTx,
  };
}
