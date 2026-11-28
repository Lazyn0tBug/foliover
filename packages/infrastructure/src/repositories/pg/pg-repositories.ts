import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Sql } from 'postgres';
import {
  jsonValueToSqliteText,
  parseJsonSafe,
  parsePgDumpMajorVersion,
  parseServerMajorVersionNum,
  toIsoString,
  toIsoStringRequired,
} from '../../../../db/src/pg/converters.ts';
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
import type {
  AdminRepository,
  AgentRouteRecord,
  AgentTraceRepository,
  ArtifactRecord,
  ArtifactRepository,
  AsyncJobRecord,
  AuditLogItemRecord,
  AuditRepository,
  AuthRepository,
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
import type { ScoringRubricSchemaDTO, SubmissionScoresDTO } from '../../../../rubric-core/src/types.ts';
import { DomainError } from '../../../../domain/src/common/errors.ts';

const execFileAsync = promisify(execFile);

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
    capabilityType: m.capability_type as CapabilityType,
    baseUrl: m.base_url,
    apiKeyEncrypted: m.api_key_encrypted,
    apiKeyMask: m.api_key_mask,
    modelName: m.model_name,
    defaultParams: parseJsonSafe<Record<string, unknown>>(m.default_params_json, {}),
    timeoutMs: Number(m.timeout_ms),
    isActive: Boolean(m.is_active),
    lastTestedAt: toIsoString(m.last_tested_at),
    lastTestStatus: m.last_test_status ?? null,
    lastTestLatencyMs: m.last_test_latency_ms === null || m.last_test_latency_ms === undefined ? null : Number(m.last_test_latency_ms),
    createdAt: toIsoStringRequired(m.created_at),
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
    revision: Number(r.revision ?? 1),
    schemaJson: parseJsonSafe<ScoringRubricSchemaDTO>(r.schema_json, {} as ScoringRubricSchemaDTO),
    sopMarkdown: r.sop_markdown ?? '',
    changeSummary: r.change_summary ?? null,
    createdBy: r.created_by,
    publishedBy: r.published_by ?? null,
    publishedAt: toIsoString(r.published_at),
    createdAt: toIsoStringRequired(r.created_at),
    updatedAt: toIsoStringRequired(r.updated_at),
  };
}

function mapProjectRow(r: Record<string, any>): ProjectRecord {
  return {
    id: r.id,
    projectCode: r.project_code,
    name: r.name,
    description: r.description ?? null,
    deptCode: r.dept_code,
    industryCode: r.industry_code,
    ownerId: r.owner_id,
    currentNodeId: r.current_node_id ?? null,
    status: r.status as ProjectStatus,
    visibilityScope: r.visibility_scope as VisibilityScope,
    createdAt: toIsoStringRequired(r.created_at),
    updatedAt: toIsoStringRequired(r.updated_at),
  };
}

function mapNodeRow(r: Record<string, any>): ProjectNodeRecord {
  return {
    id: r.id,
    projectId: r.project_id,
    stageCode: r.stage_code,
    stageName: r.stage_name,
    stageOrder: Number(r.stage_order),
    nodeStatus: r.node_status as NodeStatus,
    submittedBy: r.submitted_by ?? null,
    submittedAt: toIsoString(r.submitted_at),
    completedAt: toIsoString(r.completed_at),
  };
}

function mapTaskRow(r: Record<string, any>): ReviewTaskRecord {
  return {
    id: r.id,
    projectId: r.project_id,
    nodeId: r.node_id,
    packageCode: r.package_code,
    displayName: r.display_name,
    sortOrder: Number(r.sort_order),
    rubricPackageId: r.rubric_package_id ?? null,
    status: r.status as ReviewTaskStatus,
    currentRoundId: r.current_round_id ?? null,
  };
}

function mapRoundRow(r: Record<string, any>): ReviewRoundRecord {
  return {
    id: r.id,
    taskId: r.task_id,
    roundNo: Number(r.round_no),
    rubricPackageId: r.rubric_package_id,
    scoreCap: Number(r.score_cap),
    passScore: Number(r.pass_score),
    status: r.status,
    submittedExpertCount:
      r.submitted_expert_count === null || r.submitted_expert_count === undefined ? null : Number(r.submitted_expert_count),
    avgScore: r.avg_score === null || r.avg_score === undefined ? null : Number(r.avg_score),
    finalScore: r.final_score === null || r.final_score === undefined ? null : Number(r.final_score),
    isCapped: r.is_capped === null || r.is_capped === undefined ? null : Boolean(r.is_capped),
    isPassed: r.is_passed === null || r.is_passed === undefined ? null : Boolean(r.is_passed),
    summaryComment: r.summary_comment ?? null,
    completedBy: r.completed_by ?? null,
    completedAt: toIsoString(r.completed_at),
    voidReason: r.void_reason ?? null,
    voidedBy: r.voided_by ?? null,
    voidedAt: toIsoString(r.voided_at),
    createdBy: r.created_by,
    createdAt: toIsoStringRequired(r.created_at),
  };
}

function mapAssignmentRow(r: Record<string, any>): ExpertAssignmentRecord {
  return {
    id: r.id,
    roundId: r.round_id,
    userId: r.user_id,
    assignMode: r.assign_mode,
    status: r.status,
    replacedByUserId: r.replaced_by_user_id ?? null,
    replaceReason: r.replace_reason ?? null,
    assignedBy: r.assigned_by,
    assignedAt: toIsoStringRequired(r.assigned_at),
  };
}

function mapSubmissionRow(r: Record<string, any>): ReviewSubmissionRecord {
  return {
    id: r.id,
    roundId: r.round_id,
    reviewerType: r.reviewer_type,
    reviewerId: r.reviewer_id ?? null,
    agentTraceId: r.agent_trace_id ?? null,
    status: r.status,
    scoresJson: parseJsonSafe<SubmissionScoresDTO>(r.scores_json, { dimensions: [] }),
    totalScore: r.total_score === null || r.total_score === undefined ? null : Number(r.total_score),
    overallComment: r.overall_comment ?? '',
    evidenceRefs: parseJsonSafe<unknown[]>(r.evidence_refs, []),
    returnCount: Number(r.return_count ?? 0),
    lastReturnReason: r.last_return_reason ?? null,
    submittedAt: toIsoString(r.submitted_at),
    updatedAt: toIsoStringRequired(r.updated_at),
  };
}

function mapJobRow(r: Record<string, any>): AsyncJobRecord {
  return {
    id: Number(r.id),
    jobType: r.job_type,
    payloadJson: jsonValueToSqliteText(r.payload_json, '{}'),
    status: r.status,
    attempts: Number(r.attempts),
    maxAttempts: Number(r.max_attempts),
    resultJson: r.result_json === null || r.result_json === undefined ? null : jsonValueToSqliteText(r.result_json, 'null'),
    lastError: r.last_error ?? null,
    createdBy: r.created_by ?? null,
    createdAt: toIsoStringRequired(r.created_at),
    updatedAt: toIsoStringRequired(r.updated_at),
  };
}

