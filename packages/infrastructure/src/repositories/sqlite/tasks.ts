import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { TaskRepository } from '../../../../domain/src/ports/tasks.ts';
import { createTaskRowMappers } from '../task-row-mappers.ts';
import { UpdateBuilder } from '../update-builder.ts';
import { sqliteRowCodec } from './row-mappers.ts';

const { mapTaskRow, mapMetaTaskRow, mapMaterialListRows } = createTaskRowMappers(sqliteRowCodec);

type Row = Record<string, any>;

/** 项目集任务的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createTaskRepository(db: DbClient): TaskRepository {
  return {
    async listTasks(projectSetId) {
      const rows = db
        .prepare(`SELECT * FROM task WHERE project_set_id = ? ORDER BY sort_order, created_at, id`)
        .all(projectSetId) as Row[];
      return rows.map(mapTaskRow);
    },

    async findTask(taskId) {
      const row = db.prepare(`SELECT * FROM task WHERE id = ?`).get(taskId) as Row | undefined;
      return row ? mapTaskRow(row) : undefined;
    },

    async listMetaTasks(projectSetId) {
      const rows = db
        .prepare(
          `SELECT m.* FROM meta_task m JOIN task t ON t.id = m.task_id
           WHERE t.project_set_id = ? ORDER BY m.task_id, m.phase, m.sort_order, m.created_at`,
        )
        .all(projectSetId) as Row[];
      return rows.map(mapMetaTaskRow);
    },

    async listMaterialLists(projectSetId) {
      const lists = db
        .prepare(
          `SELECT l.* FROM material_list l JOIN task t ON t.id = l.task_id WHERE t.project_set_id = ?`,
        )
        .all(projectSetId) as Row[];
      const entries = db
        .prepare(
          `SELECT e.* FROM material_list_entry e
           JOIN material_list l ON l.id = e.list_id JOIN task t ON t.id = l.task_id
           WHERE t.project_set_id = ? ORDER BY e.list_id, e.seq`,
        )
        .all(projectSetId) as Row[];
      return mapMaterialListRows(lists, entries);
    },

    async createTasks(plan, actorId) {
      const insTask = db.prepare(
        `INSERT INTO task (id, project_set_id, template_code, parent_id, name, task_kind, check_kind,
           sort_order, is_required, confirm_options_json, exit_task_ids_json, predecessor_ids_json,
           review_model_id, rubric_id, allow_late_join, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const t of plan.tasks) {
        insTask.run(
          t.id,
          t.projectSetId,
          t.templateCode,
          t.parentId,
          t.name,
          t.taskKind,
          t.checkKind,
          t.sortOrder,
          t.isRequired ? 1 : 0,
          JSON.stringify(t.confirmOptions),
          JSON.stringify(t.exitTaskIds),
          JSON.stringify(t.predecessorIds),
          t.reviewModelId,
          t.rubricId,
          t.allowLateJoin ? 1 : 0,
          actorId,
          actorId,
        );
      }
      const insMeta = db.prepare(
        `INSERT INTO meta_task (id, task_id, template_code, phase, sort_order, name, actor,
           provides_json, cites_json, condition, completion_mode, notify_roles_json, notify_at, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const m of plan.metaTasks) {
        insMeta.run(
          m.id,
          m.taskId,
          m.templateCode,
          m.phase,
          m.sortOrder,
          m.name,
          m.actor,
          JSON.stringify(m.provides),
          JSON.stringify(m.cites),
          m.condition,
          m.completionMode,
          JSON.stringify(m.notifyRoles),
          m.notifyAt,
          m.note,
        );
      }
      const insList = db.prepare(
        `INSERT INTO material_list (id, task_id, source_set_code, status) VALUES (?, ?, ?, ?)`,
      );
      const insEntry = db.prepare(
        `INSERT INTO material_list_entry (list_id, seq, material_kind_code, submitter, required, note)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const l of plan.materialLists) {
        insList.run(l.id, l.taskId, l.sourceSetCode, l.status);
        l.entries.forEach((e, i) =>
          insEntry.run(l.id, i + 1, e.materialKindCode, e.submitter, e.required ? 1 : 0, e.note),
        );
      }
    },

    async updateTask(taskId, patch, actorId) {
      const statement = new UpdateBuilder('sqlite', 'task')
        .set('name', patch.name)
        .set('sort_order', patch.sortOrder)
        .setBoolean('is_required', patch.isRequired)
        .setJson('predecessor_ids_json', patch.predecessorIds)
        .set('review_model_id', patch.reviewModelId)
        .set('rubric_id', patch.rubricId)
        .set('updated_by', actorId)
        .buildById(taskId);
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },

    async deleteTasks(taskIds) {
      // 下级在前删，免得上级的级联与逐条删除交错
      const del = db.prepare(`DELETE FROM task WHERE id = ?`);
      for (const id of [...taskIds].reverse()) del.run(id);
    },
  };
}
