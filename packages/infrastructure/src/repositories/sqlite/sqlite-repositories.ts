import crypto from 'node:crypto';
import type { DbClient } from '../../../../db/src/schema.ts';
import type {
  AgentRouteRecord,
  AgentTraceRepository,
  ArtifactRecord,
  ArtifactRepository,
  AsyncJobRecord,
  AuditLogItemRecord,
  AuditRepository,
  AuthRepository,
  AdminRepository,
  ConfigItemRecord,
  DatabaseMaintenancePort,
  DictItemRecord,
  ExpertCandidateItem,
  ExpertListItem,
  JobOutboxRepository,
  ModelConfigRecord,
  MyScoringRoundTodo,
  NotificationRecord,
  OutboxEventRow,
  ProcessRepository,
  ProjectArtifactSummary,
  ProjectListRow,
  ProjectMemberDetail,
  RepositoryBundle,
  RepositoryContext,
  ReviewRepository,
  ReviewTaskWithRoundMeta,
  RoundArtifactItem,
  RoundAssignmentProgressRow,
  RoundWithContext,
  ScoringRoundAdminTodo,
  SessionWithUserRecord,
  SkillRepository,
  StageBindingWithName,
  StageDefinitionRow,
  SubmittedHumanExpertRow,
  TaskWithContext,
  UserAuthRecord,
  WaitingTaskTodo,
} from '../../../../domain/src/ports/repositories.ts';
import type {
  CapabilityType,
  ExpertAssignmentRecord,
  NodeStatus,
  PlatformRole,
  ProjectNodeRecord,
  ProjectRecord,
  ProjectStatus,
  ReviewRoundRecord,
  ReviewSubmissionRecord,
  ReviewTaskRecord,
  ReviewTaskStatus,
  SkillPackageRecord,
  SkillPackageStatus,
  SkillPackageType,
  UserRecord,
  UserStatus,
  VisibilityScope,
} from '../../../../domain/src/common/types.ts';
import type { ScoringRubricSchemaDTO, SubmissionScoresDTO } from '../../../../rubric-core/src/types.ts';
import { DomainError } from '../../../../domain/src/common/errors.ts';
import { enqueueOutboxEvent, recordAuditLog } from '../../audit.ts';

function mapUserRow(r: Record<string, any>): UserRecord {
  return {
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    empNo: r.emp_no,
    deptCode: r.dept_code,
    industryCode: r.industry_code,
    isExpert: Boolean(r.is_expert),
    platformRole: r.platform_role as PlatformRole,
    status: r.status as UserStatus,
    failedLoginAttempts: r.failed_login_attempts,
    lockedUntil: r.locked_until,
    mustChangePwd: Boolean(r.must_change_pwd),
    lastLoginAt: r.last_login_at,
    createdAt: r.created_at,
  };
}

function mapModelRow(m: Record<string, any>): ModelConfigRecord {
  return {
    id: m.id,
    displayName: m.display_name,
    providerType: m.provider_type,
    capabilityType: m.capability_type as CapabilityType,
    baseUrl: m.base_url,
    apiKeyEncrypted: m.api_key_encrypted,
    apiKeyMask: m.api_key_mask,
    modelName: m.model_name,
    defaultParams: JSON.parse(m.default_params_json || '{}') as Record<string, unknown>,
    timeoutMs: m.timeout_ms,
    isActive: Boolean(m.is_active),
    lastTestedAt: m.last_tested_at,
    lastTestStatus: m.last_test_status,
    lastTestLatencyMs: m.last_test_latency_ms,
    createdAt: m.created_at,
  };
}

