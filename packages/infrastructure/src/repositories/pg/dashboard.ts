import type { Sql } from 'postgres';
import { DASHBOARD_ANALYSIS_HEAD_COLUMNS } from '../columns.ts';
import { readJsonbColumn } from '../json-column.ts';
import { toIsoStringRequired } from '../../../../db/src/pg/converters.ts';
import type {
  DashboardAnalysisHead,
  DashboardAnalysisOutput,
  DashboardAnalysisRecord,
  DashboardAnalysisScope,
} from '../../../../domain/src/review/dashboard-analysis.ts';
import type {
  DashboardAnalysisRepository,
  DashboardRepository,
} from '../../../../domain/src/ports/dashboard.ts';
import type { ActivityStatus } from '../../../../domain/src/research/types.ts';

/** 看板统计与看板 AI 分析的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createDashboardRepositories(q: Sql): {
  dashboard: DashboardRepository;
  dashboardAnalyses: DashboardAnalysisRepository;
} {
  const dashboard: DashboardRepository = {
    async listDashboardItems(filter) {
      const conditions: string[] = ['a.review_id IS NOT NULL'];
      const args: any[] = [];
      if (filter.projectSetId) {
        args.push(filter.projectSetId);
        conditions.push(`p.project_set_id = $${args.length}`);
      }
      if (filter.stageCode) {
        args.push(filter.stageCode);
        conditions.push(`rv.stage_code = $${args.length}`);
      }
      if (filter.reviewId) {
        args.push(filter.reviewId);
        conditions.push(`a.review_id = $${args.length}`);
      }
      const where = `WHERE ${conditions.join(' AND ')}`;
      const rows = await q.unsafe<Record<string, any>[]>(
        `SELECT a.id AS activity_id, a.review_id, rv.stage_code, a.status, a.current_execution_id,
                p.id AS project_id, p.project_code, p.name AS project_name, p.project_set_id,
                COALESCE(rv.review_rule_json ->> 'nature', rm.nature) AS nature,
                (SELECT COUNT(*)::int FROM review_execution e
                  WHERE e.review_item_id = a.id AND NOT e.is_revoked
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
         FROM review_item a
         JOIN project p ON p.id = a.project_id
         JOIN review rv ON rv.id = a.review_id
         JOIN stage_definition sd ON sd.stage_code = rv.stage_code
         LEFT JOIN review_model rm ON rm.id = rv.review_model_id
         ${where}
         ORDER BY sd.sort_order, p.project_code, a.created_at`,
        args,
      );
      return rows.map((r) => ({
        activityId: String(r.activity_id),
        reviewId: String(r.review_id),
        stageCode: String(r.stage_code),
        projectId: String(r.project_id),
        projectCode: String(r.project_code),
        projectName: String(r.project_name),
        projectSetId: r.project_set_id ? String(r.project_set_id) : null,
        status: r.status as ActivityStatus,
        advisory: r.nature === 'ADVISORY',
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

  return { dashboard, dashboardAnalyses };
}
