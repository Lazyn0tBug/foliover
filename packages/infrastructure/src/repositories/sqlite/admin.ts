import type { DbClient } from '../../../../db/src/schema.ts';
import { sqliteTimeToIso } from '../../../../db/src/pg/converters.ts';
import type { PlatformRole } from '../../../../domain/src/common/types.ts';
import type {
  AdminRepository,
  AuditLogItemRecord,
  ConfigItemRecord,
  DictItemRecord,
  ExpertListItem,
} from '../../../../domain/src/ports/repositories.ts';
import { parseJsonColumn } from '../json-column.ts';
import { mapUserRow, mapModelRow } from './row-mappers.ts';
import { selectByIds } from './select-by-ids.ts';

/** 系统参数、字典、用户与专家、审计日志查询、模型配置的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createAdminRepositories(db: DbClient): { admin: AdminRepository } {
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

  return { admin };
}
