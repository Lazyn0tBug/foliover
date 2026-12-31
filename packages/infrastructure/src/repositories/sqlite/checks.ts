import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { CheckRepository } from '../../../../domain/src/ports/checks.ts';
import { createCheckRowMappers } from '../check-row-mappers.ts';
import { UpdateBuilder } from '../update-builder.ts';
import { sqliteRowCodec } from './row-mappers.ts';

const { mapEvaluationItemRow, mapCheckRoundRow, mapCheckRecordRow } =
  createCheckRowMappers(sqliteRowCodec);

type Row = Record<string, any>;
const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/** 检查类任务的 SQLite 仓储实现。 */
export function createCheckRepository(db: DbClient): CheckRepository {
  return {
    async listEvaluationItemsByTemplate(templateCode) {
      const rows = db
        .prepare(
          `SELECT * FROM evaluation_item WHERE task_template_code = ? ORDER BY sort_order ASC, code ASC`,
        )
        .all(templateCode) as Row[];
      return rows.map(mapEvaluationItemRow);
    },

    async listEvaluationItemsByTemplates(templateCodes) {
      if (templateCodes.length === 0) return [];
      const rows = db
        .prepare(
          `SELECT * FROM evaluation_item WHERE task_template_code IN (${marks(templateCodes.length)})
           ORDER BY sort_order ASC, code ASC`,
        )
        .all(...templateCodes) as Row[];
      return rows.map(mapEvaluationItemRow);
    },

    async listEvaluationItemsByTask(taskId) {
      const rows = db
        .prepare(
          `SELECT * FROM evaluation_item WHERE task_id = ? ORDER BY sort_order ASC, code ASC`,
        )
        .all(taskId) as Row[];
      return rows.map(mapEvaluationItemRow);
    },

    async findEvaluationItem(id) {
      const row = db.prepare(`SELECT * FROM evaluation_item WHERE id = ?`).get(id) as
        | Row
        | undefined;
      return row ? mapEvaluationItemRow(row) : null;
    },

    async createEvaluationItem(item) {
      db.prepare(
        `INSERT INTO evaluation_item
           (id, task_template_code, task_id, code, name, options_json, sort_order, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        item.id,
        item.taskTemplateCode,
        item.taskId,
        item.code,
        item.name,
        JSON.stringify(item.options),
        item.sortOrder,
        item.isActive ? 1 : 0,
        item.createdAt,
        item.updatedAt,
      );
    },

    async createEvaluationItems(items) {
      const stmt = db.prepare(
        `INSERT INTO evaluation_item
           (id, task_template_code, task_id, code, name, options_json, sort_order, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const item of items) {
        stmt.run(
          item.id,
          item.taskTemplateCode,
          item.taskId,
          item.code,
          item.name,
          JSON.stringify(item.options),
          item.sortOrder,
          item.isActive ? 1 : 0,
          item.createdAt,
          item.updatedAt,
        );
      }
    },

    async updateEvaluationItem(id, patch) {
      const b = new UpdateBuilder('sqlite', 'evaluation_item');
      b.set('name', patch.name);
      b.setJson('options_json', patch.options);
      b.set('sort_order', patch.sortOrder);
      b.setBoolean('is_active', patch.isActive);
      if (!b.hasChanges) return;
      const stmt = b.buildById(id);
      db.prepare(stmt.sql).run(...(stmt.args as any[]));
    },

    async deleteEvaluationItem(id) {
      db.prepare(`DELETE FROM evaluation_item WHERE id = ?`).run(id);
    },

    async listRoundsByTask(taskId) {
      const rows = db
        .prepare(`SELECT * FROM check_round WHERE task_id = ? ORDER BY seq ASC`)
        .all(taskId) as Row[];
      return rows.map(mapCheckRoundRow);
    },

    async findRound(roundId) {
      const row = db.prepare(`SELECT * FROM check_round WHERE id = ?`).get(roundId) as
        | Row
        | undefined;
      return row ? mapCheckRoundRow(row) : null;
    },

    async createRound(round) {
      db.prepare(
        `INSERT INTO check_round (id, task_id, seq, month, bulletin_note, bulletin_file_json, opened_by, opened_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        round.id,
        round.taskId,
        round.seq,
        round.month,
        round.bulletinNote,
        round.bulletinFile ? JSON.stringify(round.bulletinFile) : null,
        round.openedBy,
        round.openedAt,
      );
    },

    async updateRoundBulletin(roundId, patch) {
      const b = new UpdateBuilder('sqlite', 'check_round');
      b.set('bulletin_note', patch.bulletinNote);
      if (patch.bulletinFile !== undefined) {
        b.setJson('bulletin_file_json', patch.bulletinFile);
      }
      if (!b.hasChanges) return;
      const stmt = b.buildById(roundId, { touchUpdatedAt: false });
      db.prepare(stmt.sql).run(...(stmt.args as any[]));
    },

    async confirmRound(roundId, confirmedBy, confirmedAt) {
      db.prepare(`UPDATE check_round SET confirmed_by = ?, confirmed_at = ? WHERE id = ?`).run(
        confirmedBy,
        confirmedAt,
        roundId,
      );
    },

    async listRecordsByRound(roundId) {
      const rows = db
        .prepare(`SELECT * FROM check_record WHERE round_id = ? ORDER BY project_id ASC`)
        .all(roundId) as Row[];
      return rows.map(mapCheckRecordRow);
    },

    async listRecordsByTask(taskId) {
      const rows = db
        .prepare(`SELECT * FROM check_record WHERE task_id = ? ORDER BY updated_at ASC, id ASC`)
        .all(taskId) as Row[];
      return rows.map(mapCheckRecordRow);
    },

    async listRecordsByProject(projectId) {
      const rows = db
        .prepare(`SELECT * FROM check_record WHERE project_id = ? ORDER BY updated_at ASC, id ASC`)
        .all(projectId) as Row[];
      return rows.map(mapCheckRecordRow);
    },

    async findRecord(recordId) {
      const row = db.prepare(`SELECT * FROM check_record WHERE id = ?`).get(recordId) as
        | Row
        | undefined;
      return row ? mapCheckRecordRow(row) : null;
    },

    async createRecords(records) {
      const stmt = db.prepare(
        `INSERT INTO check_record
           (id, round_id, task_id, project_id, results_json, outcome_entries_json, note, status, evaluated_by, evaluated_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of records) {
        stmt.run(
          r.id,
          r.roundId,
          r.taskId,
          r.projectId,
          JSON.stringify(r.results),
          JSON.stringify(r.outcomeEntries),
          r.note,
          r.status,
          r.evaluatedBy,
          r.evaluatedAt,
          r.updatedAt,
        );
      }
    },

    async updateRecord(recordId, patch) {
      db.prepare(
        `UPDATE check_record
         SET results_json = ?, outcome_entries_json = ?, note = ?, status = ?,
             evaluated_by = ?, evaluated_at = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(
        JSON.stringify(patch.results),
        JSON.stringify(patch.outcomeEntries),
        patch.note,
        patch.status,
        patch.evaluatedBy,
        patch.evaluatedAt,
        recordId,
      );
    },
  };
}
