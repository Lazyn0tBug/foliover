import type { DbClient } from '../../../../db/src/schema.ts';
import type {
  AgentTraceRepository,
  AuditRepository,
} from '../../../../domain/src/ports/repositories.ts';
import { recordAuditLog } from '../../audit.ts';
import { IN_CHUNK_SIZE } from './select-by-ids.ts';

/** 审计日志写入与 AI 执行记录的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createAuditTraceRepositories(db: DbClient): {
  audit: AuditRepository;
  traces: AgentTraceRepository;
} {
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

  return { audit, traces };
}
