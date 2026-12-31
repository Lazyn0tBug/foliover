import type {
  ReviewSession,
  ReviewSessionItem,
  SessionMode,
} from '../../../domain/src/review/sessions.ts';
import type { RowCodec } from './row-mappers.ts';

type Row = Record<string, any>;

const textOrNull = (v: unknown) => (v === null || v === undefined ? null : String(v));

/** 评审会与日程的行转换，两种数据库共用一份，差异由 RowCodec 提供。 */
export function createReviewSessionRowMappers(c: RowCodec) {
  function mapSessionRow(r: Row): ReviewSession {
    return {
      id: String(r.id),
      reviewId: String(r.review_id),
      seq: Number(r.seq),
      title: String(r.title),
      scheduledAt: c.time(r.scheduled_at) ?? null,
      mode: r.mode ? (String(r.mode) as SessionMode) : null,
      location: textOrNull(r.location),
      note: textOrNull(r.note),
      noticeSentAt: c.time(r.notice_sent_at) ?? null,
      noticeStale: r.notice_stale === true || Number(r.notice_stale) === 1,
      createdBy: String(r.created_by),
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }
  function mapItemRow(r: Row): ReviewSessionItem {
    return {
      id: String(r.id),
      sessionId: String(r.session_id),
      activityId: String(r.review_item_id),
      plannedAt: c.time(r.planned_at) ?? null,
      executionId: textOrNull(r.execution_id),
      startedAt: c.time(r.started_at) ?? null,
      cancelledAt: c.time(r.cancelled_at) ?? null,
      cancelledBy: textOrNull(r.cancelled_by),
      cancelReason: textOrNull(r.cancel_reason),
      createdBy: String(r.created_by),
      createdAt: c.timeRequired(r.created_at),
    };
  }
  return { mapSessionRow, mapItemRow };
}
