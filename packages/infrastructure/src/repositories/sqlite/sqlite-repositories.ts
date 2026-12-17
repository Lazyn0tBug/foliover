import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import type { DbClient } from '../../../../db/src/schema.ts';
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
import { sqliteTimeToIso } from '../../../../db/src/pg/converters.ts';
import { DomainError } from '../../../../domain/src/common/errors.ts';
import { UpdateBuilder } from '../update-builder.ts';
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
import { recordAuditLog } from '../../audit.ts';
import { DASHBOARD_ANALYSIS_HEAD_COLUMNS, EXECUTION_SUMMARY_COLUMNS } from '../columns.ts';
import { parseJsonColumn } from '../json-column.ts';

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
    lockedUntil: sqliteTimeToIso(r.locked_until),
    mustChangePwd: Boolean(r.must_change_pwd),
    lastLoginAt: sqliteTimeToIso(r.last_login_at),
    createdAt: sqliteTimeToIso(r.created_at),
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

function mapStageRow(r: Record<string, any>): SkeletonStageDefinition {
  return {
    stageCode: r.stage_code,
    name: r.name,
    sortOrder: Number(r.sort_order),
    isActive: Boolean(r.is_active),
    projectStatusLabel: r.project_status_label ?? null,
    revision: Number(r.revision ?? 1),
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
    createdAt: sqliteTimeToIso(r.created_at),
    updatedAt: sqliteTimeToIso(r.updated_at),
  };
}

function mapBatchRow(r: Record<string, any>): ProjectBatch {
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
    materials: parseJsonColumn<MaterialRef[]>('materials_json', r.materials_json, []),
    status: r.status as ActivityStatus,
    currentExecutionId: r.current_execution_id ?? null,
    createdBy: r.created_by,
    createdAt: sqliteTimeToIso(r.created_at),
    updatedAt: sqliteTimeToIso(r.updated_at),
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
    createdAt: sqliteTimeToIso(r.created_at),
    updatedAt: sqliteTimeToIso(r.updated_at),
  };
}

function mapRubricRow(r: Record<string, any>): RubricRecord {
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

function mapRubricVersionRow(r: Record<string, any>): RubricVersionSummary {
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

function mapExecutionRow(r: Record<string, any>): ReviewExecution {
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
    assignedAt: sqliteTimeToIso(r.assigned_at),
  };
}

function mapSubmissionRow(r: Record<string, any>): ExecutionSubmission {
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
    enteredAt: sqliteTimeToIso(r.entered_at),
  };
}

/**
 * SQLite 单条语句的绑定参数有上限（编译选项 SQLITE_MAX_VARIABLE_NUMBER），
 * 批量 IN 查询按块执行再合并，块大小远低于常见上限。
 */
const IN_CHUNK_SIZE = 500;

function selectByIds(
  db: DbClient,
  ids: readonly string[],
  buildSql: (placeholders: string) => string,
): Array<Record<string, any>> {
  const unique = [...new Set(ids)];
  const rows: Array<Record<string, any>> = [];
  for (let i = 0; i < unique.length; i += IN_CHUNK_SIZE) {
    const chunk = unique.slice(i, i + IN_CHUNK_SIZE);
    const sql = buildSql(chunk.map(() => '?').join(', '));
    rows.push(...(db.prepare(sql).all(...chunk) as Array<Record<string, any>>));
  }
  return rows;
}

