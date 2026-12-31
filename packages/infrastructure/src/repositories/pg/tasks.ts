import type { Sql } from 'postgres';
import type { TaskRepository } from '../../../../domain/src/ports/tasks.ts';
import type { MetaTask } from '../../../../domain/src/tasks/tasks.ts';
import { createTaskRowMappers } from '../task-row-mappers.ts';
import { UpdateBuilder } from '../update-builder.ts';
import { pgRowCodec } from './row-mappers.ts';

const { mapTaskRow, mapMetaTaskRow, mapMaterialListRows, mapTaskItemRow, mapProgressRow } =
  createTaskRowMappers(pgRowCodec);

type Row = Record<string, any>;
const json = (v: unknown) => JSON.stringify(v);

/** 项目集任务的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createTaskRepository(q: Sql): TaskRepository {
  const insertMeta = async (m: MetaTask) => {
    await q`
      INSERT INTO meta_task (id, task_id, template_code, phase, sort_order, name, actor,
        provides_json, cites_json, condition, completion_mode, notify_roles_json, notify_at,
        notify_member_scope, notify_admin_ids_json, note, material_role, is_required)
      VALUES (${m.id}, ${m.taskId}, ${m.templateCode}, ${m.phase}, ${m.sortOrder}, ${m.name}, ${m.actor},
        ${json(m.provides)}::text::jsonb, ${json(m.cites)}::text::jsonb, ${m.condition},
        ${m.completionMode}, ${json(m.notifyRoles)}::text::jsonb, ${m.notifyAt},
        ${m.notifyMemberScope}, ${json(m.notifyAdminIds)}::text::jsonb, ${m.note}, ${m.materialRole},
        ${m.isRequired})`;
  };

  return {
    async listTasks(projectSetId) {
      const rows = await q<Row[]>`
        SELECT * FROM task WHERE project_set_id = ${projectSetId} ORDER BY sort_order, created_at, id`;
      return rows.map(mapTaskRow);
    },

    async findTask(taskId) {
      const rows = await q<Row[]>`SELECT * FROM task WHERE id = ${taskId}`;
      return rows[0] ? mapTaskRow(rows[0]) : undefined;
    },

    async listMetaTasks(projectSetId) {
      const rows = await q<Row[]>`
        SELECT m.* FROM meta_task m JOIN task t ON t.id = m.task_id
        WHERE t.project_set_id = ${projectSetId} ORDER BY m.task_id, m.phase, m.sort_order, m.created_at`;
      return rows.map(mapMetaTaskRow);
    },

    async listMaterialLists(projectSetId) {
      const lists = await q<Row[]>`
        SELECT l.* FROM material_list l JOIN task t ON t.id = l.task_id WHERE t.project_set_id = ${projectSetId}`;
      const entries = await q<Row[]>`
        SELECT e.* FROM material_list_entry e
        JOIN material_list l ON l.id = e.list_id JOIN task t ON t.id = l.task_id
        WHERE t.project_set_id = ${projectSetId} ORDER BY e.list_id, e.seq`;
      return mapMaterialListRows(lists, entries);
    },

    async replaceMaterialListEntries(listId, entries) {
      await q`DELETE FROM material_list_entry WHERE list_id = ${listId}`;
      for (const [i, e] of entries.entries()) {
        await q`
          INSERT INTO material_list_entry (list_id, seq, material_kind_code, submitter, required, note)
          VALUES (${listId}, ${i + 1}, ${e.materialKindCode}, ${e.submitter}, ${e.required}, ${e.note})`;
      }
      await q`UPDATE material_list SET updated_at = now() WHERE id = ${listId}`;
    },

    async setMaterialListPublished(listId, publishedAt) {
      await q`
        UPDATE material_list SET status = ${publishedAt ? 'PUBLISHED' : 'EDITING'},
          published_at = ${publishedAt}, updated_at = now()
        WHERE id = ${listId}`;
    },

    async createTasks(plan, actorId) {
      for (const t of plan.tasks) {
        await q`
          INSERT INTO task (id, project_set_id, template_code, parent_id, name, task_kind, check_kind,
            sort_order, is_required, confirm_options_json, config_json, exit_task_ids_json, predecessor_ids_json,
            review_model_id, rubric_id, created_by, updated_by)
          VALUES (${t.id}, ${t.projectSetId}, ${t.templateCode}, ${t.parentId}, ${t.name}, ${t.taskKind},
            ${t.checkKind}, ${t.sortOrder}, ${t.isRequired}, ${json(t.confirmOptions)}::text::jsonb,
            ${json(t.config ?? {})}::text::jsonb,
            ${json(t.exitTaskIds)}::text::jsonb, ${json(t.predecessorIds)}::text::jsonb,
            ${t.reviewModelId}, ${t.rubricId}, ${actorId}, ${actorId})`;
      }
      for (const m of plan.metaTasks) await insertMeta(m);
      for (const l of plan.materialLists) {
        await q`
          INSERT INTO material_list (id, task_id, source_set_code, status)
          VALUES (${l.id}, ${l.taskId}, ${l.sourceSetCode}, ${l.status})`;
        for (const [i, e] of l.entries.entries()) {
          await q`
            INSERT INTO material_list_entry (list_id, seq, material_kind_code, submitter, required, note)
            VALUES (${l.id}, ${i + 1}, ${e.materialKindCode}, ${e.submitter}, ${e.required}, ${e.note})`;
        }
      }
    },

    async updateTask(taskId, patch, actorId) {
      const statement = new UpdateBuilder('postgres', 'task')
        .set('name', patch.name)
        .set('sort_order', patch.sortOrder)
        .setBoolean('is_required', patch.isRequired)
        .setJson('predecessor_ids_json', patch.predecessorIds)
        .set('review_model_id', patch.reviewModelId)
        .set('rubric_id', patch.rubricId)
        .set('updated_by', actorId)
        .buildById(taskId);
      await q.unsafe(statement.sql, statement.args as any[]);
    },

    async setTaskStartedAt(taskId, startedAt) {
      await q`UPDATE task SET started_at = ${startedAt}::timestamptz WHERE id = ${taskId}`;
    },

    async deleteTasks(taskIds) {
      if (taskIds.length === 0) return;
      await q`DELETE FROM task WHERE id IN ${q(taskIds)}`;
    },

    async createMetaTask(meta) {
      await insertMeta(meta);
    },

    async updateMetaTask(metaTaskId, patch) {
      const statement = new UpdateBuilder('postgres', 'meta_task')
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
      await q.unsafe(statement.sql, statement.args as any[]);
    },

    async deleteMetaTask(metaTaskId) {
      await q`DELETE FROM meta_task WHERE id = ${metaTaskId}`;
    },

    async listTaskItems(projectSetId) {
      const rows = await q<Row[]>`
        SELECT tp.* FROM task_item tp JOIN task t ON t.id = tp.task_id
        WHERE t.project_set_id = ${projectSetId} ORDER BY tp.task_id, tp.created_at, tp.project_id`;
      return rows.map(mapTaskItemRow);
    },

    async addTaskItems(rows) {
      for (const r of rows) {
        await q`
          INSERT INTO task_item (task_id, project_id) VALUES (${r.taskId}, ${r.projectId})
          ON CONFLICT (task_id, project_id) DO NOTHING`;
      }
    },

    async updateTaskItem(taskId, projectId, patch) {
      const has = (k: keyof typeof patch) => patch[k] !== undefined;
      if (has('completedAt') || has('completedBy')) {
        await q`
          UPDATE task_item SET completed_at = ${patch.completedAt ?? null}::timestamptz,
            completed_by = ${patch.completedBy ?? null}
          WHERE task_id = ${taskId} AND project_id = ${projectId}`;
      }
      if (has('removedAt') || has('removedBy') || has('removedReason')) {
        await q`
          UPDATE task_item SET removed_at = ${patch.removedAt ?? null}::timestamptz,
            removed_by = ${patch.removedBy ?? null}, removed_reason = ${patch.removedReason ?? null}
          WHERE task_id = ${taskId} AND project_id = ${projectId}`;
      }
    },

    async listMetaTaskProgress(projectSetId) {
      const rows = await q<Row[]>`
        SELECT p.* FROM meta_task_progress p
        JOIN meta_task m ON m.id = p.meta_task_id JOIN task t ON t.id = m.task_id
        WHERE t.project_set_id = ${projectSetId} ORDER BY p.completed_at, p.id`;
      return rows.map(mapProgressRow);
    },

    async insertMetaTaskProgress(row) {
      await q`
        INSERT INTO meta_task_progress (id, meta_task_id, project_id, completed_at, completed_by, note)
        VALUES (${row.id}, ${row.metaTaskId}, ${row.projectId}, ${row.completedAt}::timestamptz,
          ${row.completedBy}, ${row.note})`;
    },

    async deleteMetaTaskProgress(progressId) {
      await q`DELETE FROM meta_task_progress WHERE id = ${progressId}`;
    },
  };
}
