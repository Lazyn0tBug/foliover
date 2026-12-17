import type { Sql } from 'postgres';
import { readJsonbColumn } from '../json-column.ts';
import { toIsoStringRequired } from '../../../../db/src/pg/converters.ts';
import type { PlatformRole } from '../../../../domain/src/common/types.ts';
import type {
  AdminRepository,
  AuditLogItemRecord,
  ConfigItemRecord,
  DictItemRecord,
  ExpertListItem,
} from '../../../../domain/src/ports/repositories.ts';
import { mapUserRow, mapModelRow } from './row-mappers.ts';

/** 系统参数、字典、用户与专家、审计日志查询、模型配置的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createAdminRepositories(q: Sql): { admin: AdminRepository } {
  const admin: AdminRepository = {
    async getConfigValue<T>(key: string, fallback: T): Promise<T> {
      const rows = await q<
        { config_value: unknown }[]
      >`SELECT config_value FROM sys_config WHERE config_key = ${key}`;
      if (!rows[0]) return fallback;
      return readJsonbColumn<T>(rows[0].config_value, fallback);
    },

    async listConfigs(): Promise<ConfigItemRecord[]> {
      const rows = await q<Record<string, any>[]>`SELECT * FROM sys_config ORDER BY config_key ASC`;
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
      const rows = await q<{ id: string }[]>`SELECT id FROM sys_user WHERE username = ${username}`;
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

  return { admin };
}
