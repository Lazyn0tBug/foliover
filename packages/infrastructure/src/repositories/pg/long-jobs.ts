import type { Sql } from 'postgres';
import { toIsoString, toIsoStringRequired } from '../../../../db/src/pg/converters.ts';
import type {
  LongJobProgress,
  LongJobRecord,
  LongJobRepository,
} from '../../../../domain/src/ports/long-jobs.ts';
import { readJsonbColumn } from '../json-column.ts';

/** 长任务的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createLongJobRepositories(q: Sql): { longJobs: LongJobRepository } {
  const toJob = (r: Record<string, any>): LongJobRecord => ({
    id: String(r.id),
    kind: r.kind,
    status: r.status,
    targetType: String(r.target_type),
    targetId: String(r.target_id),
    progress:
      r.progress_json == null
        ? null
        : readJsonbColumn<LongJobProgress | null>(r.progress_json, null),
    result: r.result_json == null ? null : readJsonbColumn<unknown>(r.result_json, null),
    errorMessage: r.error_message == null ? null : String(r.error_message),
    traceId: String(r.trace_id),
    createdBy: String(r.created_by),
    createdAt: toIsoStringRequired(r.created_at),
    heartbeatAt: toIsoStringRequired(r.heartbeat_at),
    finishedAt: toIsoString(r.finished_at),
  });

  const longJobs: LongJobRepository = {
    async createJob(input) {
      await q`
        INSERT INTO long_job (id, kind, status, target_type, target_id, progress_json, trace_id, created_by)
        VALUES (${input.id}, ${input.kind}, 'RUNNING', ${input.targetType}, ${input.targetId},
                ${input.progress ? q.json(input.progress as any) : null}, ${input.traceId}, ${input.createdBy})
      `;
    },
    async findJobById(jobId) {
      const rows = await q<Record<string, any>[]>`SELECT * FROM long_job WHERE id = ${jobId}`;
      return rows[0] ? toJob(rows[0]) : undefined;
    },
    async findRunningJob(kind, targetType, targetId) {
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM long_job
        WHERE kind = ${kind} AND target_type = ${targetType} AND target_id = ${targetId}
          AND status = 'RUNNING'
      `;
      return rows[0] ? toJob(rows[0]) : undefined;
    },
    async updateProgress(jobId, progress) {
      await q`
        UPDATE long_job SET progress_json = ${q.json(progress as any)}, heartbeat_at = NOW()
        WHERE id = ${jobId} AND status = 'RUNNING'
      `;
    },
    async touchJob(jobId) {
      await q`UPDATE long_job SET heartbeat_at = NOW() WHERE id = ${jobId} AND status = 'RUNNING'`;
    },
    async finishJob(jobId, outcome) {
      const result =
        outcome.status === 'SUCCEEDED' ? q.json((outcome.result ?? null) as any) : null;
      const errorMessage = outcome.status === 'FAILED' ? outcome.errorMessage : null;
      const rows = await q`
        UPDATE long_job
        SET status = ${outcome.status}, result_json = ${result}, error_message = ${errorMessage},
            finished_at = NOW(), heartbeat_at = NOW()
        WHERE id = ${jobId} AND status = 'RUNNING'
        RETURNING id
      `;
      return rows.length > 0;
    },
    async failStaleJobs(staleSeconds, errorMessage) {
      const rows = await q`
        UPDATE long_job
        SET status = 'FAILED', error_message = ${errorMessage}, finished_at = NOW()
        WHERE status = 'RUNNING'
          AND heartbeat_at < NOW() - make_interval(secs => ${Math.max(0, Math.floor(staleSeconds))})
        RETURNING id
      `;
      return rows.length;
    },
    async findLatestJob(kind, targetType, targetId, createdBy) {
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM long_job
        WHERE kind = ${kind} AND target_type = ${targetType} AND target_id = ${targetId}
          AND created_by = ${createdBy}
        ORDER BY created_at DESC, id DESC
        LIMIT 1
      `;
      return rows[0] ? toJob(rows[0]) : undefined;
    },
    async deleteFinishedJobs(olderThanSeconds) {
      const rows = await q`
        DELETE FROM long_job
        WHERE status <> 'RUNNING' AND finished_at IS NOT NULL
          AND finished_at < NOW() - make_interval(secs => ${Math.max(0, Math.floor(olderThanSeconds))})
        RETURNING id
      `;
      return rows.length;
    },
  };

  return { longJobs };
}
