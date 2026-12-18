import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import { sqliteTimeToIso } from '../../../../db/src/pg/converters.ts';
import type {
  LongJobProgress,
  LongJobRecord,
  LongJobRepository,
} from '../../../../domain/src/ports/long-jobs.ts';
import { parseJsonColumn } from '../json-column.ts';

/** 长任务的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createLongJobRepositories(db: DbClient): { longJobs: LongJobRepository } {
  const toJob = (r: Record<string, any>): LongJobRecord => ({
    id: String(r.id),
    kind: r.kind,
    status: r.status,
    targetType: String(r.target_type),
    targetId: String(r.target_id),
    progress:
      r.progress_json == null
        ? null
        : parseJsonColumn<LongJobProgress | null>('progress_json', r.progress_json, null),
    result: r.result_json == null ? null : parseJsonColumn('result_json', r.result_json, null),
    errorMessage: r.error_message == null ? null : String(r.error_message),
    traceId: String(r.trace_id),
    createdBy: String(r.created_by),
    createdAt: sqliteTimeToIso(r.created_at),
    heartbeatAt: sqliteTimeToIso(r.heartbeat_at),
    finishedAt: sqliteTimeToIso(r.finished_at),
  });

  const longJobs: LongJobRepository = {
    async createJob(input) {
      db.prepare(
        `INSERT INTO long_job (id, kind, status, target_type, target_id, progress_json, trace_id, created_by)
         VALUES (?, ?, 'RUNNING', ?, ?, ?, ?, ?)`,
      ).run(
        input.id,
        input.kind,
        input.targetType,
        input.targetId,
        input.progress ? JSON.stringify(input.progress) : null,
        input.traceId,
        input.createdBy,
      );
    },
    async findJobById(jobId) {
      const row = db.prepare('SELECT * FROM long_job WHERE id = ?').get(jobId) as
        | Record<string, any>
        | undefined;
      return row ? toJob(row) : undefined;
    },
    async findRunningJob(kind, targetType, targetId) {
      const row = db
        .prepare(
          `SELECT * FROM long_job
           WHERE kind = ? AND target_type = ? AND target_id = ? AND status = 'RUNNING'`,
        )
        .get(kind, targetType, targetId) as Record<string, any> | undefined;
      return row ? toJob(row) : undefined;
    },
    async updateProgress(jobId, progress) {
      db.prepare(
        `UPDATE long_job SET progress_json = ?, heartbeat_at = datetime('now')
         WHERE id = ? AND status = 'RUNNING'`,
      ).run(JSON.stringify(progress), jobId);
    },
    async touchJob(jobId) {
      db.prepare(
        `UPDATE long_job SET heartbeat_at = datetime('now') WHERE id = ? AND status = 'RUNNING'`,
      ).run(jobId);
    },
    async finishJob(jobId, outcome) {
      const res = db
        .prepare(
          `UPDATE long_job
           SET status = ?, result_json = ?, error_message = ?,
               finished_at = datetime('now'), heartbeat_at = datetime('now')
           WHERE id = ? AND status = 'RUNNING'`,
        )
        .run(
          outcome.status,
          outcome.status === 'SUCCEEDED' ? JSON.stringify(outcome.result ?? null) : null,
          outcome.status === 'FAILED' ? outcome.errorMessage : null,
          jobId,
        );
      return Number(res.changes) > 0;
    },
    async failStaleJobs(staleSeconds, errorMessage) {
      const res = db
        .prepare(
          `UPDATE long_job
           SET status = 'FAILED', error_message = ?, finished_at = datetime('now')
           WHERE status = 'RUNNING' AND heartbeat_at < datetime('now', ?)`,
        )
        .run(errorMessage, `-${Math.max(0, Math.floor(staleSeconds))} seconds`);
      return Number(res.changes);
    },
    async findLatestJob(kind, targetType, targetId, createdBy) {
      const row = db
        .prepare(
          `SELECT * FROM long_job
           WHERE kind = ? AND target_type = ? AND target_id = ? AND created_by = ?
           ORDER BY created_at DESC, rowid DESC LIMIT 1`,
        )
        .get(kind, targetType, targetId, createdBy) as Record<string, any> | undefined;
      return row ? toJob(row) : undefined;
    },
    async deleteFinishedJobs(olderThanSeconds) {
      const res = db
        .prepare(
          `DELETE FROM long_job
           WHERE status <> 'RUNNING' AND finished_at IS NOT NULL AND finished_at < datetime('now', ?)`,
        )
        .run(`-${Math.max(0, Math.floor(olderThanSeconds))} seconds`);
      return Number(res.changes);
    },
  };

  return { longJobs };
}
