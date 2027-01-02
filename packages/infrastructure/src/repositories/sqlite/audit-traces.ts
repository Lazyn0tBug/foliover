import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { AgentTraceRepository } from '../../../../domain/src/ports/agent-traces.ts';
import type {
  AuditFactPayload,
  AuditLogItemRecord,
  AuditRepository,
} from '../../../../domain/src/ports/audit.ts';
import { recordAuditLog } from '../../audit.ts';
import { IN_CHUNK_SIZE } from './select-by-ids.ts';
import { sqliteTimeToIso } from '../../../../db/src/pg/converters.ts';
import { parseJsonColumn } from '../json-column.ts';

/** 审计日志写入、查询与 AI 执行记录的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createAuditTraceRepositories(db: DbClient): {
  audit: AuditRepository;
  traces: AgentTraceRepository;
} {
  const audit: AuditRepository = {
    async recordAuditLog(entry) {
      return recordAuditLog(db, entry);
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
      if (filter.projectSetId) {
        conditions.push(`a.project_set_id = ?`);
        args.push(filter.projectSetId);
      }
      if (filter.projectId) {
        conditions.push(`a.project_id = ?`);
        args.push(filter.projectId);
      }
      if (filter.projectIds !== undefined) {
        if (filter.projectIds.length === 0) {
          return { items: [], total: 0 };
        }
        const placeholders = filter.projectIds.map(() => '?').join(', ');
        conditions.push(`a.project_id IN (${placeholders})`);
        args.push(...filter.projectIds);
      }
      if (filter.beforeId !== undefined) {
        conditions.push(`a.id < ?`);
        args.push(filter.beforeId);
      }
      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const total = filter.skipCount
        ? 0
        : (
            db
              .prepare(`SELECT COUNT(*) AS c FROM business_audit_log a ${whereSql}`)
              .get(...args) as { c: number }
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
          ontologyAction: r.ontology_action ?? null,
          objectType: r.object_type ?? null,
          projectSetId: r.project_set_id ?? null,
          projectId: r.project_id ?? null,
          taskId: r.task_id ?? null,
          reason: r.reason ?? null,
          diffSnapshot: parseJsonColumn<Record<string, unknown>>(
            'diff_snapshot',
            r.diff_snapshot,
            {},
          ),
          fact: parseJsonColumn<AuditFactPayload>('fact_json', r.fact_json, {}),
          clientIp: r.client_ip ?? null,
          createdAt: sqliteTimeToIso(r.created_at),
        })),
        total,
      };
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

  return { audit, traces };
}
