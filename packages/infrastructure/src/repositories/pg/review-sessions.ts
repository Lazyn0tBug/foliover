import type { Sql } from 'postgres';
import type { ReviewSessionRepository } from '../../../../domain/src/ports/review-sessions.ts';
import { createReviewSessionRowMappers } from '../review-session-row-mappers.ts';
import { pgRowCodec } from './row-mappers.ts';

const { mapSessionRow, mapItemRow } = createReviewSessionRowMappers(pgRowCodec);

type Row = Record<string, any>;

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

function columnsOf(patch: Record<string, unknown>, columns: Record<string, string>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch))
    if (columns[k] && v !== undefined) out[columns[k]] = v;
  return out;
}

/** 评审会与日程的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createReviewSessionRepository(q: Sql): ReviewSessionRepository {
  return {
    async listSessionsByReview(reviewId) {
      const rows = await q<
        Row[]
      >`SELECT * FROM review_session WHERE review_id = ${reviewId} ORDER BY seq`;
      return rows.map(mapSessionRow);
    },
    async listSessionsByIds(ids) {
      if (ids.length === 0) return [];
      const rows = await q<Row[]>`
        SELECT * FROM review_session WHERE id = ANY(${[...new Set(ids)]}::uuid[]) ORDER BY seq`;
      return rows.map(mapSessionRow);
    },
    async findSessionById(id) {
      const [row] = await q<Row[]>`SELECT * FROM review_session WHERE id = ${id}`;
      return row ? mapSessionRow(row) : undefined;
    },
    async nextSessionSeq(reviewId) {
      const [row] = await q<Array<{ n: number }>>`
        SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM review_session WHERE review_id = ${reviewId}`;
      return Number(row!.n);
    },
    async insertSession(s) {
      await q`
        INSERT INTO review_session (id, review_id, seq, title, scheduled_at, mode, location, note,
          notice_sent_at, notice_stale, created_by, created_at, updated_at)
        VALUES (${s.id}, ${s.reviewId}, ${s.seq}, ${s.title}, ${s.scheduledAt}, ${s.mode},
          ${s.location}, ${s.note}, ${s.noticeSentAt}, ${s.noticeStale}, ${s.createdBy},
          ${s.createdAt}, ${s.updatedAt})`;
    },
    async updateSession(id, patch) {
      const cols = columnsOf(patch, SESSION_COLUMNS);
      if (Object.keys(cols).length === 0) return;
      await q`UPDATE review_session SET ${q(cols as any)}, updated_at = NOW() WHERE id = ${id}`;
    },
    async listItemsBySessions(sessionIds) {
      if (sessionIds.length === 0) return [];
      const rows = await q<Row[]>`
        SELECT * FROM review_session_item WHERE session_id = ANY(${[...new Set(sessionIds)]}::uuid[])
        ORDER BY created_at, id`;
      return rows.map(mapItemRow);
    },
    async listItemsByActivities(activityIds) {
      if (activityIds.length === 0) return [];
      const rows = await q<Row[]>`
        SELECT * FROM review_session_item WHERE review_item_id = ANY(${[...new Set(activityIds)]}::uuid[])
        ORDER BY created_at, id`;
      return rows.map(mapItemRow);
    },
    async findItemByExecution(executionId) {
      const [row] = await q<
        Row[]
      >`SELECT * FROM review_session_item WHERE execution_id = ${executionId}`;
      return row ? mapItemRow(row) : undefined;
    },
    async findItemById(id) {
      const [row] = await q<Row[]>`SELECT * FROM review_session_item WHERE id = ${id}`;
      return row ? mapItemRow(row) : undefined;
    },
    async insertItem(i) {
      await q`
        INSERT INTO review_session_item (id, session_id, review_item_id, planned_at, execution_id, started_at,
          cancelled_at, cancelled_by, cancel_reason, created_by, created_at)
        VALUES (${i.id}, ${i.sessionId}, ${i.activityId}, ${i.plannedAt}, ${i.executionId}, ${i.startedAt},
          ${i.cancelledAt}, ${i.cancelledBy}, ${i.cancelReason}, ${i.createdBy}, ${i.createdAt})`;
    },
    async updateItem(id, patch) {
      const cols = columnsOf(patch, ITEM_COLUMNS);
      if (Object.keys(cols).length === 0) return;
      await q`UPDATE review_session_item SET ${q(cols as any)} WHERE id = ${id}`;
    },
  };
}