function mapSkillRow(r: Record<string, any>): SkillPackageRecord {
  return {
    id: r.id,
    packageCode: r.package_code,
    packageType: r.package_type as SkillPackageType,
    name: r.name,
    version: r.version,
    status: r.status as SkillPackageStatus,
    revision: r.revision,
    schemaJson: JSON.parse(r.schema_json) as ScoringRubricSchemaDTO,
    sopMarkdown: r.sop_markdown,
    changeSummary: r.change_summary,
    createdBy: r.created_by,
    publishedBy: r.published_by,
    publishedAt: r.published_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapProjectRow(r: Record<string, any>): ProjectRecord {
  return {
    id: r.id,
    projectCode: r.project_code,
    name: r.name,
    description: r.description,
    deptCode: r.dept_code,
    industryCode: r.industry_code,
    ownerId: r.owner_id,
    currentNodeId: r.current_node_id,
    status: r.status as ProjectStatus,
    visibilityScope: r.visibility_scope as VisibilityScope,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapNodeRow(r: Record<string, any>): ProjectNodeRecord {
  return {
    id: r.id,
    projectId: r.project_id,
    stageCode: r.stage_code,
    stageName: r.stage_name,
    stageOrder: r.stage_order,
    nodeStatus: r.node_status as NodeStatus,
    submittedBy: r.submitted_by,
    submittedAt: r.submitted_at,
    completedAt: r.completed_at,
  };
}

function mapTaskRow(r: Record<string, any>): ReviewTaskRecord {
  return {
    id: r.id,
    projectId: r.project_id,
    nodeId: r.node_id,
    packageCode: r.package_code,
    displayName: r.display_name,
    sortOrder: r.sort_order,
    rubricPackageId: r.rubric_package_id,
    status: r.status as ReviewTaskStatus,
    currentRoundId: r.current_round_id,
  };
}

function mapRoundRow(r: Record<string, any>): ReviewRoundRecord {
  return {
    id: r.id,
    taskId: r.task_id,
    roundNo: r.round_no,
    rubricPackageId: r.rubric_package_id,
    scoreCap: r.score_cap,
    passScore: r.pass_score,
    status: r.status,
    submittedExpertCount: r.submitted_expert_count,
    avgScore: r.avg_score,
    finalScore: r.final_score,
    isCapped: r.is_capped === null ? null : Boolean(r.is_capped),
    isPassed: r.is_passed === null ? null : Boolean(r.is_passed),
    summaryComment: r.summary_comment,
    completedBy: r.completed_by,
    completedAt: r.completed_at,
    voidReason: r.void_reason,
    voidedBy: r.voided_by,
    voidedAt: r.voided_at,
    createdBy: r.created_by,
    createdAt: r.created_at,
  };
}

function mapAssignmentRow(r: Record<string, any>): ExpertAssignmentRecord {
  return {
    id: r.id,
    roundId: r.round_id,
    userId: r.user_id,
    assignMode: r.assign_mode,
    status: r.status,
    replacedByUserId: r.replaced_by_user_id,
    replaceReason: r.replace_reason,
    assignedBy: r.assigned_by,
    assignedAt: r.assigned_at,
  };
}

function mapSubmissionRow(r: Record<string, any>): ReviewSubmissionRecord {
  return {
    id: r.id,
    roundId: r.round_id,
    reviewerType: r.reviewer_type,
    reviewerId: r.reviewer_id,
    agentTraceId: r.agent_trace_id,
    status: r.status,
    scoresJson: JSON.parse(r.scores_json || '{"dimensions":[]}') as SubmissionScoresDTO,
    totalScore: r.total_score,
    overallComment: r.overall_comment ?? '',
    evidenceRefs: JSON.parse(r.evidence_refs || '[]') as unknown[],
    returnCount: r.return_count ?? 0,
    lastReturnReason: r.last_return_reason,
    submittedAt: r.submitted_at,
    updatedAt: r.updated_at,
  };
}

function mapJobRow(r: Record<string, any>): AsyncJobRecord {
  return {
    id: r.id,
    jobType: r.job_type,
    payloadJson: r.payload_json,
    status: r.status,
    attempts: r.attempts,
    maxAttempts: r.max_attempts,
    resultJson: r.result_json,
    lastError: r.last_error,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function createSqliteRepositoryContext(db: DbClient): RepositoryContext {
  // Serialize explicit BEGIN IMMEDIATE transactions across async microtasks on single DatabaseSync handle
  let txLock: Promise<void> = Promise.resolve();

  const runInTx = async <T>(fn: (txRepos: RepositoryBundle) => Promise<T>): Promise<T> => {
    let release!: () => void;
    const prev = txLock;
    txLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;

    db.exec('BEGIN IMMEDIATE;');
    try {
      const result = await fn(bundle);
      db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore rollback error if SQLite already aborted the transaction
      }
      throw err;
    } finally {
      release();
    }
  };

  const auth: AuthRepository = {
    async findSessionWithUserByTokenHash(tokenHash) {
      const row = db
        .prepare(
          `SELECT s.id AS session_id, s.expires_at, s.revoked_at,
                  u.id, u.username, u.display_name, u.emp_no, u.dept_code, u.industry_code,
                  u.is_expert, u.platform_role, u.status, u.failed_login_attempts, u.locked_until,
                  u.must_change_pwd, u.last_login_at, u.created_at
           FROM sys_session s
           JOIN sys_user u ON u.id = s.user_id
           WHERE s.token_hash = ?`,
        )
        .get(tokenHash) as Record<string, any> | undefined;
      if (!row) return undefined;
      return {
        sessionId: row.session_id,
        expiresAt: row.expires_at,
        revokedAt: row.revoked_at,
        user: mapUserRow(row),
      };
    },

    async findUserAuthByUsername(username) {
      const row = db.prepare(`SELECT * FROM sys_user WHERE username = ?`).get(username) as Record<string, any> | undefined;
      if (!row) return undefined;
      return { user: mapUserRow(row), passwordHash: row.password_hash };
    },

    async findUserPasswordHash(userId) {
      const row = db.prepare(`SELECT password_hash FROM sys_user WHERE id = ?`).get(userId) as
        | { password_hash: string }
        | undefined;
      return row?.password_hash;
    },

    async recordFailedLogin(userId, nextFailed, lockedUntil) {
      if (lockedUntil) {
        db.prepare(
          `UPDATE sys_user SET failed_login_attempts = ?, locked_until = ?, updated_at = datetime('now') WHERE id = ?`,
        ).run(nextFailed, lockedUntil, userId);
      } else {
        db.prepare(`UPDATE sys_user SET failed_login_attempts = ?, updated_at = datetime('now') WHERE id = ?`).run(
          nextFailed,
          userId,
        );
      }
    },

    async upgradePasswordHash(userId, passwordHash) {
      db.prepare(`UPDATE sys_user SET password_hash = ? WHERE id = ?`).run(passwordHash, userId);
    },

    async recordLoginSuccessAndCreateSession(userId, session) {
      db.prepare(
        `UPDATE sys_user SET failed_login_attempts = 0, locked_until = NULL, last_login_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
      ).run(userId);
      db.prepare(
        `INSERT INTO sys_session (id, user_id, token_hash, ip_address, user_agent, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(session.id, userId, session.tokenHash, session.ipAddress ?? null, session.userAgent ?? null, session.expiresAt);
    },

    async revokeSessionById(sessionId) {
      db.prepare(`UPDATE sys_session SET revoked_at = datetime('now') WHERE id = ?`).run(sessionId);
    },

    async revokeActiveSessionsForUser(userId) {
      db.prepare(`UPDATE sys_session SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`).run(userId);
    },

    async updatePasswordAndClearMustChange(userId, passwordHash) {
      db.prepare(`UPDATE sys_user SET password_hash = ?, must_change_pwd = 0, updated_at = datetime('now') WHERE id = ?`).run(
        passwordHash,
        userId,
      );
    },
  };

  const admin: AdminRepository = {
    async getConfigValue<T>(key: string, fallback: T): Promise<T> {
      const row = db.prepare(`SELECT config_value FROM sys_config WHERE config_key = ?`).get(key) as
        | { config_value: string }
        | undefined;
      if (!row) return fallback;
      try {
        return JSON.parse(row.config_value) as T;
      } catch {
        return fallback;
      }
    },

    async listConfigs(): Promise<ConfigItemRecord[]> {
      const rows = db.prepare(`SELECT * FROM sys_config ORDER BY config_key ASC`).all() as Array<Record<string, any>>;
      return rows.map((r) => ({
        configKey: r.config_key,
        value: JSON.parse(r.config_value),
        description: r.description,
        updatedAt: r.updated_at,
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

    async listDicts(dictType, includeInactive): Promise<DictItemRecord[]> {
      const rows = db
        .prepare(
          `SELECT id, dict_type, dict_code, dict_label, sort_order, extra_json, is_active
           FROM sys_dict
           WHERE dict_type = ? ${includeInactive ? '' : 'AND is_active = 1'}
           ORDER BY sort_order ASC, dict_code ASC`,
        )
        .all(dictType) as Array<Record<string, any>>;
      return rows.map((r) => ({
        id: r.id,
        dictType: r.dict_type,
        code: r.dict_code,
        label: r.dict_label,
        sortOrder: r.sort_order,
        extra: JSON.parse(r.extra_json || '{}'),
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
      const conditions: string[] = ['1=1'];
      const args: any[] = [];
      if (filter.keyword) {
        conditions.push('(username LIKE ? OR display_name LIKE ? OR emp_no LIKE ?)');
        const pat = `%${filter.keyword}%`;
        args.push(pat, pat, pat);
      }
      if (filter.deptCode) {
        conditions.push('dept_code = ?');
        args.push(filter.deptCode);
      }
      if (filter.status) {
        conditions.push('status = ?');
        args.push(filter.status);
      }

      const whereSql = conditions.join(' AND ');
      const countRow = db.prepare(`SELECT COUNT(*) AS total FROM sys_user WHERE ${whereSql}`).get(...args) as { total: number };
      const rows = db
        .prepare(`SELECT * FROM sys_user WHERE ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
        .all(...args, filter.pageSize, (filter.page - 1) * filter.pageSize) as Array<Record<string, any>>;

      return { items: rows.map(mapUserRow), total: countRow.total };
    },

    async findUserById(userId) {
      const row = db.prepare(`SELECT * FROM sys_user WHERE id = ?`).get(userId) as Record<string, any> | undefined;
      return row ? mapUserRow(row) : undefined;
    },

    async findUserIdByUsername(username) {
      const row = db.prepare(`SELECT id FROM sys_user WHERE username = ?`).get(username) as { id: string } | undefined;
      return row?.id;
    },

    async createUser(input) {
      db.prepare(
        `INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, is_expert, platform_role, status, must_change_pwd)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 1)`,
      ).run(
        input.id,
        input.username,
        input.passwordHash,
        input.displayName,
        input.empNo ?? null,
        input.deptCode,
        input.industryCode,
        input.isExpert ? 1 : 0,
        input.platformRole,
      );
    },

    async updateUser(userId, patch) {
      db.prepare(
        `UPDATE sys_user
         SET display_name = ?, dept_code = ?, industry_code = ?, platform_role = ?, status = ?, is_expert = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(
        patch.displayName,
        patch.deptCode,
        patch.industryCode,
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
      const conditions = ['1=1'];
      const args: any[] = [];
      if (filter.action) {
        conditions.push('l.action = ?');
        args.push(filter.action);
      }
      if (filter.targetType) {
        conditions.push('l.target_type = ?');
        args.push(filter.targetType);
      }
      if (filter.targetId) {
        conditions.push('l.target_id = ?');
        args.push(filter.targetId);
      }
      const whereSql = conditions.join(' AND ');
      const countRow = db.prepare(`SELECT COUNT(*) AS total FROM business_audit_log l WHERE ${whereSql}`).get(...args) as { total: number };
      const rows = db
        .prepare(
          `SELECT l.*, u.display_name AS actor_name
           FROM business_audit_log l
           LEFT JOIN sys_user u ON u.id = l.actor_id
           WHERE ${whereSql}
           ORDER BY l.id DESC LIMIT ? OFFSET ?`,
        )
        .all(...args, filter.pageSize, (filter.page - 1) * filter.pageSize) as Array<Record<string, any>>;

      const items: AuditLogItemRecord[] = rows.map((r) => ({
        id: r.id,
        traceId: r.trace_id,
        actorId: r.actor_id,
        actorName: r.actor_name ?? '系统任务',
        actorRole: r.actor_role,
        action: r.action,
        targetType: r.target_type,
        targetId: r.target_id,
        reason: r.reason,
        diffSnapshot: JSON.parse(r.diff_snapshot || '{}'),
        clientIp: r.client_ip,
        createdAt: r.created_at,
      }));
      return { items, total: countRow.total };
    },

    async pingDbLatency() {
      const start = Date.now();
      db.prepare('SELECT 1').get();
      return Date.now() - start;
    },

    async countJobsByStatus(statuses) {
      const placeholders = statuses.map(() => '?').join(', ');
      const row = db
        .prepare(`SELECT COUNT(*) AS c FROM async_job WHERE status IN (${placeholders})`)
        .get(...statuses) as { c: number };
      return row.c;
    },

    async listModels(capabilityType) {
      const rows = db
        .prepare(`SELECT * FROM ai_model_config ${capabilityType ? 'WHERE capability_type = ?' : ''} ORDER BY created_at DESC`)
        .all(...(capabilityType ? [capabilityType] : [])) as Array<Record<string, any>>;
      return rows.map(mapModelRow);
    },

    async findModelById(modelId) {
      const row = db.prepare(`SELECT * FROM ai_model_config WHERE id = ?`).get(modelId) as Record<string, any> | undefined;
      return row ? mapModelRow(row) : undefined;
    },

    async createModel(input) {
      db.prepare(
        `INSERT INTO ai_model_config
          (id, display_name, provider_type, capability_type, base_url, api_key_encrypted, api_key_mask, model_name, default_params_json, timeout_ms, created_by)
         VALUES (?, ?, 'OPENAI_COMPATIBLE', ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        input.id,
        input.displayName,
        input.capabilityType,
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
         SET display_name = ?, base_url = ?, api_key_encrypted = ?, api_key_mask = ?, model_name = ?, default_params_json = ?, timeout_ms = ?, is_active = ?, updated_by = ?, updated_at = datetime('now')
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

    async listAgentRoutes(): Promise<AgentRouteRecord[]> {
      const rows = db.prepare(`SELECT * FROM ai_agent_route ORDER BY agent_type ASC`).all() as Array<Record<string, any>>;
      return rows.map((r) => ({
        agentType: r.agent_type,
        description: r.description,
        primaryModelId: r.primary_model_id,
        fallbackModelId: r.fallback_model_id,
        updatedAt: r.updated_at,
      }));
    },

    async findAgentRoute(agentType) {
      const r = db.prepare(`SELECT * FROM ai_agent_route WHERE agent_type = ?`).get(agentType) as Record<string, any> | undefined;
      if (!r) return undefined;
      return {
        agentType: r.agent_type,
        description: r.description,
        primaryModelId: r.primary_model_id,
        fallbackModelId: r.fallback_model_id,
        updatedAt: r.updated_at,
      };
    },

    async updateAgentRoute(agentType, primaryModelId, fallbackModelId, actorId) {
      db.prepare(
        `UPDATE ai_agent_route
         SET primary_model_id = ?, fallback_model_id = ?, updated_by = ?, updated_at = datetime('now')
         WHERE agent_type = ?`,
      ).run(primaryModelId, fallbackModelId, actorId, agentType);
    },
  };

  const skills: SkillRepository = {
    async listSkills(filter) {
      const conditions = ['1=1'];
      const args: any[] = [];
      if (filter.packageType) {
        conditions.push('package_type = ?');
        args.push(filter.packageType);
      }
      if (filter.packageCode) {
        conditions.push('package_code = ?');
        args.push(filter.packageCode);
      }
      if (filter.status) {
        conditions.push('status = ?');
        args.push(filter.status);
      }
      const whereSql = conditions.join(' AND ');
      const total = (db.prepare(`SELECT COUNT(*) AS c FROM skill_package WHERE ${whereSql}`).get(...args) as { c: number }).c;
      const rows = db
        .prepare(`SELECT * FROM skill_package WHERE ${whereSql} ORDER BY package_code ASC, created_at DESC LIMIT ? OFFSET ?`)
        .all(...args, filter.pageSize, (filter.page - 1) * filter.pageSize) as Array<Record<string, any>>;
      return { items: rows.map(mapSkillRow), total };
    },

    async findSkillById(skillId) {
      const row = db.prepare(`SELECT * FROM skill_package WHERE id = ?`).get(skillId) as Record<string, any> | undefined;
      return row ? mapSkillRow(row) : undefined;
    },

    async findSkillByCodeAndVersion(packageCode, version) {
      const row = db
        .prepare(`SELECT * FROM skill_package WHERE package_code = ? AND version = ?`)
        .get(packageCode, version) as Record<string, any> | undefined;
      return row ? mapSkillRow(row) : undefined;
    },

    async findLatestPublishedByCode(packageCode) {
      const row = db
        .prepare(`SELECT * FROM skill_package WHERE package_code = ? AND status = 'PUBLISHED' ORDER BY published_at DESC LIMIT 1`)
        .get(packageCode) as Record<string, any> | undefined;
      return row ? mapSkillRow(row) : undefined;
    },

    async listPublishedByCode(packageCode) {
      const rows = db
        .prepare(`SELECT * FROM skill_package WHERE package_code = ? AND status = 'PUBLISHED' ORDER BY published_at DESC`)
        .all(packageCode) as Array<Record<string, any>>;
      return rows.map(mapSkillRow);
    },

    async listPublishedRubricPackageCodes() {
      const rows = db
        .prepare(`SELECT DISTINCT package_code FROM skill_package WHERE status = 'PUBLISHED' AND package_type = 'SCORING_RUBRIC'`)
        .all() as Array<{ package_code: string }>;
      return rows.map((r) => r.package_code);
    },

    async createSkill(input) {
      db.prepare(
        `INSERT INTO skill_package (id, package_code, package_type, name, version, status, revision, schema_json, sop_markdown, created_by)
         VALUES (?, ?, ?, ?, ?, 'DRAFT', 1, ?, ?, ?)`,
      ).run(
        input.id,
        input.packageCode,
        input.packageType,
        input.name,
        input.version,
        JSON.stringify(input.schemaJson),
        input.sopMarkdown,
        input.createdBy,
      );
    },

    async updateDraftSkill(skillId, expectedRevision, patch) {
      db.prepare(
        `UPDATE skill_package
         SET name = ?, schema_json = ?, sop_markdown = ?, change_summary = ?, revision = revision + 1, updated_at = datetime('now')
         WHERE id = ? AND revision = ?`,
      ).run(
        patch.name,
        JSON.stringify(patch.schemaJson),
        patch.sopMarkdown,
        patch.changeSummary ?? null,
        skillId,
        expectedRevision,
      );
    },

    async publishSkill(skillId, actorId, changeSummary) {
      db.prepare(
        `UPDATE skill_package
         SET status = 'PUBLISHED', change_summary = ?, published_by = ?, published_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ?`,
      ).run(changeSummary, actorId, skillId);
    },

    async archiveSkill(skillId) {
      db.prepare(`UPDATE skill_package SET status = 'ARCHIVED', updated_at = datetime('now') WHERE id = ?`).run(skillId);
    },
  };

  const processRepo: ProcessRepository = {
    async listStageDefinitions(includeInactive): Promise<StageDefinitionRow[]> {
      const rows = db
        .prepare(
          `SELECT * FROM stage_definition ${includeInactive ? '' : 'WHERE is_active = 1'} ORDER BY is_active DESC, sort_order ASC`,
        )
        .all() as Array<Record<string, any>>;
      return rows.map((s) => ({
        stageCode: s.stage_code,
        name: s.name,
        sortOrder: s.sort_order,
        isActive: Boolean(s.is_active),
        revision: s.revision ?? 1,
      }));
    },

    async listStageBindingsWithDisplayNames(): Promise<StageBindingWithName[]> {
      const rows = db
        .prepare(
          `SELECT b.stage_code, b.package_code, b.sort_order,
                  (SELECT name FROM skill_package sp WHERE sp.package_code = b.package_code AND sp.status = 'PUBLISHED' ORDER BY sp.published_at DESC LIMIT 1) AS display_name
           FROM stage_review_binding b
           ORDER BY b.sort_order ASC`,
        )
        .all() as Array<Record<string, any>>;
      return rows.map((b) => ({
        stageCode: b.stage_code,
        packageCode: b.package_code,
        sortOrder: b.sort_order,
        displayName: b.display_name,
      }));
    },

    async listUsedStageCodes() {
      const rows = db.prepare(`SELECT DISTINCT stage_code FROM project_node`).all() as Array<{ stage_code: string }>;
      return rows.map((r) => r.stage_code);
    },

    async replaceStageDefinitions(params) {
      db.prepare(`DELETE FROM stage_review_binding`).run();
      db.prepare(`UPDATE stage_definition SET sort_order = sort_order + 10000 WHERE is_active = 1`).run();

      const incomingCodes = new Set(params.validated.map((v) => v.stageCode));
      for (const code of params.existingStageCodes) {
        if (!incomingCodes.has(code) && !params.usedStageCodes.has(code)) {
          db.prepare(`DELETE FROM stage_definition WHERE stage_code = ?`).run(code);
        }
      }

      for (const st of params.validated) {
        db.prepare(
          `INSERT INTO stage_definition (stage_code, name, sort_order, is_active, revision, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT (stage_code) DO UPDATE SET
             name = excluded.name,
             sort_order = excluded.sort_order,
             is_active = excluded.is_active,
             revision = excluded.revision,
             updated_by = excluded.updated_by,
             updated_at = datetime('now')`,
        ).run(st.stageCode, st.name, st.sortOrder, st.isActive ? 1 : 0, params.nextRevision, params.actorId);

        st.reviewPackageCodes.forEach((pkgCode, idx) => {
          db.prepare(`INSERT INTO stage_review_binding (stage_code, package_code, sort_order) VALUES (?, ?, ?)`).run(
            st.stageCode,
            pkgCode,
            idx + 1,
          );
        });
      }
    },

    async listProjectsWithMeta(): Promise<ProjectListRow[]> {
      const rows = db
        .prepare(
          `SELECT p.*, pn.stage_name AS current_stage_name, pn.node_status AS current_node_status,
                  u.display_name AS owner_name
           FROM project p
           LEFT JOIN project_node pn ON pn.id = p.current_node_id
           LEFT JOIN sys_user u ON u.id = p.owner_id
           ORDER BY p.created_at DESC`,
        )
        .all() as Array<Record<string, any>>;
      return rows.map((p) => ({
        project: mapProjectRow(p),
        ownerName: p.owner_name,
        currentStageName: p.current_stage_name,
        currentNodeStatus: p.current_node_status,
      }));
    },

    async listMemberProjectIds(userId) {
      const rows = db.prepare(`SELECT project_id FROM project_member WHERE user_id = ?`).all(userId) as Array<{ project_id: string }>;
      return rows.map((r) => r.project_id);
    },

    async listExpertAssignedProjectIds(userId) {
      const rows = db
        .prepare(
          `SELECT DISTINCT rt.project_id
           FROM review_round_expert rre
           JOIN review_round rr ON rr.id = rre.round_id
           JOIN review_task rt ON rt.id = rr.task_id
           WHERE rre.user_id = ? AND rre.status = 'ASSIGNED'`,
        )
        .all(userId) as Array<{ project_id: string }>;
      return rows.map((r) => r.project_id);
    },

    async findProjectByCode(projectCode) {
      const row = db.prepare(`SELECT * FROM project WHERE project_code = ?`).get(projectCode) as Record<string, any> | undefined;
      return row ? mapProjectRow(row) : undefined;
    },

    async findProjectById(projectId) {
      const row = db.prepare(`SELECT * FROM project WHERE id = ?`).get(projectId) as Record<string, any> | undefined;
      return row ? mapProjectRow(row) : undefined;
    },

    async createProjectWithNodesAndTasks(input) {
      db.prepare(
        `INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, status, visibility_scope)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'IN_PROGRESS', ?)`,
      ).run(
        input.projectId,
        input.projectCode,
        input.name,
        input.description ?? null,
        input.deptCode,
        input.industryCode,
        input.ownerId,
        input.visibilityScope,
      );

      const uniqueMembers = new Set<string>(input.memberIds);
      uniqueMembers.delete(input.ownerId);
      db.prepare(`INSERT INTO project_member (id, project_id, user_id, project_role) VALUES (?, ?, ?, 'OWNER')`).run(
        crypto.randomUUID(),
        input.projectId,
        input.ownerId,
      );
      for (const mid of uniqueMembers) {
        db.prepare(`INSERT OR IGNORE INTO project_member (id, project_id, user_id, project_role) VALUES (?, ?, ?, 'MEMBER')`).run(
          crypto.randomUUID(),
          input.projectId,
          mid,
        );
      }

      let firstNodeId: string | null = null;
      input.stages.forEach((st, idx) => {
        const nodeId = crypto.randomUUID();
        if (idx === 0) firstNodeId = nodeId;
        db.prepare(
          `INSERT INTO project_node (id, project_id, stage_code, stage_name, stage_order, node_status)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(nodeId, input.projectId, st.stageCode, st.name, idx + 1, idx === 0 ? 'IN_PROGRESS' : 'NOT_STARTED');

        const stageBindings = input.bindings.filter((b) => b.stageCode === st.stageCode);
        for (const b of stageBindings) {
          db.prepare(
            `INSERT INTO review_task (id, project_id, node_id, package_code, display_name, sort_order, status)
             VALUES (?, ?, ?, ?, ?, ?, 'NOT_STARTED')`,
          ).run(crypto.randomUUID(), input.projectId, nodeId, b.packageCode, b.displayName ?? b.packageCode, b.sortOrder);
        }
      });

      db.prepare(`UPDATE project SET current_node_id = ? WHERE id = ?`).run(firstNodeId, input.projectId);
      return { firstNodeId };
    },

    async getProjectMemberRole(projectId, userId) {
      const row = db.prepare(`SELECT project_role FROM project_member WHERE project_id = ? AND user_id = ?`).get(projectId, userId) as
        | { project_role: string }
        | undefined;
      return row?.project_role;
    },

    async isExpertAssignedOnProject(projectId, userId) {
      return Boolean(
        db
          .prepare(
            `SELECT 1 FROM review_round_expert rre
             JOIN review_round rr ON rr.id = rre.round_id
             JOIN review_task rt ON rt.id = rr.task_id
             WHERE rt.project_id = ? AND rre.user_id = ? AND rre.status = 'ASSIGNED' LIMIT 1`,
          )
          .get(projectId, userId),
      );
    },

    async listProjectMembersWithUsers(projectId): Promise<ProjectMemberDetail[]> {
      const rows = db
        .prepare(
          `SELECT pm.user_id, pm.project_role, u.username, u.display_name, u.dept_code, u.industry_code
           FROM project_member pm
           JOIN sys_user u ON u.id = pm.user_id
           WHERE pm.project_id = ? ORDER BY pm.project_role DESC, u.display_name ASC`,
        )
        .all(projectId) as Array<Record<string, any>>;
      return rows.map((m) => ({
        userId: m.user_id,
        role: m.project_role,
        username: m.username,
        displayName: m.display_name,
        deptCode: m.dept_code,
        industryCode: m.industry_code,
      }));
    },

    async replaceProjectMembersAndOwner(projectId, members, primaryOwnerId) {
      db.prepare(`DELETE FROM project_member WHERE project_id = ?`).run(projectId);
      for (const m of members) {
        db.prepare(`INSERT OR IGNORE INTO project_member (id, project_id, user_id, project_role) VALUES (?, ?, ?, ?)`).run(
          crypto.randomUUID(),
          projectId,
          m.userId,
          m.role,
        );
      }
      db.prepare(`UPDATE project SET owner_id = ?, updated_at = datetime('now') WHERE id = ?`).run(primaryOwnerId, projectId);
    },

    async listProjectNodes(projectId) {
      const rows = db.prepare(`SELECT * FROM project_node WHERE project_id = ? ORDER BY stage_order ASC`).all(projectId) as Array<
        Record<string, any>
      >;
      return rows.map(mapNodeRow);
    },

    async findNodeById(nodeId) {
      const row = db.prepare(`SELECT * FROM project_node WHERE id = ?`).get(nodeId) as Record<string, any> | undefined;
      return row ? mapNodeRow(row) : undefined;
    },

    async countTasksByNode(nodeId) {
      return (db.prepare(`SELECT COUNT(*) AS c FROM review_task WHERE node_id = ?`).get(nodeId) as { c: number }).c;
    },

    async markNodeInReviewAndTasksWaiting(nodeId, actorId) {
      db.prepare(
        `UPDATE project_node SET node_status = 'IN_REVIEW', submitted_by = ?, submitted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
      ).run(actorId, nodeId);
      db.prepare(`UPDATE review_task SET status = 'WAITING', updated_at = datetime('now') WHERE node_id = ? AND status = 'NOT_STARTED'`).run(
        nodeId,
      );
    },

    async markNodeCompletedAndAdvance(params) {
      db.prepare(
        `UPDATE project_node SET node_status = 'COMPLETED', submitted_by = ?, submitted_at = datetime('now'), completed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
      ).run(params.actorId, params.nodeId);

      if (params.nextNodeId) {
        db.prepare(`UPDATE project_node SET node_status = 'IN_PROGRESS', updated_at = datetime('now') WHERE id = ?`).run(
          params.nextNodeId,
        );
        db.prepare(`UPDATE project SET current_node_id = ?, updated_at = datetime('now') WHERE id = ?`).run(
          params.nextNodeId,
          params.projectId,
        );
      } else {
        db.prepare(`UPDATE project SET status = 'COMPLETED', updated_at = datetime('now') WHERE id = ?`).run(params.projectId);
      }
    },

    async listTasksWithRoundMetaByProject(projectId): Promise<ReviewTaskWithRoundMeta[]> {
      const rows = db
        .prepare(
          `SELECT rt.*, sp.schema_json AS locked_schema_json, sp.version AS locked_version,
                  rr.final_score AS latest_final_score, rr.is_passed AS latest_is_passed, rr.round_no AS latest_round_no,
                  (SELECT COUNT(*) FROM review_round r2 WHERE r2.task_id = rt.id AND r2.status = 'COMPLETED') AS used_rounds,
                  (SELECT r3.id FROM review_round r3 WHERE r3.task_id = rt.id AND r3.status = 'SCORING' LIMIT 1) AS active_round_id
           FROM review_task rt
           LEFT JOIN skill_package sp ON sp.id = rt.rubric_package_id
           LEFT JOIN review_round rr ON rr.id = rt.current_round_id
           WHERE rt.project_id = ?
           ORDER BY rt.sort_order ASC`,
        )
        .all(projectId) as Array<Record<string, any>>;

      return rows.map((t) => ({
        ...mapTaskRow(t),
        lockedSchemaJson: t.locked_schema_json ? (JSON.parse(t.locked_schema_json) as ScoringRubricSchemaDTO) : null,
        lockedVersion: t.locked_version,
        latestFinalScore: t.latest_final_score,
        latestIsPassed: t.latest_is_passed === null ? null : Boolean(t.latest_is_passed),
        latestRoundNo: t.latest_round_no,
        usedRounds: t.used_rounds,
        activeRoundId: t.active_round_id,
      }));
    },

    async listTaskStatusesByNode(nodeId) {
      const rows = db.prepare(`SELECT status FROM review_task WHERE node_id = ?`).all(nodeId) as Array<{ status: ReviewTaskStatus }>;
      return rows.map((r) => r.status);
    },

    async listTaskStatusesByProject(projectId) {
      const rows = db.prepare(`SELECT status FROM review_task WHERE project_id = ?`).all(projectId) as Array<{ status: ReviewTaskStatus }>;
      return rows.map((r) => r.status);
    },

    async applyNodeReaction(params) {
      db.prepare(
        `UPDATE project_node
         SET node_status = ?, completed_at = CASE WHEN ? = 'COMPLETED' THEN datetime('now') ELSE NULL END, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(params.newNodeStatus, params.newNodeStatus, params.nodeId);

      if (params.nextNodePatch) {
        db.prepare(`UPDATE project_node SET node_status = ?, updated_at = datetime('now') WHERE id = ?`).run(
          params.nextNodePatch.newStatus,
          params.nextNodePatch.nodeId,
        );
      }

      db.prepare(`UPDATE project SET status = ?, current_node_id = ?, updated_at = datetime('now') WHERE id = ?`).run(
        params.newProjectStatus,
        params.newCurrentNodeId,
        params.projectId,
      );
    },

    async getNodeStageName(nodeId) {
      const row = db.prepare(`SELECT stage_name FROM project_node WHERE id = ?`).get(nodeId) as
        | { stage_name: string }
        | undefined;
      return row?.stage_name ?? '';
    },

    async getProjectMemberIds(projectId) {
      const rows = db.prepare(`SELECT user_id FROM project_member WHERE project_id = ?`).all(projectId) as Array<{ user_id: string }>;
      return rows.map((r) => r.user_id);
    },

    async listActiveBizAdminIds() {
      const rows = db
        .prepare(`SELECT id FROM sys_user WHERE platform_role = 'BIZ_ADMIN' AND status = 'ACTIVE'`)
        .all() as Array<{ id: string }>;
      return rows.map((r) => r.id);
    },
  };

  const review: ReviewRepository = {
    async listExperts(includeNonExperts): Promise<ExpertListItem[]> {
      const rows = db
        .prepare(
          `SELECT u.*,
                  (SELECT COUNT(*) FROM review_round_expert rre
                   JOIN review_round rr ON rr.id = rre.round_id
                   WHERE rre.user_id = u.id AND rre.status = 'ASSIGNED' AND rr.status = 'SCORING') AS pending_count
           FROM sys_user u
           WHERE u.status = 'ACTIVE' ${includeNonExperts ? '' : 'AND u.is_expert = 1'}
           ORDER BY u.is_expert DESC, u.display_name ASC`,
        )
        .all() as Array<Record<string, any>>;
      return rows.map((u) => ({
        userId: u.id,
        username: u.username,
        displayName: u.display_name,
        deptCode: u.dept_code,
        industryCode: u.industry_code,
        isExpert: Boolean(u.is_expert),
        pendingCount: u.pending_count,
      }));
    },

    async updateExpertStatus(userId, isExpert) {
      db.prepare(`UPDATE sys_user SET is_expert = ?, updated_at = datetime('now') WHERE id = ?`).run(isExpert ? 1 : 0, userId);
    },

    async listExpertCandidates(projectIndustryCode): Promise<ExpertCandidateItem[]> {
      const rows = db
        .prepare(
          `SELECT u.id, u.display_name, u.dept_code, u.industry_code,
                  (SELECT COUNT(*) FROM review_round_expert rre
                   JOIN review_round rr ON rr.id = rre.round_id
                   WHERE rre.user_id = u.id AND rre.status = 'ASSIGNED' AND rr.status = 'SCORING') AS pending_count
           FROM sys_user u
           WHERE u.is_expert = 1 AND u.status = 'ACTIVE' AND u.industry_code <> ?
           ORDER BY pending_count ASC, u.display_name ASC`,
        )
        .all(projectIndustryCode) as Array<Record<string, any>>;
      return rows.map((r) => ({
        userId: r.id,
        displayName: r.display_name,
        deptCode: r.dept_code,
        industryCode: r.industry_code,
        pendingCount: r.pending_count,
      }));
    },

    async findTaskById(taskId) {
      const row = db.prepare(`SELECT * FROM review_task WHERE id = ?`).get(taskId) as Record<string, any> | undefined;
      return row ? mapTaskRow(row) : undefined;
    },

    async findTaskWithContext(taskId): Promise<TaskWithContext | undefined> {
      const row = db
        .prepare(
          `SELECT rt.*, p.name AS project_name, p.project_code, p.industry_code AS project_industry_code,
                  pn.stage_name, pn.node_status
           FROM review_task rt
           JOIN project p ON p.id = rt.project_id
           JOIN project_node pn ON pn.id = rt.node_id
           WHERE rt.id = ?`,
        )
        .get(taskId) as Record<string, any> | undefined;
      if (!row) return undefined;
      return {
        ...mapTaskRow(row),
        projectCode: row.project_code,
        projectName: row.project_name,
        projectIndustryCode: row.project_industry_code,
        stageName: row.stage_name,
        nodeStatus: row.node_status,
      };
    },

    async updateTaskStatus(taskId, status, currentRoundId) {
      if (currentRoundId === undefined) {
        db.prepare(`UPDATE review_task SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, taskId);
      } else {
        db.prepare(`UPDATE review_task SET status = ?, current_round_id = ?, updated_at = datetime('now') WHERE id = ?`).run(
          status,
          currentRoundId,
          taskId,
        );
      }
    },

    async lockTaskRubricIfUnset(taskId, rubricPackageId) {
      db.prepare(`UPDATE review_task SET rubric_package_id = ? WHERE id = ? AND rubric_package_id IS NULL`).run(
        rubricPackageId,
        taskId,
      );
    },

    async listRoundsByTask(taskId) {
      const rows = db
        .prepare(`SELECT * FROM review_round WHERE task_id = ? ORDER BY round_no ASC, created_at ASC`)
        .all(taskId) as Array<Record<string, any>>;
      return rows.map(mapRoundRow);
    },

    async findRoundById(roundId) {
      const row = db.prepare(`SELECT * FROM review_round WHERE id = ?`).get(roundId) as Record<string, any> | undefined;
      return row ? mapRoundRow(row) : undefined;
    },

    async findRoundByIdForUpdate(roundId) {
      // runInTx already serializes SQLite write transactions under BEGIN IMMEDIATE + txLock
      const row = db.prepare(`SELECT * FROM review_round WHERE id = ?`).get(roundId) as Record<string, any> | undefined;
      return row ? mapRoundRow(row) : undefined;
    },

    async findRoundWithContext(roundId): Promise<RoundWithContext | undefined> {
      const row = db
        .prepare(
          `SELECT rr.*, rt.project_id, rt.node_id, rt.display_name AS task_title,
                  p.project_code, p.name AS project_name, p.industry_code AS project_industry_code,
                  pn.stage_name, sp.name AS rubric_name, sp.version AS rubric_version
           FROM review_round rr
           JOIN review_task rt ON rt.id = rr.task_id
           JOIN project p ON p.id = rt.project_id
           JOIN project_node pn ON pn.id = rt.node_id
           JOIN skill_package sp ON sp.id = rr.rubric_package_id
           WHERE rr.id = ?`,
        )
        .get(roundId) as Record<string, any> | undefined;
      if (!row) return undefined;
      return {
        ...mapRoundRow(row),
        projectId: row.project_id,
        nodeId: row.node_id,
        taskTitle: row.task_title,
        projectCode: row.project_code,
        projectName: row.project_name,
        projectIndustryCode: row.project_industry_code,
        stageName: row.stage_name,
        rubricName: row.rubric_name,
        rubricVersion: row.rubric_version,
      };
    },

    async findLatestOtherCompletedRound(taskId, excludeRoundId) {
      const row = db
        .prepare(
          `SELECT id FROM review_round WHERE task_id = ? AND status = 'COMPLETED' AND id <> ? ORDER BY round_no DESC LIMIT 1`,
        )
        .get(taskId, excludeRoundId) as { id: string } | undefined;
      return row?.id;
    },

    async createRoundWithExpertsAndArtifacts(input) {
      db.prepare(
        `INSERT INTO review_round (id, task_id, round_no, rubric_package_id, score_cap, pass_score, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, 'SCORING', ?)`,
      ).run(input.roundId, input.taskId, input.roundNo, input.rubricPackageId, input.scoreCap, input.passScore, input.createdBy);

      for (const eid of input.expertIds) {
        db.prepare(
          `INSERT INTO review_round_expert (id, round_id, user_id, assign_mode, status, assigned_by)
           VALUES (?, ?, ?, ?, 'ASSIGNED', ?)`,
        ).run(crypto.randomUUID(), input.roundId, eid, input.assignMode, input.createdBy);
      }

      for (const aid of input.artifactIds) {
        db.prepare(`INSERT INTO review_round_artifact (round_id, artifact_id) VALUES (?, ?)`).run(input.roundId, aid);
      }

      db.prepare(`UPDATE review_task SET status = 'IN_REVIEW', updated_at = datetime('now') WHERE id = ?`).run(input.taskId);
    },

    async listRoundArtifacts(roundId): Promise<RoundArtifactItem[]> {
      return db
        .prepare(
          `SELECT a.id AS artifactId, a.file_name AS fileName, a.file_ext AS fileExt, a.file_size_bytes AS fileSizeBytes, a.created_at AS createdAt
           FROM review_round_artifact ra
           JOIN artifact a ON a.id = ra.artifact_id
           WHERE ra.round_id = ? ORDER BY a.created_at ASC`,
        )
        .all(roundId) as unknown as RoundArtifactItem[];
    },

    async listRoundAssignments(roundId) {
      const rows = db.prepare(`SELECT * FROM review_round_expert WHERE round_id = ?`).all(roundId) as Array<Record<string, any>>;
      return rows.map(mapAssignmentRow);
    },

    async listRoundAssignmentsWithProgress(roundId): Promise<RoundAssignmentProgressRow[]> {
      const rows = db
        .prepare(
          `SELECT rre.*, u.display_name, u.username, u.dept_code, u.industry_code,
                  rs.id AS submission_id, rs.status AS submission_status, rs.return_count, rs.last_return_reason, rs.submitted_at
           FROM review_round_expert rre
           JOIN sys_user u ON u.id = rre.user_id
           LEFT JOIN review_submission rs
             ON rs.round_id = rre.round_id AND rs.reviewer_type = 'HUMAN' AND rs.reviewer_id = rre.user_id AND rs.status <> 'DISCARDED'
           WHERE rre.round_id = ?
           ORDER BY rre.status ASC, rre.assigned_at ASC`,
        )
        .all(roundId) as Array<Record<string, any>>;
      return rows.map((a) => ({
        assignmentId: a.id,
        userId: a.user_id,
        username: a.username,
        displayName: a.display_name,
        deptCode: a.dept_code,
        industryCode: a.industry_code,
        assignMode: a.assign_mode,
        assignStatus: a.status,
        replaceReason: a.replace_reason,
        submissionId: a.submission_id,
        submissionStatus: a.submission_status,
        returnCount: a.return_count ?? 0,
        lastReturnReason: a.last_return_reason,
        submittedAt: a.submitted_at,
      }));
    },

    async findActiveAssignment(roundId, userId) {
      const row = db
        .prepare(`SELECT * FROM review_round_expert WHERE round_id = ? AND user_id = ? AND status = 'ASSIGNED'`)
        .get(roundId, userId) as Record<string, any> | undefined;
      return row ? mapAssignmentRow(row) : undefined;
    },

    async listRoundExpertUserIds(roundId) {
      const rows = db.prepare(`SELECT user_id FROM review_round_expert WHERE round_id = ?`).all(roundId) as Array<{ user_id: string }>;
      return rows.map((r) => r.user_id);
    },

    async listActiveRoundExpertUserIds(roundId) {
      const rows = db
        .prepare(`SELECT user_id FROM review_round_expert WHERE round_id = ? AND status = 'ASSIGNED'`)
        .all(roundId) as Array<{ user_id: string }>;
      return rows.map((r) => r.user_id);
    },

    async markExpertReplacedAndAssignReplacement(params) {
      db.prepare(`UPDATE review_round_expert SET status = 'REPLACED', replaced_by_user_id = ?, replace_reason = ? WHERE id = ?`).run(
        params.newUserId,
        params.reason,
        params.oldAssignmentId,
      );
      if (params.discardSubmissionId) {
        db.prepare(`UPDATE review_submission SET status = 'DISCARDED', updated_at = datetime('now') WHERE id = ?`).run(
          params.discardSubmissionId,
        );
      }
      db.prepare(
        `INSERT INTO review_round_expert (id, round_id, user_id, assign_mode, status, assigned_by)
         VALUES (?, ?, ?, 'REPLACEMENT', 'ASSIGNED', ?)`,
      ).run(crypto.randomUUID(), params.roundId, params.newUserId, params.actorId);
    },

    async listRoundSubmissions(roundId) {
      const rows = db.prepare(`SELECT * FROM review_submission WHERE round_id = ?`).all(roundId) as Array<Record<string, any>>;
      return rows.map(mapSubmissionRow);
    },

    async listSubmittedHumanSubmissionsWithUsers(roundId): Promise<SubmittedHumanExpertRow[]> {
      const rows = db
        .prepare(
          `SELECT rs.*, u.display_name, u.dept_code, u.industry_code
           FROM review_submission rs
           JOIN sys_user u ON u.id = rs.reviewer_id
           WHERE rs.round_id = ? AND rs.reviewer_type = 'HUMAN' AND rs.status = 'SUBMITTED'
           ORDER BY rs.submitted_at ASC`,
        )
        .all(roundId) as Array<Record<string, any>>;
      return rows.map((s) => ({
        submissionId: s.id,
        userId: s.reviewer_id,
        displayName: s.display_name,
        deptCode: s.dept_code,
        industryCode: s.industry_code,
        totalScore: s.total_score as number,
        overallComment: s.overall_comment as string,
        scores: JSON.parse(s.scores_json) as SubmissionScoresDTO,
        submittedAt: s.submitted_at as string,
      }));
    },

    async findSubmissionByIdAndRound(submissionId, roundId) {
      const row = db
        .prepare(`SELECT * FROM review_submission WHERE id = ? AND round_id = ?`)
        .get(submissionId, roundId) as Record<string, any> | undefined;
      return row ? mapSubmissionRow(row) : undefined;
    },

    async findActiveHumanSubmission(roundId, userId) {
      const row = db
        .prepare(
          `SELECT * FROM review_submission
           WHERE round_id = ? AND reviewer_type = 'HUMAN' AND reviewer_id = ? AND status <> 'DISCARDED'`,
        )
        .get(roundId, userId) as Record<string, any> | undefined;
      return row ? mapSubmissionRow(row) : undefined;
    },

    async createDraftSubmission(input) {
      db.prepare(
        `INSERT INTO review_submission (id, round_id, reviewer_type, reviewer_id, status, scores_json, overall_comment)
         VALUES (?, ?, 'HUMAN', ?, 'DRAFT', ?, '')`,
      ).run(input.id, input.roundId, input.reviewerId, JSON.stringify(input.scoresJson));
    },

    async updateDraftSubmission(submissionId, scoresJson, totalScore, overallComment) {
      db.prepare(
        `UPDATE review_submission
         SET scores_json = ?, total_score = ?, overall_comment = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(JSON.stringify(scoresJson), totalScore, overallComment, submissionId);
    },

    async upsertSubmittedSubmissionAndItems(params) {
      if (params.isUpdate) {
        db.prepare(
          `UPDATE review_submission
           SET status = 'SUBMITTED', scores_json = ?, total_score = ?, overall_comment = ?, submitted_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ?`,
        ).run(JSON.stringify(params.scoresJson), params.totalScore, params.overallComment, params.submissionId);
      } else {
        db.prepare(
          `INSERT INTO review_submission (id, round_id, reviewer_type, reviewer_id, status, scores_json, total_score, overall_comment, submitted_at)
           VALUES (?, ?, 'HUMAN', ?, 'SUBMITTED', ?, ?, ?, datetime('now'))`,
        ).run(
          params.submissionId,
          params.roundId,
          params.reviewerId,
          JSON.stringify(params.scoresJson),
          params.totalScore,
          params.overallComment,
        );
      }

      db.prepare(`DELETE FROM review_score_item WHERE submission_id = ?`).run(params.submissionId);
      const insItem = db.prepare(
        `INSERT INTO review_score_item (submission_id, round_id, project_id, rubric_package_id, reviewer_type, dimension_id, item_id, category_tag, score, max_score, item_comment)
         VALUES (?, ?, ?, ?, 'HUMAN', ?, ?, ?, ?, ?, ?)`,
      );
      for (const it of params.items) {
        insItem.run(
          params.submissionId,
          params.roundId,
          params.projectId,
          params.rubricPackageId,
          it.dimensionId,
          it.itemId,
          it.categoryTag ?? null,
          it.score,
          it.maxScore,
          it.itemComment,
        );
      }
    },

    async returnSubmissionToDraft(submissionId, reason) {
      db.prepare(
        `UPDATE review_submission
         SET status = 'DRAFT', submitted_at = NULL, return_count = return_count + 1, last_return_reason = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(reason, submissionId);
      db.prepare(`DELETE FROM review_score_item WHERE submission_id = ?`).run(submissionId);
    },

    async countAssignedExperts(roundId) {
      return (
        db.prepare(`SELECT COUNT(*) AS c FROM review_round_expert WHERE round_id = ? AND status = 'ASSIGNED'`).get(roundId) as {
          c: number;
        }
      ).c;
    },

    async countSubmittedHumanSubmissions(roundId) {
      return (
        db
          .prepare(`SELECT COUNT(*) AS c FROM review_submission WHERE round_id = ? AND reviewer_type = 'HUMAN' AND status = 'SUBMITTED'`)
          .get(roundId) as { c: number }
      ).c;
    },

    async completeRound(roundId, params) {
      const res = db
        .prepare(
          `UPDATE review_round
           SET status = 'COMPLETED', submitted_expert_count = ?, avg_score = ?, final_score = ?, is_capped = ?, is_passed = ?,
               summary_comment = ?, completed_by = ?, completed_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ? AND status = 'SCORING'`,
        )
        .run(
          params.submittedExpertCount,
          params.avgScore,
          params.finalScore,
          params.isCapped ? 1 : 0,
          params.isPassed ? 1 : 0,
          params.summaryComment,
          params.completedBy,
          roundId,
        );
      if (res.changes === 0) {
        throw new DomainError('INVALID_STATE_TRANSITION', '只有打分中的评审才能执行出分');
      }
    },

    async voidRound(roundId, actorId, reason) {
      const res = db
        .prepare(
          `UPDATE review_round
           SET status = 'VOIDED', void_reason = ?, voided_by = ?, voided_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ? AND status = 'COMPLETED'`,
        )
        .run(reason, actorId, roundId);
      if (res.changes === 0) {
        throw new DomainError('INVALID_STATE_TRANSITION', '只能撤回处于「已出分」状态的评审');
      }
    },

    async listMyScoringRounds(userId): Promise<MyScoringRoundTodo[]> {
      return db
        .prepare(
          `SELECT rr.id AS roundId, rr.round_no AS roundNo, rr.score_cap AS scoreCap,
                  rt.display_name AS taskTitle, p.id AS projectId, p.name AS projectName, p.project_code AS projectCode,
                  pn.stage_name AS stageName,
                  COALESCE(rs.status, 'NOT_STARTED') AS submissionStatus, rs.last_return_reason AS lastReturnReason
           FROM review_round_expert rre
           JOIN review_round rr ON rr.id = rre.round_id
           JOIN review_task rt ON rt.id = rr.task_id
           JOIN project p ON p.id = rt.project_id
           JOIN project_node pn ON pn.id = rt.node_id
           LEFT JOIN review_submission rs
             ON rs.round_id = rr.id AND rs.reviewer_type = 'HUMAN' AND rs.reviewer_id = rre.user_id AND rs.status <> 'DISCARDED'
           WHERE rre.user_id = ? AND rre.status = 'ASSIGNED' AND rr.status = 'SCORING'
           ORDER BY rr.created_at DESC`,
        )
        .all(userId) as unknown as MyScoringRoundTodo[];
    },

    async listWaitingTasksForAdmin(): Promise<WaitingTaskTodo[]> {
      return db
        .prepare(
          `SELECT rt.id AS taskId, rt.display_name AS taskTitle, p.id AS projectId, p.name AS projectName, p.project_code AS projectCode, pn.stage_name AS stageName
           FROM review_task rt
           JOIN project p ON p.id = rt.project_id
           JOIN project_node pn ON pn.id = rt.node_id
           WHERE rt.status = 'WAITING' AND p.status = 'IN_PROGRESS'
           ORDER BY rt.updated_at DESC`,
        )
        .all() as unknown as WaitingTaskTodo[];
    },

    async listScoringRoundsWithCounts(): Promise<ScoringRoundAdminTodo[]> {
      const rows = db
        .prepare(
          `SELECT rr.id AS roundId, rr.round_no AS roundNo, rt.display_name AS taskTitle, p.id AS projectId, p.name AS projectName, pn.stage_name AS stageName,
                  (SELECT COUNT(*) FROM review_round_expert rre WHERE rre.round_id = rr.id AND rre.status = 'ASSIGNED') AS expert_total,
                  (SELECT COUNT(*) FROM review_submission rs WHERE rs.round_id = rr.id AND rs.reviewer_type = 'HUMAN' AND rs.status = 'SUBMITTED') AS expert_submitted
           FROM review_round rr
           JOIN review_task rt ON rt.id = rr.task_id
           JOIN project p ON p.id = rt.project_id
           JOIN project_node pn ON pn.id = rt.node_id
           WHERE rr.status = 'SCORING'`,
        )
        .all() as Array<Record<string, any>>;

      return rows.map((r) => ({
        roundId: r.roundId,
        roundNo: r.roundNo,
        taskTitle: r.taskTitle,
        projectId: r.projectId,
        projectName: r.projectName,
        stageName: r.stageName,
        expertTotal: r.expert_total,
        expertSubmitted: r.expert_submitted,
      }));
    },
  };

  const artifacts: ArtifactRepository = {
    async countArtifactsByProject(projectId) {
      return (db.prepare(`SELECT COUNT(*) AS c FROM artifact WHERE project_id = ?`).get(projectId) as { c: number }).c;
    },

    async listProjectArtifactIds(projectId) {
      const rows = db.prepare(`SELECT id FROM artifact WHERE project_id = ?`).all(projectId) as Array<{ id: string }>;
      return rows.map((r) => r.id);
    },

    async listArtifactsByProjectWithUsage(projectId): Promise<ProjectArtifactSummary[]> {
      const rows = db
        .prepare(
          `SELECT a.*, u.display_name AS uploader_name,
                  EXISTS (SELECT 1 FROM review_round_artifact ra WHERE ra.artifact_id = a.id) AS is_used_in_round
           FROM artifact a
           JOIN sys_user u ON u.id = a.uploaded_by
           WHERE a.project_id = ?
           ORDER BY a.created_at DESC`,
        )
        .all(projectId) as Array<Record<string, any>>;
      return rows.map((a) => ({
        artifactId: a.id,
        fileName: a.file_name,
        fileExt: a.file_ext,
        fileSizeBytes: a.file_size_bytes,
        uploadedBy: a.uploaded_by,
        uploaderName: a.uploader_name,
        isUsedInRound: Boolean(a.is_used_in_round),
        createdAt: a.created_at,
      }));
    },

    async createArtifact(input) {
      db.prepare(
        `INSERT INTO artifact (id, project_id, file_name, file_ext, mime_type, file_size_bytes, file_hash, storage_uri, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        input.id,
        input.projectId,
        input.fileName,
        input.fileExt,
        input.mimeType,
        input.fileSizeBytes,
        input.fileHash,
        input.storageUri,
        input.uploadedBy,
      );
    },

    async findArtifactById(artifactId): Promise<ArtifactRecord | undefined> {
      const row = db.prepare(`SELECT * FROM artifact WHERE id = ?`).get(artifactId) as Record<string, any> | undefined;
      if (!row) return undefined;
      return {
        id: row.id,
        projectId: row.project_id,
        fileName: row.file_name,
        fileExt: row.file_ext,
        mimeType: row.mime_type,
        fileSizeBytes: row.file_size_bytes,
        fileHash: row.file_hash,
        storageUri: row.storage_uri,
        uploadedBy: row.uploaded_by,
        createdAt: row.created_at,
      };
    },

    async isExpertAssignedOnArtifact(artifactId, userId) {
      return Boolean(
        db
          .prepare(
            `SELECT 1 FROM review_round_artifact ra
             JOIN review_round_expert rre ON rre.round_id = ra.round_id
             WHERE ra.artifact_id = ? AND rre.user_id = ? AND rre.status = 'ASSIGNED' LIMIT 1`,
          )
          .get(artifactId, userId),
      );
    },

    async listOrphanArtifactsOlderThanDays(days) {
      const modifier = `-${Math.max(1, Math.floor(days))} days`;
      const rows = db
        .prepare(
          `SELECT a.id, a.file_hash, a.storage_uri, a.file_name
           FROM artifact a
           WHERE datetime(a.created_at) < datetime('now', ?)
             AND NOT EXISTS (SELECT 1 FROM review_round_artifact ra WHERE ra.artifact_id = a.id)`,
        )
        .all(modifier) as Array<{ id: string; file_hash: string; storage_uri: string; file_name: string }>;
      return rows.map((r) => ({
        id: r.id,
        fileHash: r.file_hash,
        storageUri: r.storage_uri,
        fileName: r.file_name,
      }));
    },

    async deleteArtifactById(artifactId) {
      db.prepare(`DELETE FROM artifact WHERE id = ?`).run(artifactId);
    },

    async countArtifactsByFileHash(fileHash) {
      const row = db.prepare(`SELECT COUNT(*) AS cnt FROM artifact WHERE file_hash = ?`).get(fileHash) as { cnt: number };
      return row.cnt;
    },
  };

  const jobs: JobOutboxRepository = {
    async enqueueJob(jobType, payload, createdBy) {
      const res = db
        .prepare(`INSERT INTO async_job (job_type, payload_json, created_by) VALUES (?, ?, ?)`)
        .run(jobType, JSON.stringify(payload), createdBy);
      return Number(res.lastInsertRowid);
    },

    async findJobById(jobId) {
      const row = db.prepare(`SELECT * FROM async_job WHERE id = ?`).get(jobId) as Record<string, any> | undefined;
      return row ? mapJobRow(row) : undefined;
    },

    async recoverZombieJobs(timeoutMinutes) {
      const modifier = `-${Math.max(1, Math.floor(timeoutMinutes))} minutes`;
      db.prepare(
        `UPDATE async_job
         SET status = 'PENDING', locked_at = NULL, locked_by = NULL, heartbeat_at = NULL, updated_at = datetime('now')
         WHERE status = 'RUNNING'
           AND heartbeat_at IS NOT NULL
           AND datetime(heartbeat_at) < datetime('now', ?)
           AND attempts < max_attempts`,
      ).run(modifier);

      db.prepare(
        `UPDATE async_job
         SET status = 'FAILED', last_error = '任务心跳超时被回收', updated_at = datetime('now')
         WHERE status = 'RUNNING'
           AND heartbeat_at IS NOT NULL
           AND datetime(heartbeat_at) < datetime('now', ?)
           AND attempts >= max_attempts`,
      ).run(modifier);
    },

    async claimNextPendingJob(workerId) {
      return runInTx(async () => {
        const next = db
          .prepare(
            `SELECT * FROM async_job
             WHERE status = 'PENDING' AND datetime(run_after) <= datetime('now')
             ORDER BY id ASC LIMIT 1`,
          )
          .get() as Record<string, any> | undefined;
        if (!next) return undefined;

        db.prepare(
          `UPDATE async_job
           SET status = 'RUNNING', attempts = attempts + 1, locked_at = datetime('now'), locked_by = ?, heartbeat_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ?`,
        ).run(workerId, next.id);

        return mapJobRow(next);
      });
    },

    async markJobSucceeded(jobId, result) {
      db.prepare(`UPDATE async_job SET status = 'SUCCEEDED', result_json = ?, updated_at = datetime('now') WHERE id = ?`).run(
        JSON.stringify(result),
        jobId,
      );
    },

    async markJobFailedOrRetry(jobId, retryable, errorMsg) {
      db.prepare(
        `UPDATE async_job
         SET status = ?, last_error = ?, locked_at = NULL, locked_by = NULL, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(retryable ? 'PENDING' : 'FAILED', errorMsg, jobId);
    },

    async fetchUnprocessedOutboxEvents(limit): Promise<OutboxEventRow[]> {
      const rows = db
        .prepare(`SELECT * FROM domain_event_outbox WHERE processed_at IS NULL ORDER BY id ASC LIMIT ?`)
        .all(limit) as Array<Record<string, any>>;
      return rows.map((r) => ({
        id: r.id,
        eventType: r.event_type,
        aggregateType: r.aggregate_type,
        aggregateId: r.aggregate_id,
        payloadJson: r.payload_json,
      }));
    },

    async markOutboxProcessed(eventId) {
      db.prepare(`UPDATE domain_event_outbox SET processed_at = datetime('now') WHERE id = ?`).run(eventId);
    },

    async markOutboxAttemptFailed(eventId, errorMsg) {
      db.prepare(`UPDATE domain_event_outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?`).run(errorMsg, eventId);
    },

    async insertNotification(input) {
      db.prepare(
        `INSERT INTO sys_notification (id, recipient_id, category, title, content, target_url, ref_entity_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(input.id, input.recipientId, input.category, input.title, input.content, input.targetUrl, input.refEntityId ?? null);
    },

    async listNotifications(recipientId, isReadFilter, page, pageSize) {
      const conditions = ['recipient_id = ?'];
      const args: any[] = [recipientId];
      if (isReadFilter === true) conditions.push('is_read = 1');
      if (isReadFilter === false) conditions.push('is_read = 0');
      const whereSql = conditions.join(' AND ');

      const total = (db.prepare(`SELECT COUNT(*) AS c FROM sys_notification WHERE ${whereSql}`).get(...args) as { c: number }).c;
      const rows = db
        .prepare(`SELECT * FROM sys_notification WHERE ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
        .all(...args, pageSize, (page - 1) * pageSize) as Array<Record<string, any>>;

      const items: NotificationRecord[] = rows.map((n) => ({
        id: n.id,
        category: n.category,
        title: n.title,
        content: n.content,
        targetUrl: n.target_url,
        refEntityId: n.ref_entity_id,
        isRead: Boolean(n.is_read),
        createdAt: n.created_at,
      }));
      return { items, total };
    },

    async countUnreadNotifications(recipientId) {
      const row = db
        .prepare(`SELECT COUNT(*) AS cnt FROM sys_notification WHERE recipient_id = ? AND is_read = 0`)
        .get(recipientId) as { cnt: number };
      return row.cnt;
    },

    async findNotificationRecipient(notificationId) {
      const row = db.prepare(`SELECT recipient_id FROM sys_notification WHERE id = ?`).get(notificationId) as
        | { recipient_id: string }
        | undefined;
      return row?.recipient_id;
    },

    async markNotificationRead(notificationId) {
      db.prepare(`UPDATE sys_notification SET is_read = 1 WHERE id = ?`).run(notificationId);
    },

    async markAllNotificationsRead(recipientId) {
      db.prepare(`UPDATE sys_notification SET is_read = 1 WHERE recipient_id = ? AND is_read = 0`).run(recipientId);
    },
  };

  const audit: AuditRepository = {
    async recordAuditLog(entry) {
      recordAuditLog(db, entry);
    },
    async enqueueOutboxEvent(input) {
      enqueueOutboxEvent(db, input);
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
         SET status = ?, steps_json = ?, output_json = ?, retry_count = ?, prompt_tokens = ?, completion_tokens = ?, latency_ms = ?
         WHERE id = ?`,
      ).run(
        patch.status,
        JSON.stringify(patch.steps),
        JSON.stringify(patch.outputPayload),
        patch.retryCount,
        patch.promptTokens,
        patch.completionTokens,
        patch.latencyMs,
        traceRecordId,
      );
    },
  };

  const maintenance: DatabaseMaintenancePort = {
    driver: 'sqlite',
    storageEngineLabel: 'SQLite (WAL) · Local Content-Addressed Storage',
    backupFileExtension: '.sqlite',
    async backupDatabaseSnapshot(backupFilePath) {
      db.exec(`VACUUM INTO '${backupFilePath.replace(/'/g, "''")}'`);
    },
    async isBackupClientAligned() {
      return true;
    },
    async close() {
      db.close();
    },
  };

  const bundle: RepositoryBundle = {
    auth,
    admin,
    skills,
    process: processRepo,
    review,
    artifacts,
    jobs,
    audit,
    traces,
  };

  return {
    ...bundle,
    maintenance,
    runInTx,
  };
}
