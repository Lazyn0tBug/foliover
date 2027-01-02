import type { Sql } from 'postgres';
import type { AgentTraceRepository } from '../../../../domain/src/ports/agent-traces.ts';
import type {
  AuditFactPayload,
  AuditLogItemRecord,
  AuditRepository,
} from '../../../../domain/src/ports/audit.ts';
import { extractAuditCoordinates } from '../../audit.ts';
import { readJsonbColumn } from '../json-column.ts';
import { toIsoStringRequired } from '../../../../db/src/pg/converters.ts';

/** 审计日志写入、查询与 AI 执行记录的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createAuditTraceRepositories(q: Sql): {
  audit: AuditRepository;
  traces: AgentTraceRepository;
} {
  const audit: AuditRepository = {
    async recordAuditLog(entry) {
      const ctx = extractAuditCoordinates(entry);
      const inserted = await q<Array<{ id: string | number }>>`
        INSERT INTO business_audit_log
          (trace_id, actor_id, actor_role, action, target_type, target_id, ontology_action, object_type, project_set_id, project_id, task_id, reason, diff_snapshot, fact_json, client_ip)
        VALUES (${entry.traceId}, ${entry.actorId ?? null}, ${entry.actorRole}, ${entry.action}, ${entry.targetType}, ${entry.targetId}, ${entry.ontologyAction ?? null}, ${entry.objectType ?? null}, ${ctx.projectSetId}, ${ctx.projectId}, ${ctx.taskId}, ${entry.reason ?? null}, ${q.json((entry.diffSnapshot ?? {}) as any)}, ${q.json((entry.fact ?? {}) as any)}, ${entry.clientIp ?? null})
        RETURNING id
      `;
      return Number(inserted[0]?.id ?? 0);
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
      if (filter.projectSetId) {
        args.push(filter.projectSetId);
        conditions.push(`a.project_set_id = $${args.length}`);
      }
      if (filter.projectId) {
        args.push(filter.projectId);
        conditions.push(`a.project_id = $${args.length}`);
      }
      if (filter.projectIds !== undefined) {
        if (filter.projectIds.length === 0) {
          return { items: [], total: 0 };
        }
        args.push([...filter.projectIds]);
        conditions.push(`a.project_id = ANY($${args.length}::text[])`);
      }
      if (filter.beforeId !== undefined) {
        args.push(filter.beforeId);
        conditions.push(`a.id < $${args.length}`);
      }
      const whereSql = conditions.join(' AND ');
      const total = filter.skipCount
        ? 0
        : Number(
            (
              await q.unsafe<{ c: number }[]>(
                `SELECT COUNT(*)::int AS c FROM business_audit_log a WHERE ${whereSql}`,
                args,
              )
            )[0]?.c ?? 0,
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
          ontologyAction: r.ontology_action ?? null,
          objectType: r.object_type ?? null,
          projectSetId: r.project_set_id ?? null,
          projectId: r.project_id ?? null,
          taskId: r.task_id ?? null,
          reason: r.reason ?? null,
          diffSnapshot: readJsonbColumn<Record<string, unknown>>(r.diff_snapshot, {}),
          fact: readJsonbColumn<AuditFactPayload>(r.fact_json, {}),
          clientIp: r.client_ip ?? null,
          createdAt: toIsoStringRequired(r.created_at),
        })),
        total,
      };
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
