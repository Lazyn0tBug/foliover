import type { Sql } from 'postgres';
import type { CheckRepository } from '../../../../domain/src/ports/checks.ts';
import { createCheckRowMappers } from '../check-row-mappers.ts';
import { UpdateBuilder } from '../update-builder.ts';
import { pgRowCodec } from './row-mappers.ts';

const { mapEvaluationItemRow, mapCheckRoundRow, mapCheckRecordRow } =
  createCheckRowMappers(pgRowCodec);

type Row = Record<string, any>;

/** 检查类任务的 PostgreSQL 仓储实现。 */
export function createCheckRepository(q: Sql): CheckRepository {
  return {
    async listEvaluationItemsByTemplate(templateCode) {
      const rows = await q<Row[]>`
        SELECT * FROM evaluation_item
        WHERE task_template_code = ${templateCode}
        ORDER BY sort_order ASC, code ASC`;
      return rows.map(mapEvaluationItemRow);
    },

    async listEvaluationItemsByTemplates(templateCodes) {
      if (templateCodes.length === 0) return [];
      const rows = await q<Row[]>`
        SELECT * FROM evaluation_item
        WHERE task_template_code = ANY(${[...new Set(templateCodes)]}::varchar[])
        ORDER BY sort_order ASC, code ASC`;
      return rows.map(mapEvaluationItemRow);
    },

    async listEvaluationItemsByTask(taskId) {
      const rows = await q<Row[]>`
        SELECT * FROM evaluation_item
        WHERE task_id = ${taskId}
        ORDER BY sort_order ASC, code ASC`;
      return rows.map(mapEvaluationItemRow);
    },

    async findEvaluationItem(id) {
      const rows = await q<Row[]>`SELECT * FROM evaluation_item WHERE id = ${id}`;
      return rows[0] ? mapEvaluationItemRow(rows[0]) : null;
    },

    async createEvaluationItem(item) {
      await q`
        INSERT INTO evaluation_item
          (id, task_template_code, task_id, code, name, options_json, sort_order, is_active, created_at, updated_at)
        VALUES (${item.id}, ${item.taskTemplateCode}, ${item.taskId}, ${item.code}, ${item.name},
          ${q.json(item.options as any)}, ${item.sortOrder}, ${item.isActive}, ${item.createdAt}, ${item.updatedAt})`;
    },

    async createEvaluationItems(items) {
      for (const item of items) {
        await q`
          INSERT INTO evaluation_item
            (id, task_template_code, task_id, code, name, options_json, sort_order, is_active, created_at, updated_at)
          VALUES (${item.id}, ${item.taskTemplateCode}, ${item.taskId}, ${item.code}, ${item.name},
            ${q.json(item.options as any)}, ${item.sortOrder}, ${item.isActive}, ${item.createdAt}, ${item.updatedAt})`;
      }
    },

    async updateEvaluationItem(id, patch) {
      const b = new UpdateBuilder('postgres', 'evaluation_item');
      b.set('name', patch.name);
      b.setJson('options_json', patch.options);
      b.set('sort_order', patch.sortOrder);
      b.setBoolean('is_active', patch.isActive);
      if (!b.hasChanges) return;
      const stmt = b.buildById(id);
      await q.unsafe(stmt.sql, stmt.args as any[]);
    },

    async deleteEvaluationItem(id) {
      await q`DELETE FROM evaluation_item WHERE id = ${id}`;
    },

    async listRoundsByTask(taskId) {
      const rows = await q<Row[]>`
        SELECT * FROM check_round WHERE task_id = ${taskId} ORDER BY seq ASC`;
      return rows.map(mapCheckRoundRow);
    },

    async findRound(roundId) {
      const rows = await q<Row[]>`SELECT * FROM check_round WHERE id = ${roundId}`;
      return rows[0] ? mapCheckRoundRow(rows[0]) : null;
    },

    async createRound(round) {
      await q`
        INSERT INTO check_round (id, task_id, seq, month, bulletin_note, bulletin_file_json, opened_by, opened_at)
        VALUES (${round.id}, ${round.taskId}, ${round.seq}, ${round.month}, ${round.bulletinNote},
          ${round.bulletinFile ? q.json(round.bulletinFile as any) : null}, ${round.openedBy}, ${round.openedAt})`;
    },

    async updateRoundBulletin(roundId, patch) {
      const b = new UpdateBuilder('postgres', 'check_round');
      b.set('bulletin_note', patch.bulletinNote);
      if (patch.bulletinFile !== undefined) {
        b.setJson('bulletin_file_json', patch.bulletinFile);
      }
      if (!b.hasChanges) return;
      const stmt = b.buildById(roundId, { touchUpdatedAt: false });
      await q.unsafe(stmt.sql, stmt.args as any[]);
    },

    async confirmRound(roundId, confirmedBy, confirmedAt) {
      await q`
        UPDATE check_round SET confirmed_by = ${confirmedBy}, confirmed_at = ${confirmedAt}
        WHERE id = ${roundId}`;
    },

    async listRecordsByRound(roundId) {
      const rows = await q<Row[]>`
        SELECT * FROM check_record WHERE round_id = ${roundId} ORDER BY project_id ASC`;
      return rows.map(mapCheckRecordRow);
    },

    async listRecordsByTask(taskId) {
      const rows = await q<Row[]>`
        SELECT * FROM check_record WHERE task_id = ${taskId} ORDER BY updated_at ASC, id ASC`;
      return rows.map(mapCheckRecordRow);
    },

    async listRecordsByProject(projectId) {
      const rows = await q<Row[]>`
        SELECT * FROM check_record WHERE project_id = ${projectId} ORDER BY updated_at ASC, id ASC`;
      return rows.map(mapCheckRecordRow);
    },

    async findRecord(recordId) {
      const rows = await q<Row[]>`SELECT * FROM check_record WHERE id = ${recordId}`;
      return rows[0] ? mapCheckRecordRow(rows[0]) : null;
    },

    async createRecords(records) {
      for (const r of records) {
        await q`
          INSERT INTO check_record
            (id, round_id, task_id, project_id, results_json, outcome_entries_json, note, status, evaluated_by, evaluated_at, updated_at)
          VALUES (${r.id}, ${r.roundId}, ${r.taskId}, ${r.projectId},
            ${q.json(r.results as any)}, ${q.json(r.outcomeEntries as any)},
            ${r.note}, ${r.status}, ${r.evaluatedBy}, ${r.evaluatedAt}, ${r.updatedAt})`;
      }
    },

    async updateRecord(recordId, patch) {
      await q`
        UPDATE check_record
        SET results_json = ${q.json(patch.results as any)},
            outcome_entries_json = ${q.json(patch.outcomeEntries as any)},
            note = ${patch.note},
            status = ${patch.status},
            evaluated_by = ${patch.evaluatedBy},
            evaluated_at = ${patch.evaluatedAt},
            updated_at = NOW()
        WHERE id = ${recordId}`;
    },
  };
}
