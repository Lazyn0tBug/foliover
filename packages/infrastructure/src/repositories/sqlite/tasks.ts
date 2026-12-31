import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { TaskRepository } from '../../../../domain/src/ports/tasks.ts';
import type { MetaTask } from '../../../../domain/src/tasks/tasks.ts';
import { createTaskRowMappers } from '../task-row-mappers.ts';
import { UpdateBuilder } from '../update-builder.ts';
import { sqliteRowCodec } from './row-mappers.ts';

const { mapTaskRow, mapMetaTaskRow, mapMaterialListRows, mapTaskItemRow, mapProgressRow } =
  createTaskRowMappers(sqliteRowCodec);

type Row = Record<string, any>;

/** 项目集任务的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createTaskRepository(db: DbClient): TaskRepository {
  const insertMeta = (m: MetaTask) =>
    db
      .prepare(
        `INSERT INTO meta_task (id, task_id, template_code, phase, sort_order, name, actor,
           provides_json, cites_json, condition, completion_mode, notify_roles_json, notify_at,
           notify_member_scope, notify_admin_ids_json, note, material_role, is_required)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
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
        m.notifyMemberScope,
        JSON.stringify(m.notifyAdminIds),
        m.note,
        m.materialRole,
        m.isRequired ? 1 : 0,
      );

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

    async replaceMaterialListEntries(listId, entries) {
      db.prepare(`DELETE FROM material_list_entry WHERE list_id = ?`).run(listId);
      const ins = db.prepare(
        `INSERT INTO material_list_entry (list_id, seq, material_kind_code, submitter, required, note)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      entries.forEach((e, i) =>
        ins.run(listId, i + 1, e.materialKindCode, e.submitter, e.required ? 1 : 0, e.note),
      );
      db.prepare(`UPDATE material_list SET updated_at = datetime('now') WHERE id = ?`).run(listId);
    },

    async setMaterialListPublished(listId, publishedAt) {
      db.prepare(
        `UPDATE material_list SET status = ?, published_at = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(publishedAt ? 'PUBLISHED' : 'EDITING', publishedAt, listId);
    },

    async createTasks(plan, actorId) {
      const insTask = db.prepare(
        `INSERT INTO task (id, project_set_id, template_code, parent_id, name, task_kind, check_kind,
           sort_order, is_required, confirm_options_json, config_json, exit_task_ids_json, predecessor_ids_json,
           review_model_id, rubric_id, created_by, updated_by)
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
          JSON.stringify(t.config ?? {}),
          JSON.stringify(t.exitTaskIds),
          JSON.stringify(t.predecessorIds),
          t.reviewModelId,
          t.rubricId,
          actorId,
          actorId,
        );
      }
      for (const m of plan.metaTasks) insertMeta(m);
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

    async setTaskStartedAt(taskId, startedAt) {
      db.prepare(`UPDATE task SET started_at = ? WHERE id = ?`).run(startedAt, taskId);
    },

    async deleteTasks(taskIds) {
      // 下级在前删，免得上级的级联与逐条删除交错
      const del = db.prepare(`DELETE FROM task WHERE id = ?`);
      for (const id of [...taskIds].reverse()) del.run(id);
    },

    async createMetaTask(meta) {
      insertMeta(meta);
    },

    async updateMetaTask(metaTaskId, patch) {
      const statement = new UpdateBuilder('sqlite', 'meta_task')
        .set('name', patch.name)
        .set('phase', patch.phase)
        .set('sort_order', patch.sortOrder)
        .set('actor', patch.actor)
        .setJson('provides_json', patch.provides)
        .set('completion_mode', patch.completionMode)
        .setJson('notify_roles_json', patch.notifyRoles)
        .set('notify_at', patch.notifyAt)
        .set('notify_member_scope', patch.notifyMemberScope)
        .setJson('notify_admin_ids_json', patch.notifyAdminIds)
        .set('note', patch.note)
        .set('material_role', patch.materialRole)
        .setBoolean('is_required', patch.isRequired)
        .buildById(metaTaskId);
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },

    async deleteMetaTask(metaTaskId) {
      db.prepare(`DELETE FROM meta_task WHERE id = ?`).run(metaTaskId);
    },

    async listTaskItems(projectSetId) {
      const rows = db
        .prepare(
          `SELECT tp.* FROM task_item tp JOIN task t ON t.id = tp.task_id
           WHERE t.project_set_id = ? ORDER BY tp.task_id, tp.created_at, tp.project_id`,
        )
        .all(projectSetId) as Row[];
      return rows.map(mapTaskItemRow);
    },

    async addTaskItems(rows) {
      const ins = db.prepare(
        `INSERT INTO task_item (task_id, project_id) VALUES (?, ?)
         ON CONFLICT (task_id, project_id) DO NOTHING`,
      );
      for (const r of rows) ins.run(r.taskId, r.projectId);
    },

    async updateTaskItem(taskId, projectId, patch) {
      const sets: string[] = [];
      const args: unknown[] = [];
      const put = (col: string, v: unknown) => {
        if (v === undefined) return;
        sets.push(`${col} = ?`);
        args.push(v);
      };
      put('completed_at', patch.completedAt);
      put('completed_by', patch.completedBy);
      put('removed_at', patch.removedAt);
      put('removed_by', patch.removedBy);
      put('removed_reason', patch.removedReason);
      if (sets.length === 0) return;
      db.prepare(
        `UPDATE task_item SET ${sets.join(', ')} WHERE task_id = ? AND project_id = ?`,
      ).run(...(args as any[]), taskId, projectId);
    },

    async listMetaTaskProgress(projectSetId) {
      const rows = db
        .prepare(
          `SELECT p.* FROM meta_task_progress p
           JOIN meta_task m ON m.id = p.meta_task_id JOIN task t ON t.id = m.task_id
           WHERE t.project_set_id = ? ORDER BY p.completed_at, p.id`,
        )
        .all(projectSetId) as Row[];
      return rows.map(mapProgressRow);
    },

    async insertMetaTaskProgress(row) {
      db.prepare(
        `INSERT INTO meta_task_progress (id, meta_task_id, project_id, completed_at, completed_by, note)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(row.id, row.metaTaskId, row.projectId, row.completedAt, row.completedBy, row.note);
    },

    async deleteMetaTaskProgress(progressId) {
      db.prepare(`DELETE FROM meta_task_progress WHERE id = ?`).run(progressId);
    },
  };
}
