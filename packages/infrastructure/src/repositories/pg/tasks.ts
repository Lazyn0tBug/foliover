import type { Sql } from 'postgres';
import type { TaskRepository } from '../../../../domain/src/ports/tasks.ts';
import { createTaskRowMappers } from '../task-row-mappers.ts';
import { UpdateBuilder } from '../update-builder.ts';
import { pgRowCodec } from './row-mappers.ts';

const { mapTaskRow, mapMetaTaskRow, mapMaterialListRows } = createTaskRowMappers(pgRowCodec);

type Row = Record<string, any>;
const json = (v: unknown) => JSON.stringify(v);

/** 项目集任务的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createTaskRepository(q: Sql): TaskRepository {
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

    async createTasks(plan, actorId) {
      for (const t of plan.tasks) {
        await q`
          INSERT INTO task (id, project_set_id, template_code, parent_id, name, task_kind, check_kind,
            sort_order, is_required, confirm_options_json, exit_task_ids_json, predecessor_ids_json,
            review_model_id, rubric_id, allow_late_join, created_by, updated_by)
          VALUES (${t.id}, ${t.projectSetId}, ${t.templateCode}, ${t.parentId}, ${t.name}, ${t.taskKind},
            ${t.checkKind}, ${t.sortOrder}, ${t.isRequired}, ${json(t.confirmOptions)}::text::jsonb,
            ${json(t.exitTaskIds)}::text::jsonb, ${json(t.predecessorIds)}::text::jsonb,
            ${t.reviewModelId}, ${t.rubricId}, ${t.allowLateJoin}, ${actorId}, ${actorId})`;
      }
      for (const m of plan.metaTasks) {
        await q`
          INSERT INTO meta_task (id, task_id, template_code, phase, sort_order, name, actor,
            provides_json, cites_json, condition, completion_mode, notify_roles_json, notify_at, note)
          VALUES (${m.id}, ${m.taskId}, ${m.templateCode}, ${m.phase}, ${m.sortOrder}, ${m.name}, ${m.actor},
            ${json(m.provides)}::text::jsonb, ${json(m.cites)}::text::jsonb, ${m.condition},
            ${m.completionMode}, ${json(m.notifyRoles)}::text::jsonb, ${m.notifyAt}, ${m.note})`;
      }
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

    async deleteTasks(taskIds) {
      if (taskIds.length === 0) return;
      await q`DELETE FROM task WHERE id IN ${q(taskIds)}`;
    },
  };
}
