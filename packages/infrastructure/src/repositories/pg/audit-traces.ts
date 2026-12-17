import type { Sql } from 'postgres';
import type {
  AgentTraceRepository,
  AuditRepository,
} from '../../../../domain/src/ports/repositories.ts';

/** 审计日志写入与 AI 执行记录的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createAuditTraceRepositories(q: Sql): {
  audit: AuditRepository;
  traces: AgentTraceRepository;
} {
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

  return { audit, traces };
}