export function createPgRepositoryContext(sql: Sql, databaseUrl: string): RepositoryContext {
  const buildBundle = (q: Sql): RepositoryBundle => {
    const auth: AuthRepository = {
      async findSessionWithUserByTokenHash(tokenHash): Promise<SessionWithUserRecord | undefined> {
        const rows = await q<Record<string, any>[]>`
          SELECT s.id AS session_id, s.expires_at, s.revoked_at,
                 u.id, u.username, u.display_name, u.emp_no, u.dept_code, u.industry_code,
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
        const rows = await q<Record<string, any>[]>`SELECT * FROM sys_user WHERE username = ${username}`;
        const row = rows[0];
        if (!row) return undefined;
        return { user: mapUserRow(row), passwordHash: row.password_hash };
      },

      async findUserPasswordHash(userId) {
        const rows = await q<{ password_hash: string }[]>`SELECT password_hash FROM sys_user WHERE id = ${userId}`;
        return rows[0]?.password_hash;
      },

      async recordFailedLogin(userId, nextFailed, lockedUntil) {
        if (lockedUntil) {
          await q`
            UPDATE sys_user
            SET failed_login_attempts = ${nextFailed}, locked_until = ${lockedUntil}::timestamptz, updated_at = NOW()
            WHERE id = ${userId}
          `;
        } else {
          await q`
            UPDATE sys_user
            SET failed_login_attempts = ${nextFailed}, updated_at = NOW()
            WHERE id = ${userId}
          `;
        }
      },

      async upgradePasswordHash(userId, passwordHash) {
        await q`UPDATE sys_user SET password_hash = ${passwordHash} WHERE id = ${userId}`;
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

      async revokeActiveSessionsForUser(userId) {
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
        const rows = await q<{ config_value: unknown }[]>`SELECT config_value FROM sys_config WHERE config_key = ${key}`;
        if (!rows[0]) return fallback;
        return parseJsonSafe<T>(rows[0].config_value, fallback);
      },

      async listConfigs(): Promise<ConfigItemRecord[]> {
        const rows = await q<Record<string, any>[]>`SELECT * FROM sys_config ORDER BY config_key ASC`;
        return rows.map((r) => ({
          configKey: r.config_key,
          value: parseJsonSafe(r.config_value, null),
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
          extra: parseJsonSafe<Record<string, unknown>>(r.extra_json, {}),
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
          conditions.push(`(username ILIKE $${idx} OR display_name ILIKE $${idx} OR COALESCE(emp_no, '') ILIKE $${idx})`);
          args.push(`%${filter.keyword}%`);
        }
        if (filter.deptCode) {
          args.push(filter.deptCode);
          conditions.push(`dept_code = $${args.length}`);
        }
        if (filter.status) {
          args.push(filter.status);
          conditions.push(`status = $${args.length}`);
        }
        const whereSql = conditions.join(' AND ');
        const countRows = await q.unsafe<{ total: number }[]>(`SELECT COUNT(*)::int AS total FROM sys_user WHERE ${whereSql}`, args);
        const limitIdx = args.length + 1;
        const offsetIdx = args.length + 2;
        const rows = await q.unsafe<Record<string, any>[]>(
          `SELECT * FROM sys_user WHERE ${whereSql} ORDER BY created_at DESC LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
          [...args, filter.pageSize, (filter.page - 1) * filter.pageSize],
        );
        return { items: rows.map(mapUserRow), total: Number(countRows[0]?.total ?? 0) };
      },

      async findUserById(userId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM sys_user WHERE id = ${userId}`;
        return rows[0] ? mapUserRow(rows[0]) : undefined;
      },

      async findUserIdByUsername(username) {
        const rows = await q<{ id: string }[]>`SELECT id FROM sys_user WHERE username = ${username}`;
        return rows[0]?.id;
      },

      async createUser(input) {
        await q`
          INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, is_expert, platform_role, status, must_change_pwd)
          VALUES (${input.id}, ${input.username}, ${input.passwordHash}, ${input.displayName}, ${input.empNo ?? null}, ${input.deptCode}, ${input.industryCode}, ${input.isExpert}, ${input.platformRole}, 'ACTIVE', true)
        `;
      },

      async updateUser(userId, patch) {
        await q`
          UPDATE sys_user
          SET display_name = ${patch.displayName},
              dept_code = ${patch.deptCode},
              industry_code = ${patch.industryCode},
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
          conditions.push(`l.action = $${args.length}`);
        }
        if (filter.targetType) {
          args.push(filter.targetType);
          conditions.push(`l.target_type = $${args.length}`);
        }
        if (filter.targetId) {
          args.push(filter.targetId);
          conditions.push(`l.target_id = $${args.length}`);
        }
        const whereSql = conditions.join(' AND ');
        const countRows = await q.unsafe<{ total: number }[]>(
          `SELECT COUNT(*)::int AS total FROM business_audit_log l WHERE ${whereSql}`,
          args,
        );
        const limitIdx = args.length + 1;
        const offsetIdx = args.length + 2;
        const rows = await q.unsafe<Record<string, any>[]>(
          `SELECT l.*, u.display_name AS actor_name
           FROM business_audit_log l
           LEFT JOIN sys_user u ON u.id = l.actor_id
           WHERE ${whereSql}
           ORDER BY l.id DESC LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
          [...args, filter.pageSize, (filter.page - 1) * filter.pageSize],
        );

        const items: AuditLogItemRecord[] = rows.map((r) => ({
          id: Number(r.id),
          traceId: r.trace_id,
          actorId: r.actor_id ?? null,
          actorName: r.actor_name ?? '系统任务',
          actorRole: r.actor_role,
          action: r.action,
          targetType: r.target_type,
          targetId: r.target_id,
          reason: r.reason ?? null,
          diffSnapshot: parseJsonSafe<Record<string, unknown>>(r.diff_snapshot, {}),
          clientIp: r.client_ip ?? null,
          createdAt: toIsoStringRequired(r.created_at),
        }));
        return { items, total: Number(countRows[0]?.total ?? 0) };
      },

      async pingDbLatency() {
        const start = Date.now();
        await q`SELECT 1`;
        return Date.now() - start;
      },

      async countJobsByStatus(statuses) {
        if (statuses.length === 0) return 0;
        const rows = await q<{ c: number }[]>`SELECT COUNT(*)::int AS c FROM async_job WHERE status = ANY(${q.array(statuses)})`;
        return Number(rows[0]?.c ?? 0);
      },

      async listModels(capabilityType) {
        const rows = capabilityType
          ? await q<Record<string, any>[]>`SELECT * FROM ai_model_config WHERE capability_type = ${capabilityType} ORDER BY created_at DESC`
          : await q<Record<string, any>[]>`SELECT * FROM ai_model_config ORDER BY created_at DESC`;
        return rows.map(mapModelRow);
      },

      async findModelById(modelId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM ai_model_config WHERE id = ${modelId}`;
        return rows[0] ? mapModelRow(rows[0]) : undefined;
      },

      async createModel(input) {
        await q`
          INSERT INTO ai_model_config
            (id, display_name, provider_type, capability_type, base_url, api_key_encrypted, api_key_mask, model_name, default_params_json, timeout_ms, created_by)
          VALUES (${input.id}, ${input.displayName}, 'OPENAI_COMPATIBLE', ${input.capabilityType}, ${input.baseUrl}, ${input.apiKeyEncrypted}, ${input.apiKeyMask}, ${input.modelName}, ${q.json(input.defaultParams as any)}, ${input.timeoutMs}, ${input.createdBy})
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

      async listAgentRoutes(): Promise<AgentRouteRecord[]> {
        const rows = await q<Record<string, any>[]>`SELECT * FROM ai_agent_route ORDER BY agent_type ASC`;
        return rows.map((r) => ({
          agentType: r.agent_type,
          description: r.description,
          primaryModelId: r.primary_model_id ?? null,
          fallbackModelId: r.fallback_model_id ?? null,
          updatedAt: toIsoStringRequired(r.updated_at),
        }));
      },

      async findAgentRoute(agentType) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM ai_agent_route WHERE agent_type = ${agentType}`;
        const r = rows[0];
        if (!r) return undefined;
        return {
          agentType: r.agent_type,
          description: r.description,
          primaryModelId: r.primary_model_id ?? null,
          fallbackModelId: r.fallback_model_id ?? null,
          updatedAt: toIsoStringRequired(r.updated_at),
        };
      },

      async updateAgentRoute(agentType, primaryModelId, fallbackModelId, actorId) {
        await q`
          UPDATE ai_agent_route
          SET primary_model_id = ${primaryModelId}, fallback_model_id = ${fallbackModelId}, updated_by = ${actorId}, updated_at = NOW()
          WHERE agent_type = ${agentType}
        `;
      },
    };

    const skills: SkillRepository = {
      async listSkills(filter) {
        const conditions: string[] = ['1=1'];
        const args: any[] = [];
        if (filter.packageType) {
          args.push(filter.packageType);
          conditions.push(`package_type = $${args.length}`);
        }
        if (filter.packageCode) {
          args.push(filter.packageCode);
          conditions.push(`package_code = $${args.length}`);
        }
        if (filter.status) {
          args.push(filter.status);
          conditions.push(`status = $${args.length}`);
        }
        const whereSql = conditions.join(' AND ');
        const countRows = await q.unsafe<{ c: number }[]>(
          `SELECT COUNT(*)::int AS c FROM skill_package WHERE ${whereSql}`,
          args,
        );
        const limitIdx = args.length + 1;
        const offsetIdx = args.length + 2;
        const rows = await q.unsafe<Record<string, any>[]>(
          `SELECT * FROM skill_package WHERE ${whereSql} ORDER BY package_code ASC, created_at DESC LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
          [...args, filter.pageSize, (filter.page - 1) * filter.pageSize],
        );
        return { items: rows.map(mapSkillRow), total: Number(countRows[0]?.c ?? 0) };
      },

      async findSkillById(skillId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM skill_package WHERE id = ${skillId}`;
        return rows[0] ? mapSkillRow(rows[0]) : undefined;
      },

      async findSkillByCodeAndVersion(packageCode, version) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM skill_package WHERE package_code = ${packageCode} AND version = ${version}
        `;
        return rows[0] ? mapSkillRow(rows[0]) : undefined;
      },

      async findLatestPublishedByCode(packageCode) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM skill_package WHERE package_code = ${packageCode} AND status = 'PUBLISHED' ORDER BY published_at DESC NULLS LAST LIMIT 1
        `;
        return rows[0] ? mapSkillRow(rows[0]) : undefined;
      },

      async listPublishedByCode(packageCode) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM skill_package WHERE package_code = ${packageCode} AND status = 'PUBLISHED' ORDER BY published_at DESC NULLS LAST
        `;
        return rows.map(mapSkillRow);
      },

      async listPublishedRubricPackageCodes() {
        const rows = await q<{ package_code: string }[]>`
          SELECT DISTINCT package_code FROM skill_package WHERE status = 'PUBLISHED' AND package_type = 'SCORING_RUBRIC'
        `;
        return rows.map((r) => r.package_code);
      },

      async createSkill(input) {
        await q`
          INSERT INTO skill_package (id, package_code, package_type, name, version, status, revision, schema_json, sop_markdown, created_by)
          VALUES (${input.id}, ${input.packageCode}, ${input.packageType}, ${input.name}, ${input.version}, 'DRAFT', 1, ${q.json(input.schemaJson as any)}, ${input.sopMarkdown}, ${input.createdBy})
        `;
      },

      async updateDraftSkill(skillId, expectedRevision, patch) {
        await q`
          UPDATE skill_package
          SET name = ${patch.name},
              schema_json = ${q.json(patch.schemaJson as any)},
              sop_markdown = ${patch.sopMarkdown},
              change_summary = ${patch.changeSummary ?? null},
              revision = revision + 1,
              updated_at = NOW()
          WHERE id = ${skillId} AND revision = ${expectedRevision}
        `;
      },

      async publishSkill(skillId, actorId, changeSummary) {
        await q`
          UPDATE skill_package
          SET status = 'PUBLISHED', change_summary = ${changeSummary}, published_by = ${actorId}, published_at = NOW(), updated_at = NOW()
          WHERE id = ${skillId}
        `;
      },

      async archiveSkill(skillId) {
        await q`UPDATE skill_package SET status = 'ARCHIVED', updated_at = NOW() WHERE id = ${skillId}`;
      },
    };

    const processRepo: ProcessRepository = {
      async listStageDefinitions(includeInactive): Promise<StageDefinitionRow[]> {
        const rows = includeInactive
          ? await q<Record<string, any>[]>`SELECT * FROM stage_definition ORDER BY is_active DESC, sort_order ASC`
          : await q<Record<string, any>[]>`SELECT * FROM stage_definition WHERE is_active = true ORDER BY sort_order ASC`;
        return rows.map((s) => ({
          stageCode: s.stage_code,
          name: s.name,
          sortOrder: Number(s.sort_order),
          isActive: Boolean(s.is_active),
          revision: Number(s.revision ?? 1),
        }));
      },

      async listStageBindingsWithDisplayNames(): Promise<StageBindingWithName[]> {
        const rows = await q<Record<string, any>[]>`
          SELECT b.stage_code, b.package_code, b.sort_order,
                 (SELECT name FROM skill_package sp WHERE sp.package_code = b.package_code AND sp.status = 'PUBLISHED' ORDER BY sp.published_at DESC NULLS LAST LIMIT 1) AS display_name
          FROM stage_review_binding b
          ORDER BY b.sort_order ASC
        `;
        return rows.map((b) => ({
          stageCode: b.stage_code,
          packageCode: b.package_code,
          sortOrder: Number(b.sort_order),
          displayName: b.display_name ?? null,
        }));
      },

      async listUsedStageCodes() {
        const rows = await q<{ stage_code: string }[]>`SELECT DISTINCT stage_code FROM project_node`;
        return rows.map((r) => r.stage_code);
      },

      async replaceStageDefinitions(params) {
        await q`DELETE FROM stage_review_binding`;
        await q`UPDATE stage_definition SET sort_order = sort_order + 10000 WHERE is_active = true`;

        const incomingCodes = new Set(params.validated.map((v) => v.stageCode));
        for (const code of params.existingStageCodes) {
          if (!incomingCodes.has(code) && !params.usedStageCodes.has(code)) {
            await q`DELETE FROM stage_definition WHERE stage_code = ${code}`;
          }
        }

        for (const st of params.validated) {
          await q`
            INSERT INTO stage_definition (stage_code, name, sort_order, is_active, revision, updated_by, updated_at)
            VALUES (${st.stageCode}, ${st.name}, ${st.sortOrder}, ${st.isActive}, ${params.nextRevision}, ${params.actorId}, NOW())
            ON CONFLICT (stage_code) DO UPDATE SET
              name = EXCLUDED.name,
              sort_order = EXCLUDED.sort_order,
              is_active = EXCLUDED.is_active,
              revision = EXCLUDED.revision,
              updated_by = EXCLUDED.updated_by,
              updated_at = NOW()
          `;
          for (let idx = 0; idx < st.reviewPackageCodes.length; idx++) {
            await q`
              INSERT INTO stage_review_binding (stage_code, package_code, sort_order)
              VALUES (${st.stageCode}, ${st.reviewPackageCodes[idx]}, ${idx + 1})
            `;
          }
        }
      },

      async listProjectsWithMeta(): Promise<ProjectListRow[]> {
        const rows = await q<Record<string, any>[]>`
          SELECT p.*, pn.stage_name AS current_stage_name, pn.node_status AS current_node_status,
                 u.display_name AS owner_name
          FROM project p
          LEFT JOIN project_node pn ON pn.id = p.current_node_id
          LEFT JOIN sys_user u ON u.id = p.owner_id
          ORDER BY p.created_at DESC
        `;
        return rows.map((p) => ({
          project: mapProjectRow(p),
          ownerName: p.owner_name ?? null,
          currentStageName: p.current_stage_name ?? null,
          currentNodeStatus: p.current_node_status ?? null,
        }));
      },

      async listMemberProjectIds(userId) {
        const rows = await q<{ project_id: string }[]>`SELECT project_id FROM project_member WHERE user_id = ${userId}`;
        return rows.map((r) => r.project_id);
      },

      async listExpertAssignedProjectIds(userId) {
        const rows = await q<{ project_id: string }[]>`
          SELECT DISTINCT rt.project_id
          FROM review_round_expert rre
          JOIN review_round rr ON rr.id = rre.round_id
          JOIN review_task rt ON rt.id = rr.task_id
          WHERE rre.user_id = ${userId} AND rre.status = 'ASSIGNED'
        `;
        return rows.map((r) => r.project_id);
      },

      async findProjectByCode(projectCode) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM project WHERE project_code = ${projectCode}`;
        return rows[0] ? mapProjectRow(rows[0]) : undefined;
      },

      async findProjectById(projectId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM project WHERE id = ${projectId}`;
        return rows[0] ? mapProjectRow(rows[0]) : undefined;
      },

      async createProjectWithNodesAndTasks(input) {
        await q`
          INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, status, visibility_scope)
          VALUES (${input.projectId}, ${input.projectCode}, ${input.name}, ${input.description ?? null}, ${input.deptCode}, ${input.industryCode}, ${input.ownerId}, 'IN_PROGRESS', ${input.visibilityScope})
        `;

        const uniqueMembers = new Set<string>(input.memberIds);
        uniqueMembers.delete(input.ownerId);
        await q`
          INSERT INTO project_member (id, project_id, user_id, project_role)
          VALUES (${crypto.randomUUID()}, ${input.projectId}, ${input.ownerId}, 'OWNER')
        `;
        for (const mid of uniqueMembers) {
          await q`
            INSERT INTO project_member (id, project_id, user_id, project_role)
            VALUES (${crypto.randomUUID()}, ${input.projectId}, ${mid}, 'MEMBER')
            ON CONFLICT (project_id, user_id) DO NOTHING
          `;
        }

        let firstNodeId: string | null = null;
        for (let idx = 0; idx < input.stages.length; idx++) {
          const st = input.stages[idx];
          const nodeId = crypto.randomUUID();
          if (idx === 0) firstNodeId = nodeId;
          await q`
            INSERT INTO project_node (id, project_id, stage_code, stage_name, stage_order, node_status)
            VALUES (${nodeId}, ${input.projectId}, ${st.stageCode}, ${st.name}, ${idx + 1}, ${idx === 0 ? 'IN_PROGRESS' : 'NOT_STARTED'})
          `;

          const stageBindings = input.bindings.filter((b) => b.stageCode === st.stageCode);
          for (const b of stageBindings) {
            await q`
              INSERT INTO review_task (id, project_id, node_id, package_code, display_name, sort_order, status)
              VALUES (${crypto.randomUUID()}, ${input.projectId}, ${nodeId}, ${b.packageCode}, ${b.displayName ?? b.packageCode}, ${b.sortOrder}, 'NOT_STARTED')
            `;
          }
        }

        await q`UPDATE project SET current_node_id = ${firstNodeId} WHERE id = ${input.projectId}`;
        return { firstNodeId };
      },

      async getProjectMemberRole(projectId, userId) {
        const rows = await q<{ project_role: string }[]>`
          SELECT project_role FROM project_member WHERE project_id = ${projectId} AND user_id = ${userId}
        `;
        return rows[0]?.project_role;
      },

      async isExpertAssignedOnProject(projectId, userId) {
        const rows = await q`
          SELECT 1 FROM review_round_expert rre
          JOIN review_round rr ON rr.id = rre.round_id
          JOIN review_task rt ON rt.id = rr.task_id
          WHERE rt.project_id = ${projectId} AND rre.user_id = ${userId} AND rre.status = 'ASSIGNED' LIMIT 1
        `;
        return rows.length > 0;
      },

      async listProjectMembersWithUsers(projectId): Promise<ProjectMemberDetail[]> {
        const rows = await q<Record<string, any>[]>`
          SELECT pm.user_id, pm.project_role, u.username, u.display_name, u.dept_code, u.industry_code
          FROM project_member pm
          JOIN sys_user u ON u.id = pm.user_id
          WHERE pm.project_id = ${projectId}
          ORDER BY pm.project_role DESC, u.display_name ASC
        `;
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
        await q`DELETE FROM project_member WHERE project_id = ${projectId}`;
        for (const m of members) {
          await q`
            INSERT INTO project_member (id, project_id, user_id, project_role)
            VALUES (${crypto.randomUUID()}, ${projectId}, ${m.userId}, ${m.role})
            ON CONFLICT (project_id, user_id) DO NOTHING
          `;
        }
        await q`UPDATE project SET owner_id = ${primaryOwnerId}, updated_at = NOW() WHERE id = ${projectId}`;
      },

      async listProjectNodes(projectId) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM project_node WHERE project_id = ${projectId} ORDER BY stage_order ASC
        `;
        return rows.map(mapNodeRow);
      },

      async findNodeById(nodeId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM project_node WHERE id = ${nodeId}`;
        return rows[0] ? mapNodeRow(rows[0]) : undefined;
      },

      async countTasksByNode(nodeId) {
        const rows = await q<{ c: number }[]>`SELECT COUNT(*)::int AS c FROM review_task WHERE node_id = ${nodeId}`;
        return Number(rows[0]?.c ?? 0);
      },

      async markNodeInReviewAndTasksWaiting(nodeId, actorId) {
        await q`
          UPDATE project_node SET node_status = 'IN_REVIEW', submitted_by = ${actorId}, submitted_at = NOW(), updated_at = NOW()
          WHERE id = ${nodeId}
        `;
        await q`
          UPDATE review_task SET status = 'WAITING', updated_at = NOW()
          WHERE node_id = ${nodeId} AND status = 'NOT_STARTED'
        `;
      },

      async markNodeCompletedAndAdvance(params) {
        await q`
          UPDATE project_node
          SET node_status = 'COMPLETED', submitted_by = ${params.actorId}, submitted_at = NOW(), completed_at = NOW(), updated_at = NOW()
          WHERE id = ${params.nodeId}
        `;
        if (params.nextNodeId) {
          await q`UPDATE project_node SET node_status = 'IN_PROGRESS', updated_at = NOW() WHERE id = ${params.nextNodeId}`;
          await q`UPDATE project SET current_node_id = ${params.nextNodeId}, updated_at = NOW() WHERE id = ${params.projectId}`;
        } else {
          await q`UPDATE project SET status = 'COMPLETED', updated_at = NOW() WHERE id = ${params.projectId}`;
        }
      },

      async listTasksWithRoundMetaByProject(projectId): Promise<ReviewTaskWithRoundMeta[]> {
        const rows = await q<Record<string, any>[]>`
          SELECT rt.*, sp.schema_json AS locked_schema_json, sp.version AS locked_version,
                 rr.final_score AS latest_final_score, rr.is_passed AS latest_is_passed, rr.round_no AS latest_round_no,
                 (SELECT COUNT(*)::int FROM review_round r2 WHERE r2.task_id = rt.id AND r2.status = 'COMPLETED') AS used_rounds,
                 (SELECT r3.id FROM review_round r3 WHERE r3.task_id = rt.id AND r3.status = 'SCORING' LIMIT 1) AS active_round_id
          FROM review_task rt
          LEFT JOIN skill_package sp ON sp.id = rt.rubric_package_id
          LEFT JOIN review_round rr ON rr.id = rt.current_round_id
          WHERE rt.project_id = ${projectId}
          ORDER BY rt.sort_order ASC
        `;
        return rows.map((t) => ({
          ...mapTaskRow(t),
          lockedSchemaJson: t.locked_schema_json ? parseJsonSafe<ScoringRubricSchemaDTO>(t.locked_schema_json, {} as ScoringRubricSchemaDTO) : null,
          lockedVersion: t.locked_version ?? null,
          latestFinalScore: t.latest_final_score === null || t.latest_final_score === undefined ? null : Number(t.latest_final_score),
          latestIsPassed: t.latest_is_passed === null || t.latest_is_passed === undefined ? null : Boolean(t.latest_is_passed),
          latestRoundNo: t.latest_round_no === null || t.latest_round_no === undefined ? null : Number(t.latest_round_no),
          usedRounds: Number(t.used_rounds ?? 0),
          activeRoundId: t.active_round_id ?? null,
        }));
      },

      async listTaskStatusesByNode(nodeId) {
        const rows = await q<{ status: ReviewTaskStatus }[]>`SELECT status FROM review_task WHERE node_id = ${nodeId}`;
        return rows.map((r) => r.status);
      },

      async listTaskStatusesByProject(projectId) {
        const rows = await q<{ status: ReviewTaskStatus }[]>`SELECT status FROM review_task WHERE project_id = ${projectId}`;
        return rows.map((r) => r.status);
      },

      async applyNodeReaction(params) {
        await q`
          UPDATE project_node
          SET node_status = ${params.newNodeStatus},
              completed_at = CASE WHEN ${params.newNodeStatus} = 'COMPLETED' THEN NOW() ELSE NULL END,
              updated_at = NOW()
          WHERE id = ${params.nodeId}
        `;
        if (params.nextNodePatch) {
          await q`UPDATE project_node SET node_status = ${params.nextNodePatch.newStatus}, updated_at = NOW() WHERE id = ${params.nextNodePatch.nodeId}`;
        }
        await q`
          UPDATE project SET status = ${params.newProjectStatus}, current_node_id = ${params.newCurrentNodeId}, updated_at = NOW()
          WHERE id = ${params.projectId}
        `;
      },

      async getNodeStageName(nodeId) {
        const rows = await q<{ stage_name: string }[]>`SELECT stage_name FROM project_node WHERE id = ${nodeId}`;
        return rows[0]?.stage_name ?? '';
      },

      async getProjectMemberIds(projectId) {
        const rows = await q<{ user_id: string }[]>`SELECT user_id FROM project_member WHERE project_id = ${projectId}`;
        return rows.map((r) => r.user_id);
      },

      async listActiveBizAdminIds() {
        const rows = await q<{ id: string }[]>`
          SELECT id FROM sys_user WHERE platform_role = 'BIZ_ADMIN' AND status = 'ACTIVE'
        `;
        return rows.map((r) => r.id);
      },
    };

    const review: ReviewRepository = {
      async listExperts(includeNonExperts): Promise<ExpertListItem[]> {
        const rows = includeNonExperts
          ? await q<Record<string, any>[]>`
              SELECT u.*,
                     (SELECT COUNT(*)::int FROM review_round_expert rre
                      JOIN review_round rr ON rr.id = rre.round_id
                      WHERE rre.user_id = u.id AND rre.status = 'ASSIGNED' AND rr.status = 'SCORING') AS pending_count
              FROM sys_user u
              WHERE u.status = 'ACTIVE'
              ORDER BY u.is_expert DESC, u.display_name ASC
            `
          : await q<Record<string, any>[]>`
              SELECT u.*,
                     (SELECT COUNT(*)::int FROM review_round_expert rre
                      JOIN review_round rr ON rr.id = rre.round_id
                      WHERE rre.user_id = u.id AND rre.status = 'ASSIGNED' AND rr.status = 'SCORING') AS pending_count
              FROM sys_user u
              WHERE u.status = 'ACTIVE' AND u.is_expert = true
              ORDER BY u.is_expert DESC, u.display_name ASC
            `;
        return rows.map((u) => ({
          userId: u.id,
          username: u.username,
          displayName: u.display_name,
          deptCode: u.dept_code,
          industryCode: u.industry_code,
          isExpert: Boolean(u.is_expert),
          pendingCount: Number(u.pending_count ?? 0),
        }));
      },

      async updateExpertStatus(userId, isExpert) {
        await q`UPDATE sys_user SET is_expert = ${isExpert}, updated_at = NOW() WHERE id = ${userId}`;
      },

      async listExpertCandidates(projectIndustryCode): Promise<ExpertCandidateItem[]> {
        const rows = await q<Record<string, any>[]>`
          SELECT u.id, u.display_name, u.dept_code, u.industry_code,
                 (SELECT COUNT(*)::int FROM review_round_expert rre
                  JOIN review_round rr ON rr.id = rre.round_id
                  WHERE rre.user_id = u.id AND rre.status = 'ASSIGNED' AND rr.status = 'SCORING') AS pending_count
          FROM sys_user u
          WHERE u.is_expert = true AND u.status = 'ACTIVE' AND u.industry_code <> ${projectIndustryCode}
          ORDER BY pending_count ASC, u.display_name ASC
        `;
        return rows.map((r) => ({
          userId: r.id,
          displayName: r.display_name,
          deptCode: r.dept_code,
          industryCode: r.industry_code,
          pendingCount: Number(r.pending_count ?? 0),
        }));
      },

      async findTaskById(taskId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM review_task WHERE id = ${taskId}`;
        return rows[0] ? mapTaskRow(rows[0]) : undefined;
      },

      async findTaskWithContext(taskId): Promise<TaskWithContext | undefined> {
        const rows = await q<Record<string, any>[]>`
          SELECT rt.*, p.name AS project_name, p.project_code, p.industry_code AS project_industry_code,
                 pn.stage_name, pn.node_status
          FROM review_task rt
          JOIN project p ON p.id = rt.project_id
          JOIN project_node pn ON pn.id = rt.node_id
          WHERE rt.id = ${taskId}
        `;
        const row = rows[0];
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
          await q`UPDATE review_task SET status = ${status}, updated_at = NOW() WHERE id = ${taskId}`;
        } else {
          await q`UPDATE review_task SET status = ${status}, current_round_id = ${currentRoundId}, updated_at = NOW() WHERE id = ${taskId}`;
        }
      },

      async lockTaskRubricIfUnset(taskId, rubricPackageId) {
        await q`UPDATE review_task SET rubric_package_id = ${rubricPackageId} WHERE id = ${taskId} AND rubric_package_id IS NULL`;
      },

      async listRoundsByTask(taskId) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM review_round WHERE task_id = ${taskId} ORDER BY round_no ASC, created_at ASC
        `;
        return rows.map(mapRoundRow);
      },

      async findRoundById(roundId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM review_round WHERE id = ${roundId}`;
        return rows[0] ? mapRoundRow(rows[0]) : undefined;
      },

      async findRoundByIdForUpdate(roundId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM review_round WHERE id = ${roundId} FOR UPDATE`;
        return rows[0] ? mapRoundRow(rows[0]) : undefined;
      },

      async findRoundWithContext(roundId): Promise<RoundWithContext | undefined> {
        const rows = await q<Record<string, any>[]>`
          SELECT rr.*, rt.project_id, rt.node_id, rt.display_name AS task_title,
                 p.project_code, p.name AS project_name, p.industry_code AS project_industry_code,
                 pn.stage_name, sp.name AS rubric_name, sp.version AS rubric_version
          FROM review_round rr
          JOIN review_task rt ON rt.id = rr.task_id
          JOIN project p ON p.id = rt.project_id
          JOIN project_node pn ON pn.id = rt.node_id
          JOIN skill_package sp ON sp.id = rr.rubric_package_id
          WHERE rr.id = ${roundId}
        `;
        const row = rows[0];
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
        const rows = await q<{ id: string }[]>`
          SELECT id FROM review_round WHERE task_id = ${taskId} AND status = 'COMPLETED' AND id <> ${excludeRoundId}
          ORDER BY round_no DESC LIMIT 1
        `;
        return rows[0]?.id;
      },

      async createRoundWithExpertsAndArtifacts(input) {
        await q`
          INSERT INTO review_round (id, task_id, round_no, rubric_package_id, score_cap, pass_score, status, created_by)
          VALUES (${input.roundId}, ${input.taskId}, ${input.roundNo}, ${input.rubricPackageId}, ${input.scoreCap}, ${input.passScore}, 'SCORING', ${input.createdBy})
        `;
        for (const eid of input.expertIds) {
          await q`
            INSERT INTO review_round_expert (id, round_id, user_id, assign_mode, status, assigned_by)
            VALUES (${crypto.randomUUID()}, ${input.roundId}, ${eid}, ${input.assignMode}, 'ASSIGNED', ${input.createdBy})
          `;
        }
        for (const aid of input.artifactIds) {
          await q`
            INSERT INTO review_round_artifact (round_id, artifact_id) VALUES (${input.roundId}, ${aid})
          `;
        }
        await q`UPDATE review_task SET status = 'IN_REVIEW', updated_at = NOW() WHERE id = ${input.taskId}`;
      },

      async listRoundArtifacts(roundId): Promise<RoundArtifactItem[]> {
        const rows = await q<Record<string, any>[]>`
          SELECT a.id AS "artifactId", a.file_name AS "fileName", a.file_ext AS "fileExt",
                 a.file_size_bytes AS "fileSizeBytes", a.created_at AS "createdAt"
          FROM review_round_artifact ra
          JOIN artifact a ON a.id = ra.artifact_id
          WHERE ra.round_id = ${roundId}
          ORDER BY a.created_at ASC
        `;
        return rows.map((r) => ({
          artifactId: r.artifactId,
          fileName: r.fileName,
          fileExt: r.fileExt,
          fileSizeBytes: Number(r.fileSizeBytes),
          createdAt: toIsoStringRequired(r.createdAt),
        }));
      },

      async listRoundAssignments(roundId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM review_round_expert WHERE round_id = ${roundId}`;
        return rows.map(mapAssignmentRow);
      },

      async listRoundAssignmentsWithProgress(roundId): Promise<RoundAssignmentProgressRow[]> {
        const rows = await q<Record<string, any>[]>`
          SELECT rre.*, u.display_name, u.username, u.dept_code, u.industry_code,
                 rs.id AS submission_id, rs.status AS submission_status, rs.return_count, rs.last_return_reason, rs.submitted_at
          FROM review_round_expert rre
          JOIN sys_user u ON u.id = rre.user_id
          LEFT JOIN review_submission rs
            ON rs.round_id = rre.round_id AND rs.reviewer_type = 'HUMAN' AND rs.reviewer_id = rre.user_id AND rs.status <> 'DISCARDED'
          WHERE rre.round_id = ${roundId}
          ORDER BY rre.status ASC, rre.assigned_at ASC
        `;
        return rows.map((a) => ({
          assignmentId: a.id,
          userId: a.user_id,
          username: a.username,
          displayName: a.display_name,
          deptCode: a.dept_code,
          industryCode: a.industry_code,
          assignMode: a.assign_mode,
          assignStatus: a.status,
          replaceReason: a.replace_reason ?? null,
          submissionId: a.submission_id ?? null,
          submissionStatus: a.submission_status ?? null,
          returnCount: Number(a.return_count ?? 0),
          lastReturnReason: a.last_return_reason ?? null,
          submittedAt: toIsoString(a.submitted_at),
        }));
      },

      async findActiveAssignment(roundId, userId) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM review_round_expert WHERE round_id = ${roundId} AND user_id = ${userId} AND status = 'ASSIGNED'
        `;
        return rows[0] ? mapAssignmentRow(rows[0]) : undefined;
      },

      async listRoundExpertUserIds(roundId) {
        const rows = await q<{ user_id: string }[]>`SELECT user_id FROM review_round_expert WHERE round_id = ${roundId}`;
        return rows.map((r) => r.user_id);
      },

      async listActiveRoundExpertUserIds(roundId) {
        const rows = await q<{ user_id: string }[]>`
          SELECT user_id FROM review_round_expert WHERE round_id = ${roundId} AND status = 'ASSIGNED'
        `;
        return rows.map((r) => r.user_id);
      },

      async markExpertReplacedAndAssignReplacement(params) {
        await q`
          UPDATE review_round_expert
          SET status = 'REPLACED', replaced_by_user_id = ${params.newUserId}, replace_reason = ${params.reason}
          WHERE id = ${params.oldAssignmentId}
        `;
        if (params.discardSubmissionId) {
          await q`UPDATE review_submission SET status = 'DISCARDED', updated_at = NOW() WHERE id = ${params.discardSubmissionId}`;
        }
        await q`
          INSERT INTO review_round_expert (id, round_id, user_id, assign_mode, status, assigned_by)
          VALUES (${crypto.randomUUID()}, ${params.roundId}, ${params.newUserId}, 'REPLACEMENT', 'ASSIGNED', ${params.actorId})
        `;
      },

      async listRoundSubmissions(roundId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM review_submission WHERE round_id = ${roundId}`;
        return rows.map(mapSubmissionRow);
      },

      async listSubmittedHumanSubmissionsWithUsers(roundId): Promise<SubmittedHumanExpertRow[]> {
        const rows = await q<Record<string, any>[]>`
          SELECT rs.*, u.display_name, u.dept_code, u.industry_code
          FROM review_submission rs
          JOIN sys_user u ON u.id = rs.reviewer_id
          WHERE rs.round_id = ${roundId} AND rs.reviewer_type = 'HUMAN' AND rs.status = 'SUBMITTED'
          ORDER BY rs.submitted_at ASC
        `;
        return rows.map((s) => ({
          submissionId: s.id,
          userId: s.reviewer_id,
          displayName: s.display_name,
          deptCode: s.dept_code,
          industryCode: s.industry_code,
          totalScore: Number(s.total_score),
          overallComment: s.overall_comment ?? '',
          scores: parseJsonSafe<SubmissionScoresDTO>(s.scores_json, { dimensions: [] }),
          submittedAt: toIsoStringRequired(s.submitted_at),
        }));
      },

      async findSubmissionByIdAndRound(submissionId, roundId) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM review_submission WHERE id = ${submissionId} AND round_id = ${roundId}
        `;
        return rows[0] ? mapSubmissionRow(rows[0]) : undefined;
      },

      async findActiveHumanSubmission(roundId, userId) {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM review_submission
          WHERE round_id = ${roundId} AND reviewer_type = 'HUMAN' AND reviewer_id = ${userId} AND status <> 'DISCARDED'
        `;
        return rows[0] ? mapSubmissionRow(rows[0]) : undefined;
      },

      async createDraftSubmission(input) {
        await q`
          INSERT INTO review_submission (id, round_id, reviewer_type, reviewer_id, status, scores_json, overall_comment)
          VALUES (${input.id}, ${input.roundId}, 'HUMAN', ${input.reviewerId}, 'DRAFT', ${q.json(input.scoresJson as any)}, '')
        `;
      },

      async updateDraftSubmission(submissionId, scoresJson, totalScore, overallComment) {
        await q`
          UPDATE review_submission
          SET scores_json = ${q.json(scoresJson as any)}, total_score = ${totalScore}, overall_comment = ${overallComment}, updated_at = NOW()
          WHERE id = ${submissionId}
        `;
      },

      async upsertSubmittedSubmissionAndItems(params) {
        if (params.isUpdate) {
          await q`
            UPDATE review_submission
            SET status = 'SUBMITTED', scores_json = ${q.json(params.scoresJson as any)}, total_score = ${params.totalScore},
                overall_comment = ${params.overallComment}, submitted_at = NOW(), updated_at = NOW()
            WHERE id = ${params.submissionId}
          `;
        } else {
          await q`
            INSERT INTO review_submission (id, round_id, reviewer_type, reviewer_id, status, scores_json, total_score, overall_comment, submitted_at)
            VALUES (${params.submissionId}, ${params.roundId}, 'HUMAN', ${params.reviewerId}, 'SUBMITTED', ${q.json(params.scoresJson as any)}, ${params.totalScore}, ${params.overallComment}, NOW())
          `;
        }

        await q`DELETE FROM review_score_item WHERE submission_id = ${params.submissionId}`;
        for (const it of params.items) {
          await q`
            INSERT INTO review_score_item (submission_id, round_id, project_id, rubric_package_id, reviewer_type, dimension_id, item_id, category_tag, score, max_score, item_comment)
            VALUES (${params.submissionId}, ${params.roundId}, ${params.projectId}, ${params.rubricPackageId}, 'HUMAN', ${it.dimensionId}, ${it.itemId}, ${it.categoryTag ?? null}, ${it.score}, ${it.maxScore}, ${it.itemComment})
          `;
        }
      },

      async returnSubmissionToDraft(submissionId, reason) {
        await q`
          UPDATE review_submission
          SET status = 'DRAFT', submitted_at = NULL, return_count = return_count + 1, last_return_reason = ${reason}, updated_at = NOW()
          WHERE id = ${submissionId}
        `;
        await q`DELETE FROM review_score_item WHERE submission_id = ${submissionId}`;
      },

      async countAssignedExperts(roundId) {
        const rows = await q<{ c: number }[]>`
          SELECT COUNT(*)::int AS c FROM review_round_expert WHERE round_id = ${roundId} AND status = 'ASSIGNED'
        `;
        return Number(rows[0]?.c ?? 0);
      },

      async countSubmittedHumanSubmissions(roundId) {
        const rows = await q<{ c: number }[]>`
          SELECT COUNT(*)::int AS c FROM review_submission WHERE round_id = ${roundId} AND reviewer_type = 'HUMAN' AND status = 'SUBMITTED'
        `;
        return Number(rows[0]?.c ?? 0);
      },

      async completeRound(roundId, params) {
        const rows = await q<{ id: string }[]>`
          UPDATE review_round
          SET status = 'COMPLETED', submitted_expert_count = ${params.submittedExpertCount},
              avg_score = ${params.avgScore}, final_score = ${params.finalScore},
              is_capped = ${params.isCapped}, is_passed = ${params.isPassed},
              summary_comment = ${params.summaryComment}, completed_by = ${params.completedBy},
              completed_at = NOW(), updated_at = NOW()
          WHERE id = ${roundId} AND status = 'SCORING'
          RETURNING id
        `;
        if (rows.length === 0) {
          throw new DomainError('INVALID_STATE_TRANSITION', '只有打分中的评审才能执行出分');
        }
      },

      async voidRound(roundId, actorId, reason) {
        const rows = await q<{ id: string }[]>`
          UPDATE review_round
          SET status = 'VOIDED', void_reason = ${reason}, voided_by = ${actorId}, voided_at = NOW(), updated_at = NOW()
          WHERE id = ${roundId} AND status = 'COMPLETED'
          RETURNING id
        `;
        if (rows.length === 0) {
          throw new DomainError('INVALID_STATE_TRANSITION', '只能撤回处于「已出分」状态的评审');
        }
      },

      async listMyScoringRounds(userId): Promise<MyScoringRoundTodo[]> {
        const rows = await q<Record<string, any>[]>`
          SELECT rr.id AS "roundId", rr.round_no AS "roundNo", rr.score_cap AS "scoreCap",
                 rt.display_name AS "taskTitle", p.id AS "projectId", p.name AS "projectName", p.project_code AS "projectCode",
                 pn.stage_name AS "stageName",
                 COALESCE(rs.status, 'NOT_STARTED') AS "submissionStatus", rs.last_return_reason AS "lastReturnReason"
          FROM review_round_expert rre
          JOIN review_round rr ON rr.id = rre.round_id
          JOIN review_task rt ON rt.id = rr.task_id
          JOIN project p ON p.id = rt.project_id
          JOIN project_node pn ON pn.id = rt.node_id
          LEFT JOIN review_submission rs
            ON rs.round_id = rr.id AND rs.reviewer_type = 'HUMAN' AND rs.reviewer_id = rre.user_id AND rs.status <> 'DISCARDED'
          WHERE rre.user_id = ${userId} AND rre.status = 'ASSIGNED' AND rr.status = 'SCORING'
          ORDER BY rr.created_at DESC
        `;
        return rows.map((r) => ({
          roundId: r.roundId,
          roundNo: Number(r.roundNo),
          scoreCap: Number(r.scoreCap),
          taskTitle: r.taskTitle,
          projectId: r.projectId,
          projectName: r.projectName,
          projectCode: r.projectCode,
          stageName: r.stageName,
          submissionStatus: r.submissionStatus,
          lastReturnReason: r.lastReturnReason ?? null,
        }));
      },

      async listWaitingTasksForAdmin(): Promise<WaitingTaskTodo[]> {
        const rows = await q<WaitingTaskTodo[]>`
          SELECT rt.id AS "taskId", rt.display_name AS "taskTitle", p.id AS "projectId",
                 p.name AS "projectName", p.project_code AS "projectCode", pn.stage_name AS "stageName"
          FROM review_task rt
          JOIN project p ON p.id = rt.project_id
          JOIN project_node pn ON pn.id = rt.node_id
          WHERE rt.status = 'WAITING' AND p.status = 'IN_PROGRESS'
          ORDER BY rt.updated_at DESC
        `;
        return rows;
      },

      async listScoringRoundsWithCounts(): Promise<ScoringRoundAdminTodo[]> {
        const rows = await q<Record<string, any>[]>`
          SELECT rr.id AS "roundId", rr.round_no AS "roundNo", rt.display_name AS "taskTitle",
                 p.id AS "projectId", p.name AS "projectName", pn.stage_name AS "stageName",
                 (SELECT COUNT(*)::int FROM review_round_expert rre WHERE rre.round_id = rr.id AND rre.status = 'ASSIGNED') AS expert_total,
                 (SELECT COUNT(*)::int FROM review_submission rs WHERE rs.round_id = rr.id AND rs.reviewer_type = 'HUMAN' AND rs.status = 'SUBMITTED') AS expert_submitted
          FROM review_round rr
          JOIN review_task rt ON rt.id = rr.task_id
          JOIN project p ON p.id = rt.project_id
          JOIN project_node pn ON pn.id = rt.node_id
          WHERE rr.status = 'SCORING'
        `;
        return rows.map((r) => ({
          roundId: r.roundId,
          roundNo: Number(r.roundNo),
          taskTitle: r.taskTitle,
          projectId: r.projectId,
          projectName: r.projectName,
          stageName: r.stageName,
          expertTotal: Number(r.expert_total ?? 0),
          expertSubmitted: Number(r.expert_submitted ?? 0),
        }));
      },
    };

    const artifacts: ArtifactRepository = {
      async countArtifactsByProject(projectId) {
        const rows = await q<{ c: number }[]>`SELECT COUNT(*)::int AS c FROM artifact WHERE project_id = ${projectId}`;
        return Number(rows[0]?.c ?? 0);
      },

      async listProjectArtifactIds(projectId) {
        const rows = await q<{ id: string }[]>`SELECT id FROM artifact WHERE project_id = ${projectId}`;
        return rows.map((r) => r.id);
      },

      async listArtifactsByProjectWithUsage(projectId): Promise<ProjectArtifactSummary[]> {
        const rows = await q<Record<string, any>[]>`
          SELECT a.*, u.display_name AS uploader_name,
                 EXISTS (SELECT 1 FROM review_round_artifact ra WHERE ra.artifact_id = a.id) AS is_used_in_round
          FROM artifact a
          JOIN sys_user u ON u.id = a.uploaded_by
          WHERE a.project_id = ${projectId}
          ORDER BY a.created_at DESC
        `;
        return rows.map((a) => ({
          artifactId: a.id,
          fileName: a.file_name,
          fileExt: a.file_ext,
          fileSizeBytes: Number(a.file_size_bytes),
          uploadedBy: a.uploaded_by,
          uploaderName: a.uploader_name,
          isUsedInRound: Boolean(a.is_used_in_round),
          createdAt: toIsoStringRequired(a.created_at),
        }));
      },

      async createArtifact(input) {
        await q`
          INSERT INTO artifact (id, project_id, file_name, file_ext, mime_type, file_size_bytes, file_hash, storage_uri, uploaded_by)
          VALUES (${input.id}, ${input.projectId}, ${input.fileName}, ${input.fileExt}, ${input.mimeType}, ${input.fileSizeBytes}, ${input.fileHash}, ${input.storageUri}, ${input.uploadedBy})
        `;
      },

      async findArtifactById(artifactId): Promise<ArtifactRecord | undefined> {
        const rows = await q<Record<string, any>[]>`SELECT * FROM artifact WHERE id = ${artifactId}`;
        const row = rows[0];
        if (!row) return undefined;
        return {
          id: row.id,
          projectId: row.project_id,
          fileName: row.file_name,
          fileExt: row.file_ext,
          mimeType: row.mime_type,
          fileSizeBytes: Number(row.file_size_bytes),
          fileHash: row.file_hash,
          storageUri: row.storage_uri,
          uploadedBy: row.uploaded_by,
          createdAt: toIsoStringRequired(row.created_at),
        };
      },

      async isExpertAssignedOnArtifact(artifactId, userId) {
        const rows = await q`
          SELECT 1 FROM review_round_artifact ra
          JOIN review_round_expert rre ON rre.round_id = ra.round_id
          WHERE ra.artifact_id = ${artifactId} AND rre.user_id = ${userId} AND rre.status = 'ASSIGNED' LIMIT 1
        `;
        return rows.length > 0;
      },

      async listOrphanArtifactsOlderThanDays(days) {
        const safeDays = Math.max(1, Math.floor(days));
        const rows = await q<Array<{ id: string; file_hash: string; storage_uri: string; file_name: string }>>`
          SELECT a.id, a.file_hash, a.storage_uri, a.file_name
          FROM artifact a
          WHERE a.created_at < NOW() - (${safeDays} * INTERVAL '1 day')
            AND NOT EXISTS (SELECT 1 FROM review_round_artifact ra WHERE ra.artifact_id = a.id)
        `;
        return rows.map((r) => ({
          id: r.id,
          fileHash: r.file_hash,
          storageUri: r.storage_uri,
          fileName: r.file_name,
        }));
      },

      async deleteArtifactById(artifactId) {
        await q`DELETE FROM artifact WHERE id = ${artifactId}`;
      },

      async countArtifactsByFileHash(fileHash) {
        const rows = await q<{ cnt: number }[]>`SELECT COUNT(*)::int AS cnt FROM artifact WHERE file_hash = ${fileHash}`;
        return Number(rows[0]?.cnt ?? 0);
      },
    };

    const jobs: JobOutboxRepository = {
      async enqueueJob(jobType, payload, createdBy) {
        const rows = await q<{ id: number }[]>`
          INSERT INTO async_job (job_type, payload_json, created_by)
          VALUES (${jobType}, ${q.json(payload as any)}, ${createdBy})
          RETURNING id
        `;
        return Number(rows[0].id);
      },

      async findJobById(jobId) {
        const rows = await q<Record<string, any>[]>`SELECT * FROM async_job WHERE id = ${jobId}`;
        return rows[0] ? mapJobRow(rows[0]) : undefined;
      },

      async recoverZombieJobs(timeoutMinutes) {
        const safeMins = Math.max(1, Math.floor(timeoutMinutes));
        await q`
          UPDATE async_job
          SET status = 'PENDING', locked_at = NULL, locked_by = NULL, heartbeat_at = NULL, updated_at = NOW()
          WHERE status = 'RUNNING'
            AND heartbeat_at IS NOT NULL
            AND heartbeat_at < NOW() - (${safeMins} * INTERVAL '1 minute')
            AND attempts < max_attempts
        `;
        await q`
          UPDATE async_job
          SET status = 'FAILED', last_error = '任务心跳超时被回收', updated_at = NOW()
          WHERE status = 'RUNNING'
            AND heartbeat_at IS NOT NULL
            AND heartbeat_at < NOW() - (${safeMins} * INTERVAL '1 minute')
            AND attempts >= max_attempts
        `;
      },

      async claimNextPendingJob(workerId) {
        // DOC-04 §6.2 concurrency-safe dequeue with FOR UPDATE SKIP LOCKED
        const rows = await q<Record<string, any>[]>`
          WITH next_job AS (
            SELECT id
            FROM async_job
            WHERE status = 'PENDING' AND run_after <= NOW()
            ORDER BY id ASC
            FOR UPDATE SKIP LOCKED
            LIMIT 1
          )
          UPDATE async_job j
          SET status = 'RUNNING',
              attempts = j.attempts + 1,
              locked_at = NOW(),
              locked_by = ${workerId},
              heartbeat_at = NOW(),
              updated_at = NOW()
          FROM next_job
          WHERE j.id = next_job.id
          RETURNING j.*
        `;
        return rows[0] ? mapJobRow(rows[0]) : undefined;
      },

      async markJobSucceeded(jobId, result) {
        await q`
          UPDATE async_job SET status = 'SUCCEEDED', result_json = ${q.json(result as any)}, updated_at = NOW() WHERE id = ${jobId}
        `;
      },

      async markJobFailedOrRetry(jobId, retryable, errorMsg) {
        await q`
          UPDATE async_job
          SET status = ${retryable ? 'PENDING' : 'FAILED'}, last_error = ${errorMsg}, locked_at = NULL, locked_by = NULL, updated_at = NOW()
          WHERE id = ${jobId}
        `;
      },

      async fetchUnprocessedOutboxEvents(limit): Promise<OutboxEventRow[]> {
        const rows = await q<Record<string, any>[]>`
          SELECT * FROM domain_event_outbox WHERE processed_at IS NULL ORDER BY id ASC LIMIT ${limit}
        `;
        return rows.map((r) => ({
          id: Number(r.id),
          eventType: r.event_type,
          aggregateType: r.aggregate_type,
          aggregateId: r.aggregate_id,
          payloadJson: jsonValueToSqliteText(r.payload_json, '{}'),
        }));
      },

      async markOutboxProcessed(eventId) {
        await q`UPDATE domain_event_outbox SET processed_at = NOW() WHERE id = ${eventId}`;
      },

      async markOutboxAttemptFailed(eventId, errorMsg) {
        await q`UPDATE domain_event_outbox SET attempts = attempts + 1, last_error = ${errorMsg} WHERE id = ${eventId}`;
      },

      async insertNotification(input) {
        await q`
          INSERT INTO sys_notification (id, recipient_id, category, title, content, target_url, ref_entity_id)
          VALUES (${input.id}, ${input.recipientId}, ${input.category}, ${input.title}, ${input.content}, ${input.targetUrl}, ${input.refEntityId ?? null})
        `;
      },

      async listNotifications(recipientId, isReadFilter, page, pageSize) {
        const conditions: string[] = ['recipient_id = $1'];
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
          [...args, pageSize, (page - 1) * pageSize],
        );
        const items: NotificationRecord[] = rows.map((n) => ({
          id: n.id,
          category: n.category,
          title: n.title,
          content: n.content ?? null,
          targetUrl: n.target_url ?? null,
          refEntityId: n.ref_entity_id ?? null,
          isRead: Boolean(n.is_read),
          createdAt: toIsoStringRequired(n.created_at),
        }));
        return { items, total: Number(countRows[0]?.c ?? 0) };
      },

      async countUnreadNotifications(recipientId) {
        const rows = await q<{ cnt: number }[]>`
          SELECT COUNT(*)::int AS cnt FROM sys_notification WHERE recipient_id = ${recipientId} AND is_read = false
        `;
        return Number(rows[0]?.cnt ?? 0);
      },

      async findNotificationRecipient(notificationId) {
        const rows = await q<{ recipient_id: string }[]>`SELECT recipient_id FROM sys_notification WHERE id = ${notificationId}`;
        return rows[0]?.recipient_id;
      },

      async markNotificationRead(notificationId) {
        await q`UPDATE sys_notification SET is_read = true WHERE id = ${notificationId}`;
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

      async enqueueOutboxEvent(input) {
        await q`
          INSERT INTO domain_event_outbox (event_type, aggregate_type, aggregate_id, payload_json)
          VALUES (${input.eventType}, ${input.aggregateType}, ${input.aggregateId}, ${q.json(input.payload as any)})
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
              latency_ms = ${patch.latencyMs}
          WHERE id = ${traceRecordId}
        `;
      },
    };

    return {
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
  };

  const maintenance: DatabaseMaintenancePort = {
    driver: 'postgres',
    storageEngineLabel: 'PostgreSQL 17 · Local Content-Addressed Storage',
    backupFileExtension: '.dump',

    async backupDatabaseSnapshot(backupFilePath) {
      // Custom-format logical dump per DOC-04 §6.3 without shell interpolation
      await execFileAsync('pg_dump', ['-Fc', '-f', backupFilePath, databaseUrl], { timeout: 120_000 });
    },

    async isBackupClientAligned() {
      try {
        const [{ stdout }, verRows] = await Promise.all([
          execFileAsync('pg_dump', ['--version'], { timeout: 5_000 }),
          sql<{ server_version_num: string }[]>`SHOW server_version_num`,
        ]);
        const clientMajor = parsePgDumpMajorVersion(stdout);
        const serverMajor = parseServerMajorVersionNum(verRows[0]?.server_version_num ?? '');
        if (!clientMajor || !serverMajor) return false;
        return clientMajor === serverMajor;
      } catch {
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
