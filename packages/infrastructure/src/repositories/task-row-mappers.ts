import type { TaskConfig } from '../../../domain/src/common/extensions.ts';
import type { MaterialSubmitter } from '../../../domain/src/materials/material-kinds.ts';
import type {
  CompletionMode,
  MaterialRole,
  MetaTaskActor,
  MetaTaskCondition,
  MetaTaskPhase,
  NotifyAt,
  NotifyRole,
} from '../../../domain/src/tasks/meta-task-templates.ts';
import type { CheckKind, TaskKind } from '../../../domain/src/tasks/task-templates.ts';
import type { MetaTaskProgress, TaskItem } from '../../../domain/src/tasks/progress.ts';
import type {
  MaterialList,
  MaterialListStatus,
  MetaTask,
  NotifyMemberScope,
  Task,
} from '../../../domain/src/tasks/tasks.ts';
import type { RowCodec } from './row-mappers.ts';

type Row = Record<string, any>;

/** 项目集任务、元任务、材料清单与完成情况的行转换，两种数据库共用一份，差异由 RowCodec 提供。 */
export function createTaskRowMappers(c: RowCodec) {
  const strings = (column: string, raw: unknown): string[] => {
    const v = c.json<unknown[]>(column, raw, []);
    return Array.isArray(v) ? v.map((x) => String(x)) : [];
  };

  function mapTaskRow(r: Row): Task {
    return {
      id: String(r.id),
      projectSetId: String(r.project_set_id),
      templateCode: r.template_code,
      parentId: r.parent_id ? String(r.parent_id) : null,
      name: r.name,
      taskKind: r.task_kind as TaskKind,
      checkKind: (r.check_kind ?? null) as CheckKind | null,
      sortOrder: Number(r.sort_order ?? 1),
      isRequired: Boolean(r.is_required),
      confirmOptions: strings('task.confirm_options_json', r.confirm_options_json),
      config: c.json<TaskConfig>('task.config_json', r.config_json, {}),
      exitTaskIds: strings('task.exit_task_ids_json', r.exit_task_ids_json),
      predecessorIds: strings('task.predecessor_ids_json', r.predecessor_ids_json),
      reviewModelId: r.review_model_id ? String(r.review_model_id) : null,
      rubricId: r.rubric_id ? String(r.rubric_id) : null,
      startedAt: c.time(r.started_at),
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  function mapMetaTaskRow(r: Row): MetaTask {
    return {
      id: String(r.id),
      taskId: String(r.task_id),
      templateCode: r.template_code ?? null,
      phase: (r.phase ?? null) as MetaTaskPhase | null,
      sortOrder: Number(r.sort_order ?? 1),
      name: r.name,
      actor: r.actor as MetaTaskActor,
      provides: strings('meta_task.provides_json', r.provides_json),
      cites: strings('meta_task.cites_json', r.cites_json),
      condition: (r.condition ?? null) as MetaTaskCondition | null,
      completionMode: r.completion_mode as CompletionMode,
      notifyRoles: strings('meta_task.notify_roles_json', r.notify_roles_json) as NotifyRole[],
      notifyAt: (r.notify_at ?? null) as NotifyAt | null,
      notifyMemberScope: (r.notify_member_scope ?? 'ALL') as NotifyMemberScope,
      notifyAdminIds: strings('meta_task.notify_admin_ids_json', r.notify_admin_ids_json),
      note: r.note ?? null,
      materialRole: (r.material_role ?? null) as MaterialRole | null,
      isRequired: Boolean(r.is_required),
    };
  }

  function mapTaskItemRow(r: Row): TaskItem {
    return {
      taskId: String(r.task_id),
      projectId: String(r.project_id),
      completedAt: c.time(r.completed_at),
      completedBy: r.completed_by ? String(r.completed_by) : null,
      removedAt: c.time(r.removed_at),
      removedBy: r.removed_by ? String(r.removed_by) : null,
      removedReason: r.removed_reason ?? null,
    };
  }

  function mapProgressRow(r: Row): MetaTaskProgress {
    return {
      id: String(r.id),
      metaTaskId: String(r.meta_task_id),
      projectId: r.project_id ? String(r.project_id) : null,
      completedAt: c.timeRequired(r.completed_at),
      completedBy: r.completed_by ? String(r.completed_by) : null,
      note: r.note ?? null,
    };
  }

  function mapMaterialListRows(lists: Row[], entries: Row[]): MaterialList[] {
    const byList = new Map<string, Row[]>();
    for (const e of entries) {
      const key = String(e.list_id);
      const list = byList.get(key) ?? [];
      list.push(e);
      byList.set(key, list);
    }
    return lists.map((l) => ({
      id: String(l.id),
      taskId: String(l.task_id),
      sourceSetCode: l.source_set_code ?? null,
      status: l.status as MaterialListStatus,
      publishedAt: c.time(l.published_at),
      entries: (byList.get(String(l.id)) ?? [])
        .sort((a, b) => Number(a.seq) - Number(b.seq))
        .map((e) => ({
          materialKindCode: e.material_kind_code,
          submitter: e.submitter as MaterialSubmitter,
          required: Boolean(e.required),
          note: e.note ?? null,
        })),
    }));
  }

  return { mapTaskRow, mapMetaTaskRow, mapMaterialListRows, mapTaskItemRow, mapProgressRow };
}
