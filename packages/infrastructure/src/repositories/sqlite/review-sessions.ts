import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { ReviewSessionRepository } from '../../../../domain/src/ports/review-sessions.ts';
import { createReviewSessionRowMappers } from '../review-session-row-mappers.ts';
import { sqliteRowCodec } from './row-mappers.ts';

const { mapSessionRow, mapItemRow } = createReviewSessionRowMappers(sqliteRowCodec);

type Row = Record<string, any>;

const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');

const SESSION_COLUMNS: Record<string, string> = {
  title: 'title',
  scheduledAt: 'scheduled_at',
  mode: 'mode',
  location: 'location',
  note: 'note',
  noticeSentAt: 'notice_sent_at',
  noticeStale: 'notice_stale',
};
const ITEM_COLUMNS: Record<string, string> = {
  plannedAt: 'planned_at',
  executionId: 'execution_id',
  startedAt: 'started_at',
  cancelledAt: 'cancelled_at',
  cancelledBy: 'cancelled_by',
  cancelReason: 'cancel_reason',
};

function setClause(patch: Record<string, unknown>, columns: Record<string, string>) {
  const keys = Object.keys(patch).filter((k) => columns[k] && patch[k] !== undefined);
  return {
    sql: keys.map((k) => `${columns[k]} = ?`).join(', '),
    values: keys.map((k) => {
      const v = patch[k];
      return typeof v === 'boolean' ? (v ? 1 : 0) : (v as string | number | null);
    }),
  };
}

/** 评审会与日程的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createReviewSessionRepository(db: DbClient): ReviewSessionRepository {
  return {
    async listSessionsByReview(reviewId) {
      const rows = db
        .prepare(`SELECT * FROM review_session WHERE review_id = ? ORDER BY seq`)
        .all(reviewId) as Row[];
      return rows.map(mapSessionRow);
    },
    async listSessionsByIds(ids) {
      if (ids.length === 0) return [];
      const rows = db
        .prepare(`SELECT * FROM review_session WHERE id IN (${marks(ids.length)}) ORDER BY seq`)
        .all(...ids) as Row[];
      return rows.map(mapSessionRow);
    },
    async findSessionById(id) {
      const row = db.prepare(`SELECT * FROM review_session WHERE id = ?`).get(id) as
        | Row
        | undefined;
      return row ? mapSessionRow(row) : undefined;
    },
    async nextSessionSeq(reviewId) {
      const row = db
        .prepare(`SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM review_session WHERE review_id = ?`)
        .get(reviewId) as { n: number };
      return Number(row.n);
    },
    async insertSession(s) {
      db.prepare(
        `INSERT INTO review_session (id, review_id, seq, title, scheduled_at, mode, location, note,
           notice_sent_at, notice_stale, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        s.id,
        s.reviewId,
        s.seq,
        s.title,
        s.scheduledAt,
        s.mode,
        s.location,
        s.note,
        s.noticeSentAt,
        s.noticeStale ? 1 : 0,
        s.createdBy,
        s.createdAt,
        s.updatedAt,
      );
    },
    async updateSession(id, patch) {
      const { sql, values } = setClause(patch, SESSION_COLUMNS);
      if (!sql) return;
      db.prepare(`UPDATE review_session SET ${sql}, updated_at = datetime('now') WHERE id = ?`).run(
        ...values,
        id,
      );
    },
    async listItemsBySessions(sessionIds) {
      if (sessionIds.length === 0) return [];
      const rows = db
        .prepare(
          `SELECT * FROM review_session_item WHERE session_id IN (${marks(sessionIds.length)})
           ORDER BY created_at, id`,
        )
        .all(...sessionIds) as Row[];
      return rows.map(mapItemRow);
    },
    async listItemsByActivities(activityIds) {
      if (activityIds.length === 0) return [];
      const rows = db
        .prepare(
          `SELECT * FROM review_session_item WHERE review_item_id IN (${marks(activityIds.length)})
           ORDER BY created_at, id`,
        )
        .all(...activityIds) as Row[];
      return rows.map(mapItemRow);
    },
    async findItemByExecution(executionId) {
      const row = db
        .prepare(`SELECT * FROM review_session_item WHERE execution_id = ?`)
        .get(executionId) as Row | undefined;
      return row ? mapItemRow(row) : undefined;
    },
    async findItemById(id) {
      const row = db.prepare(`SELECT * FROM review_session_item WHERE id = ?`).get(id) as
        | Row
        | undefined;
      return row ? mapItemRow(row) : undefined;
    },
    async insertItem(i) {
      db.prepare(
        `INSERT INTO review_session_item (id, session_id, review_item_id, planned_at, execution_id, started_at,
           cancelled_at, cancelled_by, cancel_reason, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        i.id,
        i.sessionId,
        i.activityId,
        i.plannedAt,
        i.executionId,
        i.startedAt,
        i.cancelledAt,
        i.cancelledBy,
        i.cancelReason,
        i.createdBy,
        i.createdAt,
      );
    },
    async updateItem(id, patch) {
      const { sql, values } = setClause(patch, ITEM_COLUMNS);
      if (!sql) return;
      db.prepare(`UPDATE review_session_item SET ${sql} WHERE id = ?`).run(...values, id);
    },
  };
}
