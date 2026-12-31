import type {
  BulletinFileRef,
  CheckRecord,
  CheckRecordStatus,
  CheckRound,
  EvaluationItem,
  OutcomeEntry,
} from '../../../domain/src/check/types.ts';
import type { RowCodec } from './row-mappers.ts';

type Row = Record<string, any>;

/** 检查类任务的行转换，SQLite 与 PostgreSQL 共用。 */
export function createCheckRowMappers(c: RowCodec) {
  function mapEvaluationItemRow(r: Row): EvaluationItem {
    return {
      id: String(r.id),
      taskTemplateCode: r.task_template_code ? String(r.task_template_code) : null,
      taskId: r.task_id ? String(r.task_id) : null,
      code: String(r.code),
      name: String(r.name),
      options: c.json<string[]>('options_json', r.options_json, []),
      sortOrder: Number(r.sort_order),
      isActive: Boolean(r.is_active),
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  function mapCheckRoundRow(r: Row): CheckRound {
    return {
      id: String(r.id),
      taskId: String(r.task_id),
      seq: Number(r.seq),
      month: r.month ? String(r.month) : null,
      bulletinNote:
        r.bulletin_note === null || r.bulletin_note === undefined ? null : String(r.bulletin_note),
      bulletinFile: r.bulletin_file_json
        ? c.json<BulletinFileRef | null>('bulletin_file_json', r.bulletin_file_json, null)
        : null,
      confirmedBy: r.confirmed_by ? String(r.confirmed_by) : null,
      confirmedAt: c.time(r.confirmed_at),
      openedBy: String(r.opened_by),
      openedAt: c.timeRequired(r.opened_at),
    };
  }

  function mapCheckRecordRow(r: Row): CheckRecord {
    return {
      id: String(r.id),
      roundId: String(r.round_id),
      taskId: String(r.task_id),
      projectId: String(r.project_id),
      results: c.json<Record<string, string>>('results_json', r.results_json, {}),
      outcomeEntries: c.json<OutcomeEntry[]>('outcome_entries_json', r.outcome_entries_json, []),
      note: r.note === null || r.note === undefined ? null : String(r.note),
      status: String(r.status) as CheckRecordStatus,
      evaluatedBy: r.evaluated_by ? String(r.evaluated_by) : null,
      evaluatedAt: c.time(r.evaluated_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  return { mapEvaluationItemRow, mapCheckRoundRow, mapCheckRecordRow };
}