export function createSqliteRepositoryContext(db: DbClient): RepositoryContext {
  // A single DatabaseSync handle is shared by every request. While an explicit transaction is open
  // (and awaiting inside its callback), any other request's statement on the same handle would run
  // INSIDE that transaction: it would see uncommitted rows and be rolled back with it. So every
  // repository call made outside the transaction's async context waits on the same mutex.
  // Calls made from inside the transaction callback (tracked via AsyncLocalStorage) run directly,
  // and a nested runInTx joins the already-open transaction instead of deadlocking on the mutex.
  let lockTail: Promise<void> = Promise.resolve();
  const txContext = new AsyncLocalStorage<true>();

  const withConnectionLock = async <T>(work: () => Promise<T>): Promise<T> => {
    let release!: () => void;
    const prev = lockTail;
    lockTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await work();
    } finally {
      release();
    }
  };

  const runInTx = async <T>(fn: (txRepos: RepositoryBundle) => Promise<T>): Promise<T> => {
    if (txContext.getStore()) {
      // Nested call from inside an open transaction: join it.
      return fn(bundle);
    }
    return withConnectionLock(async () => {
      db.exec('BEGIN IMMEDIATE;');
      try {
        const result = await txContext.run(true, () => fn(bundle));
        db.exec('COMMIT;');
        return result;
      } catch (err) {
        try {
          db.exec('ROLLBACK;');
        } catch {
          // ignore rollback error if already rolled back
        }
        throw err;
      }
    });
  };

  const guardRepository = <R extends object>(repo: R): R => {
    const guarded = {} as Record<string, unknown>;
    for (const [key, value] of Object.entries(repo)) {
      if (typeof value === 'function') {
        const method = value as (...args: unknown[]) => Promise<unknown>;
        guarded[key] = (...args: unknown[]) =>
          txContext.getStore() ? method(...args) : withConnectionLock(() => method(...args));
      } else {
        guarded[key] = value;
      }
    }
    return guarded as R;
  };

  const auth: AuthRepository = {
    async findSessionWithUserByTokenHash(tokenHash) {
      const row = db
        .prepare(
          `SELECT s.id AS session_id, s.expires_at, s.revoked_at, u.*
           FROM sys_session s
           JOIN sys_user u ON u.id = s.user_id
           WHERE s.token_hash = ?`,
        )
        .get(tokenHash) as Record<string, any> | undefined;
      if (!row) return undefined;
      return {
        sessionId: row.session_id,
        expiresAt: sqliteTimeToIso(row.expires_at),
        revokedAt: sqliteTimeToIso(row.revoked_at),
        user: mapUserRow(row),
      };
    },

    async findUserAuthByUsername(username) {
      const row = db.prepare(`SELECT * FROM sys_user WHERE username = ?`).get(username) as
        | Record<string, any>
        | undefined;
      if (!row) return undefined;
      return {
        user: mapUserRow(row),
        passwordHash: String(row.password_hash),
      };
    },

    async findUserPasswordHash(userId) {
      const row = db.prepare(`SELECT password_hash FROM sys_user WHERE id = ?`).get(userId) as
        | { password_hash: string }
        | undefined;
      return row?.password_hash;
    },

    async recordFailedLogin(userId, maxAttempts, lockedUntilIfReached) {
      // 在库内加 1，并发的失败登录各自累加，不会因为读到同一个旧值而漏算。
      const row = db
        .prepare(
          `UPDATE sys_user
           SET failed_login_attempts = failed_login_attempts + 1,
               locked_until = CASE WHEN failed_login_attempts + 1 >= ? THEN ? ELSE locked_until END,
               updated_at = datetime('now')
           WHERE id = ?
           RETURNING failed_login_attempts`,
        )
        .get(maxAttempts, lockedUntilIfReached, userId) as
        | { failed_login_attempts: number }
        | undefined;
      const attempts = Number(row?.failed_login_attempts ?? 0);
      return { attempts, locked: attempts >= maxAttempts };
    },

    async upgradePasswordHash(userId, passwordHash) {
      db.prepare(
        `UPDATE sys_user SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(passwordHash, userId);
    },

    async recordLoginSuccessAndCreateSession(userId, session) {
      db.prepare(
        `UPDATE sys_user SET failed_login_attempts = 0, locked_until = NULL, last_login_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
      ).run(userId);
      db.prepare(
        `INSERT INTO sys_session (id, user_id, token_hash, ip_address, user_agent, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        session.id,
        userId,
        session.tokenHash,
        session.ipAddress ?? null,
        session.userAgent ?? null,
        session.expiresAt,
      );
    },

    async revokeSessionById(sessionId) {
      db.prepare(`UPDATE sys_session SET revoked_at = datetime('now') WHERE id = ?`).run(sessionId);
    },

    async revokeActiveSessionsForUser(userId, exceptSessionId) {
      if (exceptSessionId) {
        db.prepare(
          `UPDATE sys_session SET revoked_at = datetime('now')
           WHERE user_id = ? AND revoked_at IS NULL AND id <> ?`,
        ).run(userId, exceptSessionId);
        return;
      }
      db.prepare(
        `UPDATE sys_session SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`,
      ).run(userId);
    },

    async updatePasswordAndClearMustChange(userId, passwordHash) {
      db.prepare(
        `UPDATE sys_user SET password_hash = ?, must_change_pwd = 0, updated_at = datetime('now') WHERE id = ?`,
      ).run(passwordHash, userId);
    },
  };

  const admin: AdminRepository = {
    async getConfigValue<T>(key: string, fallback: T): Promise<T> {
      const row = db
        .prepare(`SELECT config_value FROM sys_config WHERE config_key = ?`)
        .get(key) as { config_value: string } | undefined;
      if (!row) return fallback;
      return parseJsonColumn<T>('config_value', row.config_value, fallback);
    },

    async listConfigs() {
      const rows = db
        .prepare(
          `SELECT config_key, config_value, description, updated_at FROM sys_config ORDER BY config_key ASC`,
        )
        .all() as Array<Record<string, any>>;
      return rows.map((r): ConfigItemRecord => ({
        configKey: r.config_key,
        value: parseJsonColumn('config_value', r.config_value, r.config_value),
        description: r.description ?? null,
        updatedAt: sqliteTimeToIso(r.updated_at),
      }));
    },

    async upsertConfig(configKey, value, actorId) {
      db.prepare(
        `INSERT INTO sys_config (config_key, config_value, updated_by, updated_at)
         VALUES (?, ?, ?, datetime('now'))
         ON CONFLICT (config_key) DO UPDATE SET
           config_value = excluded.config_value,
           updated_by = excluded.updated_by,
           updated_at = datetime('now')`,
      ).run(configKey, JSON.stringify(value), actorId);
    },

    async listDicts(dictType, includeInactive) {
      const rows = db
        .prepare(
          `SELECT id, dict_type, dict_code, dict_label, sort_order, extra_json, is_active
           FROM sys_dict
           WHERE dict_type = ? ${includeInactive ? '' : 'AND is_active = 1'}
           ORDER BY sort_order ASC, dict_code ASC`,
        )
        .all(dictType) as Array<Record<string, any>>;
      return rows.map((r): DictItemRecord => ({
        id: r.id,
        dictType: r.dict_type,
        code: r.dict_code,
        label: r.dict_label,
        sortOrder: Number(r.sort_order),
        extra: parseJsonColumn<Record<string, unknown>>('extra_json', r.extra_json, {}),
        isActive: Boolean(r.is_active),
      }));
    },

    async upsertDict(input) {
      db.prepare(
        `INSERT INTO sys_dict (id, dict_type, dict_code, dict_label, sort_order, extra_json, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (dict_type, dict_code) DO UPDATE SET
           dict_label = excluded.dict_label,
           sort_order = excluded.sort_order,
           extra_json = excluded.extra_json,
           is_active = excluded.is_active`,
      ).run(
        input.id,
        input.dictType,
        input.dictCode,
        input.dictLabel,
        input.sortOrder,
        JSON.stringify(input.extra),
        input.isActive ? 1 : 0,
      );
    },

    async listUsers(filter) {
      const conditions: string[] = [];
      const args: any[] = [];
      if (filter.keyword) {
        conditions.push(`(username LIKE ? OR display_name LIKE ? OR emp_no LIKE ?)`);
        args.push(`%${filter.keyword}%`, `%${filter.keyword}%`, `%${filter.keyword}%`);
      }
      if (filter.deptCode) {
        conditions.push(`dept_code = ?`);
        args.push(filter.deptCode);
      }
      if (filter.industryCode) {
        conditions.push(`industry_code = ?`);
        args.push(filter.industryCode);
      }
      if (filter.platformRole) {
        conditions.push(`platform_role = ?`);
        args.push(filter.platformRole);
      }
      if (typeof filter.isExpert === 'boolean') {
        conditions.push(`is_expert = ?`);
        args.push(filter.isExpert ? 1 : 0);
      }
      if (filter.status) {
        conditions.push(`status = ?`);
        args.push(filter.status);
      }

      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const total = (
        db.prepare(`SELECT COUNT(*) AS c FROM sys_user ${whereSql}`).get(...args) as { c: number }
      ).c;
      const rows = db
        .prepare(`SELECT * FROM sys_user ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
        .all(...args, filter.pageSize, (filter.page - 1) * filter.pageSize) as Array<
        Record<string, any>
      >;

      return { items: rows.map(mapUserRow), total };
    },

    async countUsersByRole() {
      const rows = db
        .prepare(`SELECT platform_role, COUNT(*) AS c FROM sys_user GROUP BY platform_role`)
        .all() as Array<{ platform_role: PlatformRole; c: number }>;
      const counts: Record<PlatformRole, number> = { SYS_ADMIN: 0, BIZ_ADMIN: 0, USER: 0 };
      for (const r of rows) {
        if (r.platform_role in counts) {
          counts[r.platform_role] = Number(r.c);
        }
      }
      return counts;
    },

    async listExperts(filter) {
      const conditions: string[] = [];
      const args: any[] = [];
      if (!filter.includeNonExperts) {
        conditions.push(`u.is_expert = 1`);
      }
      if (filter.industryCode) {
        conditions.push(`u.industry_code = ?`);
        args.push(filter.industryCode);
      }
      if (filter.keyword) {
        conditions.push(`(u.username LIKE ? OR u.display_name LIKE ?)`);
        args.push(`%${filter.keyword}%`, `%${filter.keyword}%`);
      }
      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db
        .prepare(
          `SELECT u.id, u.username, u.display_name, u.dept_code, u.industry_code, u.is_expert,
             (
               SELECT COUNT(*)
               FROM review_execution_expert ee
               JOIN review_execution e ON e.id = ee.execution_id
               WHERE ee.user_id = u.id AND ee.status = 'ASSIGNED' AND e.lifecycle_status = 'SCORING' AND e.is_revoked = 0
             ) AS pending_count
           FROM sys_user u
           ${whereSql}
           ORDER BY u.is_expert DESC, u.display_name ASC`,
        )
        .all(...args) as Array<Record<string, any>>;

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
      db.prepare(
        `UPDATE sys_user SET is_expert = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(isExpert ? 1 : 0, userId);
    },

    async findUserById(userId) {
      const row = db.prepare(`SELECT * FROM sys_user WHERE id = ?`).get(userId) as
        | Record<string, any>
        | undefined;
      return row ? mapUserRow(row) : undefined;
    },

    async findUsersByIds(userIds) {
      return selectByIds(db, userIds, (ph) => `SELECT * FROM sys_user WHERE id IN (${ph})`).map(
        mapUserRow,
      );
    },

    async findUserIdByUsername(username) {
      const row = db.prepare(`SELECT id FROM sys_user WHERE username = ?`).get(username) as
        | { id: string }
        | undefined;
      return row?.id;
    },

    async createUser(input) {
      db.prepare(
        `INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, job_grade, is_expert, platform_role, status, must_change_pwd)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 1)`,
      ).run(
        input.id,
        input.username,
        input.passwordHash,
        input.displayName,
        input.empNo ?? null,
        input.deptCode,
        input.industryCode,
        input.jobGrade ?? null,
        input.isExpert ? 1 : 0,
        input.platformRole,
      );
    },

    async updateUser(userId, patch) {
      db.prepare(
        `UPDATE sys_user
         SET display_name = ?, dept_code = ?, industry_code = ?, job_grade = ?, platform_role = ?, status = ?, is_expert = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(
        patch.displayName,
        patch.deptCode,
        patch.industryCode,
        patch.jobGrade,
        patch.platformRole,
        patch.status,
        patch.isExpert ? 1 : 0,
        userId,
      );
    },

    async resetUserPassword(userId, passwordHash) {
      db.prepare(
        `UPDATE sys_user
         SET password_hash = ?, must_change_pwd = 1, failed_login_attempts = 0, locked_until = NULL, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(passwordHash, userId);
    },

    async listAuditLogs(filter) {
      const conditions: string[] = [];
      const args: any[] = [];
      if (filter.action) {
        conditions.push(`a.action = ?`);
        args.push(filter.action);
      }
      if (filter.targetType) {
        conditions.push(`a.target_type = ?`);
        args.push(filter.targetType);
      }
      if (filter.targetId) {
        conditions.push(`a.target_id = ?`);
        args.push(filter.targetId);
      }
      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const total = (
        db.prepare(`SELECT COUNT(*) AS c FROM business_audit_log a ${whereSql}`).get(...args) as {
          c: number;
        }
      ).c;
      const rows = db
        .prepare(
          `SELECT a.*, u.display_name AS actor_name
           FROM business_audit_log a
           LEFT JOIN sys_user u ON u.id = a.actor_id
           ${whereSql}
           ORDER BY a.id DESC LIMIT ? OFFSET ?`,
        )
        .all(...args, filter.pageSize, (filter.page - 1) * filter.pageSize) as Array<
        Record<string, any>
      >;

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
          diffSnapshot: parseJsonColumn<Record<string, unknown>>(
            'diff_snapshot',
            r.diff_snapshot,
            {},
          ),
          clientIp: r.client_ip ?? null,
          createdAt: sqliteTimeToIso(r.created_at),
        })),
        total,
      };
    },

    async pingDbLatency() {
      const start = Date.now();
      db.prepare(`SELECT 1 AS ok`).get();
      return Date.now() - start;
    },

    async listModels() {
      const rows = db
        .prepare(`SELECT * FROM ai_model_config ORDER BY priority ASC, created_at ASC`)
        .all() as Array<Record<string, any>>;
      return rows.map(mapModelRow);
    },

    async findModelById(modelId) {
      const row = db.prepare(`SELECT * FROM ai_model_config WHERE id = ?`).get(modelId) as
        | Record<string, any>
        | undefined;
      return row ? mapModelRow(row) : undefined;
    },

    async createModel(input) {
      db.prepare(
        `INSERT INTO ai_model_config
          (id, display_name, provider_type, priority, base_url, api_key_encrypted, api_key_mask, model_name, default_params_json, timeout_ms, is_active, created_by)
         VALUES (?, ?, 'OPENAI_COMPATIBLE', (SELECT COALESCE(MAX(priority), 0) + 1 FROM ai_model_config), ?, ?, ?, ?, ?, ?, 1, ?)`,
      ).run(
        input.id,
        input.displayName,
        input.baseUrl,
        input.apiKeyEncrypted,
        input.apiKeyMask,
        input.modelName,
        JSON.stringify(input.defaultParams),
        input.timeoutMs,
        input.createdBy,
      );
    },

    async updateModel(modelId, patch) {
      db.prepare(
        `UPDATE ai_model_config
         SET display_name = ?, base_url = ?, api_key_encrypted = ?, api_key_mask = ?, model_name = ?,
             default_params_json = ?, timeout_ms = ?, is_active = ?, updated_by = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(
        patch.displayName,
        patch.baseUrl,
        patch.apiKeyEncrypted,
        patch.apiKeyMask,
        patch.modelName,
        JSON.stringify(patch.defaultParams),
        patch.timeoutMs,
        patch.isActive ? 1 : 0,
        patch.updatedBy,
        modelId,
      );
    },

    async recordModelTestResult(modelId, status, latencyMs) {
      db.prepare(
        `UPDATE ai_model_config
         SET last_tested_at = datetime('now'), last_test_status = ?, last_test_latency_ms = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(status, latencyMs, modelId);
    },

    async deleteModel(modelId) {
      db.prepare(`DELETE FROM ai_model_config WHERE id = ?`).run(modelId);
    },

    async reorderModels(orderedIds, actorId) {
      const stmt = db.prepare(
        `UPDATE ai_model_config SET priority = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?`,
      );
      orderedIds.forEach((id, index) => stmt.run(index + 1, actorId, id));
    },
  };

  const stages: StageCatalogRepository = {
    async listStageDefinitions(includeInactive) {
      const rows = db
        .prepare(
          `SELECT stage_code, name, sort_order, is_active, project_status_label, revision
           FROM stage_definition
           ${includeInactive ? '' : 'WHERE is_active = 1'}
           ORDER BY sort_order ASC, stage_code ASC`,
        )
        .all() as Array<Record<string, any>>;
      return rows.map(mapStageRow);
    },

    async listUsedStageCodes() {
      const rows = db
        .prepare(
          `SELECT DISTINCT stage_code FROM activity
           UNION
           SELECT DISTINCT current_stage_code AS stage_code FROM project WHERE current_stage_code IS NOT NULL`,
        )
        .all() as Array<{ stage_code: string }>;
      return rows.map((r) => r.stage_code);
    },

    async replaceStageDefinitions(params) {
      // Clear active sort_order index slots first so arbitrary reordering never violates uq_stage_def_order
      db.prepare(`UPDATE stage_definition SET is_active = 0`).run();

      const upsert = db.prepare(
        `INSERT INTO stage_definition (stage_code, name, sort_order, is_active, project_status_label, revision, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT (stage_code) DO UPDATE SET
           name = excluded.name,
           sort_order = excluded.sort_order,
           is_active = excluded.is_active,
           project_status_label = excluded.project_status_label,
           revision = excluded.revision,
           updated_by = excluded.updated_by,
           updated_at = datetime('now')`,
      );

      for (const s of params.stages) {
        upsert.run(
          s.stageCode,
          s.name,
          s.sortOrder,
          s.isActive ? 1 : 0,
          s.projectStatusLabel ?? null,
          params.nextRevision,
          params.actorId,
        );
      }
    },
  };

  const batches: ProjectBatchRepository = {
    async listBatches() {
      const rows = db
        .prepare(
          `SELECT b.*, (SELECT COUNT(*) FROM project p WHERE p.batch_id = b.id) AS project_count
           FROM project_batch b
           ORDER BY b.sort_order ASC, b.created_at DESC`,
        )
        .all() as Array<Record<string, any>>;
      return rows.map((r) => ({ ...mapBatchRow(r), projectCount: Number(r.project_count ?? 0) }));
    },

    async findBatchById(batchId) {
      const row = db.prepare(`SELECT * FROM project_batch WHERE id = ?`).get(batchId) as
        | Record<string, any>
        | undefined;
      return row ? mapBatchRow(row) : undefined;
    },

    async findBatchByCode(batchCode) {
      const row = db.prepare(`SELECT * FROM project_batch WHERE batch_code = ?`).get(batchCode) as
        | Record<string, any>
        | undefined;
      return row ? mapBatchRow(row) : undefined;
    },

    async createBatch(input) {
      db.prepare(
        `INSERT INTO project_batch (id, batch_code, name, description, sort_order)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(input.id, input.batchCode, input.name, input.description ?? null, input.sortOrder);
    },

    async updateBatch(batchId, patch) {
      const update = new UpdateBuilder('sqlite', 'project_batch')
        .set('name', patch.name)
        .set('description', patch.description)
        .set('sort_order', patch.sortOrder);
      if (!update.hasChanges) return;
      const statement = update.buildById(batchId);
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },

    async deleteBatch(batchId) {
      db.prepare(`DELETE FROM project_batch WHERE id = ?`).run(batchId);
    },

    async setProjectsBatch(projectIds, batchId) {
      const upd = db.prepare(
        `UPDATE project SET batch_id = ?, updated_at = datetime('now') WHERE id = ?`,
      );
      for (const id of projectIds) {
        upd.run(batchId, id);
      }
    },
  };

  const reviewKinds: ReviewKindRepository = {
    async listReviewKinds(includeInactive) {
      const rows = db
        .prepare(
          `SELECT * FROM review_kind
           ${includeInactive ? '' : 'WHERE is_active = 1'}
           ORDER BY sort_order ASC, kind_code ASC`,
        )
        .all() as Array<Record<string, any>>;
      return rows.map(mapReviewKindRow);
    },

    async findReviewKind(kindCode) {
      const row = db.prepare(`SELECT * FROM review_kind WHERE kind_code = ?`).get(kindCode) as
        | Record<string, any>
        | undefined;
      return row ? mapReviewKindRow(row) : undefined;
    },

    async replaceReviewKinds(params) {
      db.prepare(`UPDATE review_kind SET is_active = 0`).run();
      const upsert = db.prepare(
        `INSERT INTO review_kind (kind_code, name, stage_code, allow_late_join, sort_order, is_active, revision, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT (kind_code) DO UPDATE SET
           name = excluded.name,
           stage_code = excluded.stage_code,
           allow_late_join = excluded.allow_late_join,
           sort_order = excluded.sort_order,
           is_active = excluded.is_active,
           revision = excluded.revision,
           updated_by = excluded.updated_by,
           updated_at = datetime('now')`,
      );
      for (const k of params.kinds) {
        upsert.run(
          k.kindCode,
          k.name,
          k.stageCode,
          k.allowLateJoin ? 1 : 0,
          k.sortOrder,
          k.isActive ? 1 : 0,
          params.nextRevision,
          params.actorId,
        );
      }
    },
  };

  const projects: SkeletonProjectRepository = {
    async listProjects(filter) {
      const where: string[] = [];
      const args: any[] = [];
      if (filter?.batchId) {
        where.push('p.batch_id = ?');
        args.push(filter.batchId);
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const rows = db
        .prepare(
          `SELECT p.*, u.display_name AS owner_name, sd.name AS current_stage_name, pb.name AS batch_name,
             (SELECT COUNT(*) FROM activity a WHERE a.project_id = p.id) AS activity_count,
             (SELECT COUNT(*) FROM activity a WHERE a.project_id = p.id AND a.status = 'PASSED') AS passed_count
           FROM project p
           LEFT JOIN sys_user u ON u.id = p.owner_id
           LEFT JOIN stage_definition sd ON sd.stage_code = p.current_stage_code
           LEFT JOIN project_batch pb ON pb.id = p.batch_id
           ${whereSql}
           ORDER BY p.updated_at DESC, p.created_at DESC`,
        )
        .all(...args) as Array<Record<string, any>>;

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
      const ids = projectIds ?? [];
      if (projectIds && ids.length === 0) return [];
      const inSql = projectIds ? `AND project_id IN (${ids.map(() => '?').join(', ')})` : '';
      const rows = db
        .prepare(
          `SELECT DISTINCT project_id, stage_code FROM activity
           WHERE activity_type = 'REVIEW' AND status = 'PASSED' ${inSql}`,
        )
        .all(...ids) as Array<{ project_id: string; stage_code: string }>;
      return rows.map((r) => ({ projectId: r.project_id, stageCode: r.stage_code }));
    },

    async listMemberProjectIds(userId) {
      const rows = db
        .prepare(`SELECT project_id FROM project_member WHERE user_id = ?`)
        .all(userId) as Array<{
        project_id: string;
      }>;
      return rows.map((r) => r.project_id);
    },

    async listExpertAssignedProjectIds(userId) {
      const rows = db
        .prepare(
          `SELECT DISTINCT a.project_id
           FROM review_execution_expert ee
           JOIN review_execution e ON e.id = ee.execution_id
           JOIN activity a ON a.id = e.activity_id
           WHERE ee.user_id = ? AND ee.status = 'ASSIGNED' AND e.is_revoked = 0`,
        )
        .all(userId) as Array<{ project_id: string }>;
      return rows.map((r) => r.project_id);
    },

    async findProjectById(projectId) {
      const row = db.prepare(`SELECT * FROM project WHERE id = ?`).get(projectId) as
        | Record<string, any>
        | undefined;
      return row ? mapProjectRow(row) : undefined;
    },

    async findProjectsByIds(projectIds) {
      return selectByIds(db, projectIds, (ph) => `SELECT * FROM project WHERE id IN (${ph})`).map(
        mapProjectRow,
      );
    },

    async findProjectByCode(projectCode) {
      const row = db.prepare(`SELECT * FROM project WHERE project_code = ?`).get(projectCode) as
        | Record<string, any>
        | undefined;
      return row ? mapProjectRow(row) : undefined;
    },

    async listProjectMembersWithUsers(projectId) {
      const rows = db
        .prepare(
          `SELECT pm.user_id, pm.project_role, u.username, u.display_name, u.dept_code, u.industry_code
           FROM project_member pm
           JOIN sys_user u ON u.id = pm.user_id
           WHERE pm.project_id = ?
           ORDER BY CASE WHEN pm.project_role = 'OWNER' THEN 0 ELSE 1 END, u.display_name ASC`,
        )
        .all(projectId) as Array<Record<string, any>>;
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
      const row = db
        .prepare(`SELECT project_role FROM project_member WHERE project_id = ? AND user_id = ?`)
        .get(projectId, userId) as { project_role: string } | undefined;
      return row?.project_role;
    },

    async getProjectMemberIds(projectId) {
      const rows = db
        .prepare(`SELECT user_id FROM project_member WHERE project_id = ?`)
        .all(projectId) as Array<{
        user_id: string;
      }>;
      return rows.map((r) => r.user_id);
    },

    async isExpertAssignedOnProject(projectId, userId) {
      const row = db
        .prepare(
          `SELECT 1 AS ok
           FROM review_execution_expert ee
           JOIN review_execution e ON e.id = ee.execution_id
           JOIN activity a ON a.id = e.activity_id
           WHERE a.project_id = ? AND ee.user_id = ? AND ee.status = 'ASSIGNED' AND e.is_revoked = 0
           LIMIT 1`,
        )
        .get(projectId, userId);
      return Boolean(row);
    },

    async listActiveBizAdminIds() {
      const rows = db
        .prepare(`SELECT id FROM sys_user WHERE platform_role = 'BIZ_ADMIN' AND status = 'ACTIVE'`)
        .all() as Array<{ id: string }>;
      return rows.map((r) => r.id);
    },

    async createProject(input) {
      db.prepare(
        `INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, current_stage_code, visibility_scope, batch_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        input.id,
        input.projectCode,
        input.name,
        input.description ?? null,
        input.deptCode,
        input.industryCode,
        input.ownerId,
        input.currentStageCode ?? null,
        input.visibilityScope,
        input.batchId ?? null,
      );

      const insMem = db.prepare(
        `INSERT OR IGNORE INTO project_member (id, project_id, user_id, project_role) VALUES (?, ?, ?, ?)`,
      );
      insMem.run(crypto.randomUUID(), input.id, input.ownerId, 'OWNER');
      for (const uid of input.memberIds) {
        if (uid && uid !== input.ownerId) {
          insMem.run(crypto.randomUUID(), input.id, uid, 'MEMBER');
        }
      }
    },

    async updateProject(projectId, patch) {
      const update = new UpdateBuilder('sqlite', 'project')
        .set('name', patch.name)
        .set('description', patch.description)
        .set('current_stage_code', patch.currentStageCode)
        .set('visibility_scope', patch.visibilityScope)
        .set('batch_id', patch.batchId);
      if (!update.hasChanges) return;
      const statement = update.buildById(projectId);
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },

    async replaceProjectMembers(projectId, members, primaryOwnerId) {
      db.prepare(`DELETE FROM project_member WHERE project_id = ?`).run(projectId);
      const ins = db.prepare(
        `INSERT INTO project_member (id, project_id, user_id, project_role) VALUES (?, ?, ?, ?)`,
      );
      for (const m of members) {
        ins.run(crypto.randomUUID(), projectId, m.userId, m.role);
      }
      db.prepare(`UPDATE project SET owner_id = ?, updated_at = datetime('now') WHERE id = ?`).run(
        primaryOwnerId,
        projectId,
      );
    },
  };

  const reviews: ReviewRepository = {
    async listReviews(filter) {
      const conditions: string[] = [];
      const args: any[] = [];
      if (filter.stageCode) {
        conditions.push('r.stage_code = ?');
        args.push(filter.stageCode);
      }
      if (filter.kindCode) {
        conditions.push('r.kind_code = ?');
        args.push(filter.kindCode);
      }
      if (filter.status) {
        conditions.push('r.status = ?');
        args.push(filter.status);
      }
      if (filter.batchId) {
        conditions.push(
          `EXISTS (SELECT 1 FROM activity a2 JOIN project p2 ON p2.id = a2.project_id
                   WHERE a2.review_id = r.id AND p2.batch_id = ?)`,
        );
        args.push(filter.batchId);
      }
      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db
        .prepare(
          `SELECT r.*, k.name AS kind_name, s.name AS stage_name,
                  COUNT(a.id) AS item_count,
                  SUM(CASE WHEN a.status = 'PASSED' THEN 1 ELSE 0 END) AS passed_count,
                  SUM(CASE WHEN a.status = 'FAILED_FINAL' THEN 1 ELSE 0 END) AS failed_count,
                  SUM(CASE WHEN a.status IN ('IN_PROGRESS', 'FAILED_RETRYABLE') THEN 1 ELSE 0 END) AS in_progress_count
           FROM review r
           LEFT JOIN review_kind k ON k.kind_code = r.kind_code
           LEFT JOIN stage_definition s ON s.stage_code = r.stage_code
           LEFT JOIN activity a ON a.review_id = r.id
           ${where}
           GROUP BY r.id
           ORDER BY r.created_at DESC, r.review_code DESC`,
        )
        .all(...args) as Array<Record<string, any>>;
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
      // 计数表一行一年：第一次分配时从该年已有编码的最大序号接着编；之后行内加一。
      // SQLite 写事务本身串行（BEGIN IMMEDIATE），不会两次拿到同一个序号。
      const prefix = `RV-${year}-`;
      const row = db
        .prepare(
          `INSERT INTO review_code_seq (year, last_seq)
           VALUES (?, (SELECT COALESCE(MAX(CAST(substr(review_code, ?) AS INTEGER)), 0) + 1
                         FROM review
                        WHERE review_code LIKE ? AND substr(review_code, ?) GLOB '[0-9]*'))
           ON CONFLICT (year) DO UPDATE SET last_seq = last_seq + 1
           RETURNING last_seq`,
        )
        .get(year, prefix.length + 1, `${prefix}%`, prefix.length + 1) as { last_seq: number };
      return Number(row.last_seq);
    },

    async findReviewById(reviewId) {
      const row = db.prepare(`SELECT * FROM review WHERE id = ?`).get(reviewId) as
        | Record<string, any>
        | undefined;
      return row ? mapReviewRow(row) : undefined;
    },

    async findReviewByIdForUpdate(reviewId) {
      return reviews.findReviewById(reviewId);
    },

    async createReview(input) {
      db.prepare(
        `INSERT INTO review (id, review_code, title, kind_code, stage_code, rubric_id, derived_from_review_id, materials_json, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PLANNING', ?)`,
      ).run(
        input.id,
        input.reviewCode,
        input.title,
        input.kindCode,
        input.stageCode,
        input.rubricId ?? null,
        input.derivedFromReviewId ?? null,
        JSON.stringify(input.materials ?? []),
        input.createdBy,
      );
    },

    async updateReview(reviewId, patch) {
      const update = new UpdateBuilder('sqlite', 'review')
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
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },

    async deleteReview(reviewId) {
      db.prepare(`DELETE FROM review WHERE id = ?`).run(reviewId);
    },
  };

  function loadTaskProjectIds(taskIds: string[]): Map<string, string[]> {
    const map = new Map<string, string[]>(taskIds.map((id) => [id, []]));
    if (taskIds.length === 0) return map;
    const rows = db
      .prepare(
        `SELECT task_id, project_id FROM task_project
         WHERE task_id IN (${taskIds.map(() => '?').join(', ')})
         ORDER BY sort_order, project_id`,
      )
      .all(...taskIds) as Array<{ task_id: string; project_id: string }>;
    for (const r of rows) map.get(r.task_id)?.push(r.project_id);
    return map;
  }

  const tasks: TaskRepository = {
    async listTasks(filter) {
      const where: string[] = [];
      const args: any[] = [];
      if (filter.taskType) {
        where.push('t.task_type = ?');
        args.push(filter.taskType);
      }
      if (filter.sourceType) {
        where.push('t.source_type = ?');
        args.push(filter.sourceType);
      }
      if (filter.sourceId) {
        where.push('t.source_id = ?');
        args.push(filter.sourceId);
      }
      if (filter.assigneeId) {
        where.push('t.assignee_id = ?');
        args.push(filter.assigneeId);
      }
      if (filter.projectId) {
        where.push(
          'EXISTS (SELECT 1 FROM task_project tp WHERE tp.task_id = t.id AND tp.project_id = ?)',
        );
        args.push(filter.projectId);
      }
      if (filter.statuses && filter.statuses.length > 0) {
        where.push(`t.status IN (${filter.statuses.map(() => '?').join(', ')})`);
        args.push(...filter.statuses);
      }
      const rows = db
        .prepare(
          `SELECT t.* FROM task t
           ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
           ORDER BY t.created_at DESC, t.id`,
        )
        .all(...args) as Array<Record<string, any>>;
      const projectIds = loadTaskProjectIds(rows.map((r) => r.id));
      return rows.map((r) => mapTaskRow(r, projectIds.get(r.id) ?? []));
    },

    async findTaskById(taskId) {
      const row = db.prepare(`SELECT * FROM task WHERE id = ?`).get(taskId) as
        | Record<string, any>
        | undefined;
      if (!row) return undefined;
      return mapTaskRow(row, loadTaskProjectIds([row.id]).get(row.id) ?? []);
    },

    async createTask(input) {
      db.prepare(
        `INSERT INTO task (id, task_type, title, assignee_id, assignee_role, source_type, source_id, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)`,
      ).run(
        input.id,
        input.taskType,
        input.title,
        input.assigneeId,
        input.assigneeRole,
        input.sourceType,
        input.sourceId,
        input.createdBy,
      );
      await tasks.setTaskProjects(input.id, input.projectIds);
    },

    async updateTask(taskId, patch) {
      const update = new UpdateBuilder('sqlite', 'task')
        .set('title', patch.title)
        .set('status', patch.status);
      if (!update.hasChanges) return;
      const statement = update.buildById(taskId);
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },

    async setTaskProjects(taskId, projectIds) {
      db.prepare(`DELETE FROM task_project WHERE task_id = ?`).run(taskId);
      const ins = db.prepare(
        `INSERT INTO task_project (task_id, project_id, sort_order) VALUES (?, ?, ?)`,
      );
      projectIds.forEach((projectId, i) => ins.run(taskId, projectId, i + 1));
      db.prepare(`UPDATE task SET updated_at = datetime('now') WHERE id = ?`).run(taskId);
    },

    async deleteTasksBySource(sourceType, sourceId) {
      db.prepare(
        `DELETE FROM task_project
          WHERE task_id IN (SELECT id FROM task WHERE source_type = ? AND source_id = ?)`,
      ).run(sourceType, sourceId);
      const res = db
        .prepare(`DELETE FROM task WHERE source_type = ? AND source_id = ?`)
        .run(sourceType, sourceId);
      return Number(res.changes ?? 0);
    },
  };

  const activities: ActivityRepository = {
    async listActivitiesByProject(projectId) {
      const rows = db
        .prepare(
          `SELECT * FROM activity
           WHERE project_id = ?
           ORDER BY stage_order ASC, sort_order ASC, created_at ASC`,
        )
        .all(projectId) as Array<Record<string, any>>;
      return rows.map(mapActivityRow);
    },

    async findActivityById(activityId) {
      const row = db.prepare(`SELECT * FROM activity WHERE id = ?`).get(activityId) as
        | Record<string, any>
        | undefined;
      return row ? mapActivityRow(row) : undefined;
    },

    async findActivityByIdForUpdate(activityId) {
      return activities.findActivityById(activityId);
    },

    async createActivity(input) {
      db.prepare(
        `INSERT INTO activity
          (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, created_by, review_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
      ).run(
        input.id,
        input.projectId,
        input.activityType,
        input.stageCode,
        input.stageName,
        input.stageOrder,
        input.title,
        input.description ?? null,
        input.sortOrder,
        input.dependsOnActivityId ?? null,
        JSON.stringify(input.materials ?? []),
        input.createdBy,
        input.reviewId ?? null,
      );
    },

    async listActivitiesByReview(reviewId) {
      const rows = db
        .prepare(
          `SELECT a.* FROM activity a
           JOIN project p ON p.id = a.project_id
           WHERE a.review_id = ?
           ORDER BY p.project_code ASC`,
        )
        .all(reviewId) as Array<Record<string, any>>;
      return rows.map(mapActivityRow);
    },

    async deleteUnstartedActivity(activityId) {
      db.prepare(
        `DELETE FROM review_execution_expert
         WHERE execution_id IN (SELECT id FROM review_execution WHERE activity_id = ?)`,
      ).run(activityId);
      db.prepare(`DELETE FROM review_execution WHERE activity_id = ?`).run(activityId);
      db.prepare(`DELETE FROM review_activity_spec WHERE activity_id = ?`).run(activityId);
      db.prepare(`DELETE FROM activity WHERE id = ?`).run(activityId);
    },

    async updateActivity(activityId, patch) {
      const update = new UpdateBuilder('sqlite', 'activity')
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
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },

    async updateActivityProjection(activityId, status, currentExecutionId) {
      db.prepare(
        `UPDATE activity SET status = ?, current_execution_id = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(status, currentExecutionId, activityId);
    },
  };

  const rubrics: RubricRepository = {
    async listRubricVersions(filter) {
      const conditions: string[] = [];
      const args: any[] = [];
      if (filter.code) {
        conditions.push(`r.code = ?`);
        args.push(filter.code);
      }
      if (filter.keyword) {
        conditions.push(`(r.name LIKE ? OR r.code LIKE ?)`);
        args.push(`%${filter.keyword}%`, `%${filter.keyword}%`);
      }
      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db
        .prepare(
          `SELECT r.id, r.code, r.name, r.version, r.completed_at, r.source_type, r.updated_at,
                  (SELECT v.id FROM review v WHERE v.rubric_id = r.id AND v.rubric_owned = 1 LIMIT 1) AS owner_review_id,
                  (SELECT COUNT(*) FROM review v WHERE v.rubric_id = r.id) AS used_by_review_count
             FROM rubric r ${whereSql}
            ORDER BY r.code, r.version DESC`,
        )
        .all(...args) as Array<Record<string, any>>;
      return rows.map(mapRubricVersionRow);
    },

    async findRubricById(rubricId) {
      const row = db.prepare(`SELECT * FROM rubric WHERE id = ?`).get(rubricId) as
        | Record<string, any>
        | undefined;
      return row ? mapRubricRow(row) : undefined;
    },

    async findLatestCompletedRubric(code) {
      const row = db
        .prepare(
          `SELECT * FROM rubric WHERE code = ? AND completed_at IS NOT NULL ORDER BY version DESC LIMIT 1`,
        )
        .get(code) as Record<string, any> | undefined;
      return row ? mapRubricRow(row) : undefined;
    },

    async createRubricVersion(input) {
      db.prepare(
        `INSERT INTO rubric
          (id, code, name, version, completed_at, source_type, source_meta_json, schema_json, sop_markdown, created_by)
         VALUES (?, ?, ?, (SELECT COALESCE(MAX(version), 0) + 1 FROM rubric WHERE code = ?), NULL, ?, ?, ?, ?, ?)`,
      ).run(
        input.id,
        input.code,
        input.name,
        input.code,
        input.sourceType,
        JSON.stringify(input.sourceMetaJson ?? {}),
        JSON.stringify(input.schemaJson),
        input.sopMarkdown ?? '',
        input.createdBy,
      );
      const row = db.prepare(`SELECT version FROM rubric WHERE id = ?`).get(input.id) as {
        version: number;
      };
      return Number(row.version);
    },

    async updateRubricContent(rubricId, patch) {
      const res = db
        .prepare(
          `UPDATE rubric
           SET name = ?, schema_json = ?, sop_markdown = ?,
               source_meta_json = COALESCE(?, source_meta_json),
               updated_at = datetime('now')
           WHERE id = ? AND completed_at IS NULL`,
        )
        .run(
          patch.name,
          JSON.stringify(patch.schemaJson),
          patch.sopMarkdown,
          patch.sourceMetaJson ? JSON.stringify(patch.sourceMetaJson) : null,
          rubricId,
        );
      if (Number(res.changes ?? 0) === 0) {
        throw new DomainError('VERSION_CONFLICT', '评分模型已完成，不能再原地修改', 409);
      }
    },

    async markRubricCompleted(rubricId) {
      const res = db
        .prepare(
          `UPDATE rubric SET completed_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ? AND completed_at IS NULL`,
        )
        .run(rubricId);
      return Number(res.changes ?? 0) > 0;
    },

    async countRubricUsage(rubricId) {
      const row = db
        .prepare(
          `SELECT (SELECT COUNT(*) FROM review WHERE rubric_id = ?)
                + (SELECT COUNT(*) FROM review_activity_spec WHERE rubric_id = ?)
                + (SELECT COUNT(*) FROM review_execution WHERE rubric_id = ?) AS c`,
        )
        .get(rubricId, rubricId, rubricId) as { c: number };
      return Number(row.c);
    },

    async deleteRubric(rubricId) {
      db.prepare(`DELETE FROM rubric WHERE id = ?`).run(rubricId);
    },
  };

  const executions: ReviewExecutionRepository = {
    async findReviewSpec(activityId) {
      const row = db
        .prepare(`SELECT * FROM review_activity_spec WHERE activity_id = ?`)
        .get(activityId) as Record<string, any> | undefined;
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
          attemptScoreCaps: parseJsonColumn<number[]>(
            'retry_score_caps_json',
            row.retry_score_caps_json,
            [],
          ),
        },
        updatedAt: sqliteTimeToIso(row.updated_at),
      } satisfies ReviewActivitySpec;
    },

    async upsertReviewSpec(spec) {
      db.prepare(
        `INSERT INTO review_activity_spec (activity_id, rubric_id, allow_retry, max_attempts, retry_score_caps_json, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT (activity_id) DO UPDATE SET
           rubric_id = excluded.rubric_id,
           allow_retry = excluded.allow_retry,
           max_attempts = excluded.max_attempts,
           retry_score_caps_json = excluded.retry_score_caps_json,
           updated_at = datetime('now')`,
      ).run(
        spec.activityId,
        spec.rubricId ?? null,
        spec.retryPolicy.allowRetry ? 1 : 0,
        spec.retryPolicy.maxAttempts ?? null,
        JSON.stringify(spec.retryPolicy.attemptScoreCaps ?? []),
      );
    },

    async listExecutionsByActivity(activityId) {
      const rows = db
        .prepare(
          `SELECT * FROM review_execution
           WHERE activity_id = ?
           ORDER BY sequence_no ASC, depth ASC, created_at ASC`,
        )
        .all(activityId) as Array<Record<string, any>>;
      return rows.map(mapExecutionRow);
    },

    async listExecutionSummariesByActivityIds(activityIds) {
      return selectByIds(
        db,
        activityIds,
        (ph) =>
          `SELECT ${EXECUTION_SUMMARY_COLUMNS.join(', ')} FROM review_execution
           WHERE activity_id IN (${ph})
           ORDER BY activity_id ASC, sequence_no ASC, depth ASC, created_at ASC`,
      ).map(mapExecutionSummaryRow);
    },

    async findExecutionById(executionId) {
      const row = db.prepare(`SELECT * FROM review_execution WHERE id = ?`).get(executionId) as
        | Record<string, any>
        | undefined;
      return row ? mapExecutionRow(row) : undefined;
    },

    async findExecutionByIdForUpdate(executionId) {
      return executions.findExecutionById(executionId);
    },

    async createExecutionWithExperts(input) {
      const e = input.execution;
      db.prepare(
        `INSERT INTO review_execution
          (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked,
           rubric_id, rubric_snapshot_json, sop_snapshot, materials_snapshot_json, score_cap, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        e.id,
        e.activityId,
        e.parentExecutionId,
        e.depth,
        e.sequenceNo,
        e.lifecycleStatus,
        e.outcome ?? null,
        e.isRevoked ? 1 : 0,
        e.rubricId ?? null,
        JSON.stringify(e.rubricSnapshot),
        e.sopSnapshot ?? '',
        JSON.stringify(e.materialsSnapshot ?? []),
        e.scoreCap ?? null,
        e.createdBy,
      );

      const insExp = db.prepare(
        `INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
         VALUES (?, ?, ?, ?, 'ASSIGNED', ?)`,
      );
      for (const exp of input.experts) {
        insExp.run(exp.id, e.id, exp.userId, exp.assignMode, exp.assignedBy);
      }
    },

    async updatePreparingExecution(executionId, patch) {
      const update = new UpdateBuilder('sqlite', 'review_execution')
        .set('rubric_id', patch.rubricId)
        .setJson('rubric_snapshot_json', patch.rubricSnapshot)
        .set('sop_snapshot', patch.sopSnapshot)
        .setJson('materials_snapshot_json', patch.materialsSnapshot)
        .set('score_cap', patch.scoreCap);
      if (update.hasChanges) {
        const statement = update.buildById(executionId, {
          extraWhereSql: "lifecycle_status = 'PREPARING'",
        });
        db.prepare(statement.sql).run(...(statement.args as any[]));
      }

      if (patch.experts !== undefined) {
        db.prepare(`DELETE FROM review_execution_expert WHERE execution_id = ?`).run(executionId);
        const insExp = db.prepare(
          `INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
           VALUES (?, ?, ?, ?, 'ASSIGNED', ?)`,
        );
        for (const exp of patch.experts) {
          insExp.run(exp.id, executionId, exp.userId, exp.assignMode, exp.assignedBy);
        }
      }
    },

    async startExecution(executionId, snapshot) {
      db.prepare(
        `UPDATE review_execution
         SET lifecycle_status = 'SCORING',
             rubric_snapshot_json = ?,
             sop_snapshot = ?,
             materials_snapshot_json = ?,
             updated_at = datetime('now')
         WHERE id = ? AND lifecycle_status = 'PREPARING'`,
      ).run(
        JSON.stringify(snapshot.rubricSnapshot),
        snapshot.sopSnapshot,
        JSON.stringify(snapshot.materialsSnapshot),
        executionId,
      );
    },

    async listExecutionAssignments(executionId) {
      const rows = db
        .prepare(
          `SELECT * FROM review_execution_expert WHERE execution_id = ? ORDER BY assigned_at ASC`,
        )
        .all(executionId) as Array<Record<string, any>>;
      return rows.map(mapAssignmentRow);
    },

    async listExecutionAssignmentsWithUsers(executionId) {
      const rows = db
        .prepare(
          `SELECT ee.*, u.username, u.display_name, u.dept_code, u.industry_code
           FROM review_execution_expert ee
           JOIN sys_user u ON u.id = ee.user_id
           WHERE ee.execution_id = ?
           ORDER BY ee.assigned_at ASC`,
        )
        .all(executionId) as Array<Record<string, any>>;
      return rows.map((r): ExecutionAssignmentWithUser => ({
        ...mapAssignmentRow(r),
        username: r.username,
        displayName: r.display_name,
        deptCode: r.dept_code,
        industryCode: r.industry_code,
      }));
    },

    async findActiveExecutionAssignment(executionId, userId) {
      const row = db
        .prepare(
          `SELECT * FROM review_execution_expert
           WHERE execution_id = ? AND user_id = ? AND status = 'ASSIGNED'`,
        )
        .get(executionId, userId) as Record<string, any> | undefined;
      return row ? mapAssignmentRow(row) : undefined;
    },

    async listActiveAssignmentsByExecutionIds(executionIds) {
      return selectByIds(
        db,
        executionIds,
        (ph) =>
          `SELECT * FROM review_execution_expert
           WHERE execution_id IN (${ph}) AND status = 'ASSIGNED'`,
      ).map(mapAssignmentRow);
    },

    async replaceExecutionExpert(params) {
      db.prepare(
        `UPDATE review_execution_expert
         SET status = 'REPLACED', replaced_by_user_id = ?, replace_reason = ?
         WHERE id = ?`,
      ).run(params.newUserId, params.reason, params.oldAssignmentId);

      db.prepare(
        `INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
         VALUES (?, ?, ?, 'REPLACEMENT', 'ASSIGNED', ?)
         ON CONFLICT (execution_id, user_id) DO UPDATE SET
           assign_mode = 'REPLACEMENT',
           status = 'ASSIGNED',
           replaced_by_user_id = NULL,
           replace_reason = NULL,
           assigned_by = excluded.assigned_by,
           assigned_at = datetime('now')`,
      ).run(params.newAssignmentId, params.executionId, params.newUserId, params.actorId);
    },

    async listExecutionSubmissions(executionId) {
      const rows = db
        .prepare(
          `SELECT * FROM review_submission WHERE execution_id = ? ORDER BY submitted_at ASC, id ASC`,
        )
        .all(executionId) as Array<Record<string, any>>;
      return rows.map(mapSubmissionRow);
    },

    async listExecutionSubmissionsWithUsers(executionId) {
      const rows = db
        .prepare(
          `SELECT s.*, u.username, u.display_name, u.dept_code, u.industry_code
           FROM review_submission s
           JOIN sys_user u ON u.id = s.expert_id
           WHERE s.execution_id = ?
           ORDER BY s.submitted_at ASC, s.id ASC`,
        )
        .all(executionId) as Array<Record<string, any>>;
      return rows.map((r): ExecutionSubmissionWithUser => ({
        ...mapSubmissionRow(r),
        username: r.username,
        displayName: r.display_name,
        deptCode: r.dept_code,
        industryCode: r.industry_code,
      }));
    },

    async findExecutionSubmission(executionId, expertId) {
      const row = db
        .prepare(`SELECT * FROM review_submission WHERE execution_id = ? AND expert_id = ?`)
        .get(executionId, expertId) as Record<string, any> | undefined;
      return row ? mapSubmissionRow(row) : undefined;
    },

    async listSubmissionsByExecutionIds(executionIds) {
      return selectByIds(
        db,
        executionIds,
        (ph) => `SELECT * FROM review_submission WHERE execution_id IN (${ph})`,
      ).map(mapSubmissionRow);
    },

    async upsertExecutionSubmission(input) {
      db.prepare(
        `INSERT INTO review_submission (id, execution_id, expert_id, score_json, overall_comment, submitted_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT (execution_id, expert_id) DO UPDATE SET
           score_json = excluded.score_json,
           overall_comment = excluded.overall_comment,
           submitted_at = datetime('now')`,
      ).run(
        input.id,
        input.executionId,
        input.expertId,
        JSON.stringify(input.score),
        input.overallComment ?? '',
      );
    },

    async listExecutionObjectiveValues(executionId) {
      const rows = db
        .prepare(
          `SELECT o.*, u.display_name AS entered_by_name
           FROM review_execution_objective o
           LEFT JOIN sys_user u ON u.id = o.entered_by
           WHERE o.execution_id = ?
           ORDER BY o.item_id ASC`,
        )
        .all(executionId) as Array<Record<string, any>>;
      return rows.map(mapObjectiveRow);
    },

    async upsertExecutionObjectiveValues(executionId, rows) {
      const stmt = db.prepare(
        `INSERT INTO review_execution_objective
           (execution_id, item_id, not_applicable, target_count, actual_count, result_score, result_passed, comment, entered_by, entered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))
         ON CONFLICT (execution_id, item_id) DO UPDATE SET
           not_applicable = excluded.not_applicable,
           target_count = excluded.target_count,
           actual_count = excluded.actual_count,
           result_score = excluded.result_score,
           result_passed = excluded.result_passed,
           comment = excluded.comment,
           entered_by = excluded.entered_by,
           entered_at = excluded.entered_at`,
      );
      for (const r of rows) {
        stmt.run(
          executionId,
          r.itemId,
          r.notApplicable ? 1 : 0,
          r.target,
          r.actual,
          r.resultScore,
          r.resultPassed === null ? null : r.resultPassed ? 1 : 0,
          r.comment,
          r.enteredBy,
          r.enteredAt ?? null,
        );
      }
    },

    async deleteExecutionObjectiveValues(executionId, itemIds) {
      if (itemIds.length === 0) return;
      const placeholders = itemIds.map(() => '?').join(', ');
      db.prepare(
        `DELETE FROM review_execution_objective WHERE execution_id = ? AND item_id IN (${placeholders})`,
      ).run(executionId, ...itemIds);
    },

    async completeExecution(executionId, params) {
      const overall = params.overallScore;
      db.prepare(
        `UPDATE review_execution
         SET lifecycle_status = 'COMPLETED',
             outcome = ?,
             submitted_expert_count = ?,
             total_score = ?,
             final_score = ?,
             is_capped = ?,
             overall_score_json = ?,
             summary_comment = ?,
             completed_by = ?,
             completed_at = datetime('now'),
             updated_at = datetime('now')
         WHERE id = ?`,
      ).run(
        overall.outcome,
        params.submittedExpertCount,
        overall.totalScore ?? null,
        overall.finalScore ?? null,
        overall.capped ? 1 : 0,
        JSON.stringify(overall),
        params.summaryComment ?? null,
        params.completedBy,
        executionId,
      );
    },

    async revokeOrAbortExecution(executionId, params) {
      const abortedJson = params.overallScore ? JSON.stringify(params.overallScore) : null;
      db.prepare(
        `UPDATE review_execution
         SET lifecycle_status = ?,
             outcome = ?,
             is_revoked = 1,
             revoke_reason = ?,
             revoked_by = ?,
             revoked_at = datetime('now'),
             submitted_expert_count = COALESCE(?, submitted_expert_count),
             overall_score_json = COALESCE(?, overall_score_json),
             updated_at = datetime('now')
         WHERE id = ?`,
      ).run(
        params.lifecycleStatus,
        params.outcome,
        params.reason,
        params.revokedBy,
        params.submittedExpertCount ?? null,
        abortedJson,
        executionId,
      );
    },

    async listMyScoringExecutions(userId) {
      const rows = db
        .prepare(
          `SELECT e.id AS execution_id, e.activity_id, a.title AS activity_title,
                  p.id AS project_id, p.name AS project_name, p.project_code,
                  a.stage_name, e.depth, e.score_cap,
                  s.submitted_at
           FROM review_execution_expert ee
           JOIN review_execution e ON e.id = ee.execution_id
           JOIN activity a ON a.id = e.activity_id
           JOIN project p ON p.id = a.project_id
           LEFT JOIN review_submission s ON s.execution_id = e.id AND s.expert_id = ?
           WHERE ee.user_id = ? AND ee.status = 'ASSIGNED' AND e.lifecycle_status = 'SCORING' AND e.is_revoked = 0
           ORDER BY e.created_at DESC`,
        )
        .all(userId, userId) as Array<Record<string, any>>;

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
        submittedAt: sqliteTimeToIso(r.submitted_at),
      }));
    },

    async listInFlightExecutionsForAdmin() {
      const rows = db
        .prepare(
          `SELECT e.id AS execution_id, e.activity_id, a.title AS activity_title,
                  p.id AS project_id, p.name AS project_name, a.stage_name,
                  e.depth, e.lifecycle_status,
                  (SELECT COUNT(*) FROM review_execution_expert ee WHERE ee.execution_id = e.id AND ee.status = 'ASSIGNED') AS expert_total,
                  (SELECT COUNT(*) FROM review_submission s
                     JOIN review_execution_expert x
                       ON x.execution_id = s.execution_id AND x.user_id = s.expert_id AND x.status = 'ASSIGNED'
                    WHERE s.execution_id = e.id) AS expert_submitted
           FROM review_execution e
           JOIN activity a ON a.id = e.activity_id
           JOIN project p ON p.id = a.project_id
           WHERE e.lifecycle_status IN ('PREPARING', 'SCORING') AND e.is_revoked = 0
           ORDER BY e.created_at DESC`,
        )
        .all() as Array<Record<string, any>>;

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
      db.prepare(
        `INSERT INTO sys_notification (id, recipient_id, category, title, content, target_url, ref_entity_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        input.id,
        input.recipientId,
        input.category,
        input.title,
        input.content,
        input.targetUrl,
        input.refEntityId ?? null,
      );
    },

    async listNotifications(recipientId, isReadFilter, page, pageSize) {
      const conditions = ['recipient_id = ?'];
      const args: any[] = [recipientId];
      if (isReadFilter === true) conditions.push('is_read = 1');
      if (isReadFilter === false) conditions.push('is_read = 0');
      const whereSql = conditions.join(' AND ');

      const total = (
        db.prepare(`SELECT COUNT(*) AS c FROM sys_notification WHERE ${whereSql}`).get(...args) as {
          c: number;
        }
      ).c;
      const rows = db
        .prepare(
          `SELECT * FROM sys_notification WHERE ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        )
        .all(...args, pageSize, (page - 1) * pageSize) as Array<Record<string, any>>;

      return {
        items: rows.map((n): NotificationRecord => ({
          id: n.id,
          category: n.category,
          title: n.title,
          content: n.content ?? null,
          targetUrl: n.target_url ?? null,
          refEntityId: n.ref_entity_id ?? null,
          isRead: Boolean(n.is_read),
          createdAt: sqliteTimeToIso(n.created_at),
        })),
        total,
      };
    },

    async countUnreadNotifications(recipientId) {
      const row = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM sys_notification WHERE recipient_id = ? AND is_read = 0`,
        )
        .get(recipientId) as { cnt: number };
      return Number(row.cnt ?? 0);
    },

    async findNotificationRecipient(notificationId) {
      const row = db
        .prepare(`SELECT recipient_id FROM sys_notification WHERE id = ?`)
        .get(notificationId) as { recipient_id: string } | undefined;
      return row?.recipient_id;
    },

    async markNotificationRead(notificationId, recipientId) {
      db.prepare(`UPDATE sys_notification SET is_read = 1 WHERE id = ? AND recipient_id = ?`).run(
        notificationId,
        recipientId,
      );
    },

    async markAllNotificationsRead(recipientId) {
      db.prepare(
        `UPDATE sys_notification SET is_read = 1 WHERE recipient_id = ? AND is_read = 0`,
      ).run(recipientId);
    },
  };

  const audit: AuditRepository = {
    async recordAuditLog(entry) {
      recordAuditLog(db, entry);
    },
  };

  const traces: AgentTraceRepository = {
    async createRunTrace(input) {
      db.prepare(
        `INSERT INTO agent_run_trace
          (id, trace_id, agent_type, business_ref_id, triggered_by, model_config_id, model_name, skill_package_id, ontology_version, status, input_snapshot)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'RUNNING', ?)`,
      ).run(
        input.id,
        input.traceId,
        input.agentType,
        input.businessRefId ?? null,
        input.triggeredBy ?? null,
        input.modelConfigId,
        input.modelName,
        input.skillPackageId ?? null,
        input.ontologyVersion ?? null,
        JSON.stringify(input.inputSnapshot),
      );
    },

    async completeRunTrace(traceRecordId, patch) {
      db.prepare(
        `UPDATE agent_run_trace
         SET status = ?, steps_json = ?, output_json = ?, retry_count = ?, prompt_tokens = ?, completion_tokens = ?, latency_ms = ?,
             model_config_id = COALESCE(?, model_config_id), model_name = COALESCE(?, model_name)
         WHERE id = ?`,
      ).run(
        patch.status,
        JSON.stringify(patch.steps),
        JSON.stringify(patch.outputPayload),
        patch.retryCount,
        patch.promptTokens,
        patch.completionTokens,
        patch.latencyMs,
        patch.modelConfigId ?? null,
        patch.modelName ?? null,
        traceRecordId,
      );
    },

    async listRunTraceRefsBefore(createdBefore) {
      // created_at 是 datetime('now') 写的 UTC 文本；datetime() 两边统一格式后再比，也兼容 ISO 写法
      const rows = db
        .prepare(
          `SELECT id, agent_type, business_ref_id FROM agent_run_trace
           WHERE datetime(created_at) < datetime(?)`,
        )
        .all(createdBefore) as Array<Record<string, any>>;
      return rows.map((r) => ({
        id: String(r.id),
        agentType: String(r.agent_type),
        businessRefId: r.business_ref_id ? String(r.business_ref_id) : null,
      }));
    },

    async deleteRunTraces(ids) {
      const unique = [...new Set(ids)];
      let deleted = 0;
      for (let i = 0; i < unique.length; i += IN_CHUNK_SIZE) {
        const chunk = unique.slice(i, i + IN_CHUNK_SIZE);
        const result = db
          .prepare(`DELETE FROM agent_run_trace WHERE id IN (${chunk.map(() => '?').join(', ')})`)
          .run(...chunk);
        deleted += Number(result.changes);
      }
      return deleted;
    },
  };

  const maintenance: DatabaseMaintenancePort = {
    driver: 'sqlite',
    storageEngineLabel: 'SQLite (WAL) · v5.3 Single-Node',
    backupFileExtension: '.sqlite',
    async backupDatabaseSnapshot(backupFilePath) {
      // 备份路径走参数绑定，不再手工转义单引号拼进 SQL
      db.prepare('VACUUM INTO ?').run(backupFilePath);
    },
    async isBackupClientAligned() {
      return true;
    },
    async close() {
      db.close();
    },
  };

  const dashboard: DashboardRepository = {
    async listDashboardItems(filter) {
      const conditions: string[] = ['a.review_id IS NOT NULL'];
      const args: any[] = [];
      if (filter.batchId) {
        conditions.push('p.batch_id = ?');
        args.push(filter.batchId);
      }
      if (filter.stageCode) {
        conditions.push('a.stage_code = ?');
        args.push(filter.stageCode);
      }
      if (filter.reviewId) {
        conditions.push('a.review_id = ?');
        args.push(filter.reviewId);
      }
      const where = `WHERE ${conditions.join(' AND ')}`;
      const rows = db
        .prepare(
          `SELECT a.id AS activity_id, a.review_id, a.stage_code, a.status, a.current_execution_id,
                  p.id AS project_id, p.project_code, p.name AS project_name, p.batch_id,
                  (SELECT COUNT(*) FROM review_execution e
                    WHERE e.activity_id = a.id AND e.is_revoked = 0
                      AND e.lifecycle_status <> 'PREPARING') AS round_count,
                  (SELECT COUNT(*) FROM review_execution_expert x
                     JOIN review_execution e ON e.id = x.execution_id
                    WHERE e.id = a.current_execution_id AND e.lifecycle_status = 'SCORING'
                      AND x.status = 'ASSIGNED') AS scoring_assigned,
                  (SELECT COUNT(*) FROM review_submission s
                     JOIN review_execution e ON e.id = s.execution_id
                     JOIN review_execution_expert x
                       ON x.execution_id = e.id AND x.user_id = s.expert_id AND x.status = 'ASSIGNED'
                    WHERE e.id = a.current_execution_id AND e.lifecycle_status = 'SCORING') AS scoring_submitted
           FROM activity a
           JOIN project p ON p.id = a.project_id
           ${where}
           ORDER BY a.stage_order, p.project_code, a.sort_order`,
        )
        .all(...args) as Array<Record<string, any>>;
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
    scope: parseJsonColumn('scope_json', r.scope_json, {
      type: 'OVERVIEW',
    } as DashboardAnalysisScope),
    dataFingerprint: String(r.data_fingerprint),
    inputSnapshot: parseJsonColumn(
      'input_snapshot_json',
      r.input_snapshot_json,
      {} as Record<string, unknown>,
    ),
    output: parseJsonColumn('output_json', r.output_json, {
      summary: '',
      findings: [],
      watchItems: [],
    } as DashboardAnalysisOutput),
    modelName: String(r.model_name),
    traceRecordId: r.trace_record_id ? String(r.trace_record_id) : null,
    createdBy: String(r.created_by),
    createdAt: sqliteTimeToIso(r.created_at),
  });

  const dashboardAnalyses: DashboardAnalysisRepository = {
    async createAnalysis(record) {
      db.prepare(
        `INSERT INTO dashboard_analysis
          (id, scope_type, scope_key, scope_json, data_fingerprint, input_snapshot_json, output_json, model_name, trace_record_id, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        record.id,
        record.scopeType,
        record.scopeKey,
        JSON.stringify(record.scope),
        record.dataFingerprint,
        JSON.stringify(record.inputSnapshot),
        JSON.stringify(record.output),
        record.modelName,
        record.traceRecordId,
        record.createdBy,
      );
    },
    async listAnalysisHeads(scopeKey, limit) {
      const rows = db
        .prepare(
          `SELECT ${DASHBOARD_ANALYSIS_HEAD_COLUMNS.join(', ')} FROM dashboard_analysis WHERE scope_key = ?
           ORDER BY created_at DESC, rowid DESC LIMIT ?`,
        )
        .all(scopeKey, limit) as Array<Record<string, any>>;
      return rows.map((r): DashboardAnalysisHead => ({
        id: String(r.id),
        modelName: String(r.model_name),
        createdAt: sqliteTimeToIso(r.created_at),
      }));
    },
    async findAnalysisById(analysisId) {
      const row = db.prepare('SELECT * FROM dashboard_analysis WHERE id = ?').get(analysisId) as
        | Record<string, any>
        | undefined;
      return row ? toAnalysis(row) : undefined;
    },
    async listAnalysisScopesByTraceIds(traceIds) {
      return selectByIds(
        db,
        traceIds,
        (ph) =>
          `SELECT trace_record_id, scope_json FROM dashboard_analysis WHERE trace_record_id IN (${ph})`,
      ).map((r) => ({
        traceRecordId: String(r.trace_record_id),
        scope: parseJsonColumn('scope_json', r.scope_json, {
          type: 'OVERVIEW',
        } as DashboardAnalysisScope),
      }));
    },
  };

  const bundle: RepositoryBundle = {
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

  return {
    auth: guardRepository(auth),
    admin: guardRepository(admin),
    stages: guardRepository(stages),
    batches: guardRepository(batches),
    reviewKinds: guardRepository(reviewKinds),
    reviews: guardRepository(reviews),
    tasks: guardRepository(tasks),
    projects: guardRepository(projects),
    activities: guardRepository(activities),
    rubrics: guardRepository(rubrics),
    executions: guardRepository(executions),
    notifications: guardRepository(notifications),
    audit: guardRepository(audit),
    traces: guardRepository(traces),
    dashboard: guardRepository(dashboard),
    dashboardAnalyses: guardRepository(dashboardAnalyses),
    maintenance: guardRepository(maintenance),
    runInTx,
  };
}
