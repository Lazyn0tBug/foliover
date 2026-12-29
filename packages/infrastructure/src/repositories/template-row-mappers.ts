import type {
  ConfirmBasis,
  ReviewMode,
  ReviewModel,
  ReviewNature,
} from '../../../domain/src/review/review-models.ts';
import type {
  CommonFlow,
  CommonFlowKind,
  CompletionMode,
  MetaTaskActor,
  MetaTaskCondition,
  MetaTaskTemplate,
  NotifyAt,
  NotifyRole,
  PresetMetaTask,
} from '../../../domain/src/tasks/meta-task-templates.ts';
import type {
  CheckKind,
  TaskKind,
  TaskTemplate,
} from '../../../domain/src/tasks/task-templates.ts';
import type { RowCodec } from './row-mappers.ts';

/** 模板与目录的行转换，两种数据库共用一份，差异由 RowCodec 提供（见 row-mappers.ts）。 */
export function createTemplateRowMappers(c: RowCodec) {
  function mapReviewModelRow(r: Record<string, any>): ReviewModel {
    const caps = c.json<unknown[]>('review_model.score_caps_json', r.score_caps_json, []);
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      nature: r.nature as ReviewNature,
      reviewMode: r.review_mode as ReviewMode,
      requiredExperts:
        r.required_experts === null || r.required_experts === undefined
          ? null
          : Number(r.required_experts),
      maxRounds: Number(r.max_rounds),
      scoreCaps: Array.isArray(caps) ? caps.map((x) => (x === null ? null : Number(x))) : [],
      allowRevoke: Boolean(r.allow_revoke),
      confirmBasis: r.confirm_basis as ConfirmBasis,
      description: r.description ?? null,
      isActive: Boolean(r.is_active),
      sortOrder: Number(r.sort_order ?? 1),
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  const strings = (column: string, raw: unknown): string[] => {
    const v = c.json<unknown[]>(column, raw, []);
    return Array.isArray(v) ? v.map((x) => String(x)) : [];
  };

  const presetsOf = (column: string, raw: unknown): PresetMetaTask[] => {
    const presets = c.json<unknown[]>(column, raw, []);
    return Array.isArray(presets)
      ? presets.map((x) => {
          const item = (x ?? {}) as Record<string, unknown>;
          return {
            metaTaskCode: String(item.metaTaskCode ?? ''),
            phase: (item.phase ?? null) as PresetMetaTask['phase'],
            sortOrder: Number(item.sortOrder ?? 1),
          };
        })
      : [];
  };

  function mapTaskTemplateRow(r: Record<string, any>): TaskTemplate {
    return {
      code: r.code,
      name: r.name,
      taskKind: r.task_kind as TaskKind,
      parentCode: r.parent_code ?? null,
      sortOrder: Number(r.sort_order ?? 1),
      checkKind: (r.check_kind ?? null) as CheckKind | null,
      confirmOptions: strings('task_template.confirm_options_json', r.confirm_options_json),
      exitCodes: strings('task_template.exit_codes_json', r.exit_codes_json),
      defaultReviewModelId: r.default_review_model_id ?? null,
      defaultRubricId: r.default_rubric_id ?? null,
      allowLateJoin: Boolean(r.allow_late_join),
      usesCommonFlow: Boolean(r.uses_common_flow),
      presetMetaTasks: presetsOf('task_template.preset_meta_tasks_json', r.preset_meta_tasks_json),
      isActive: Boolean(r.is_active),
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  function mapMetaTaskTemplateRow(r: Record<string, any>): MetaTaskTemplate {
    return {
      code: r.code,
      name: r.name,
      actor: r.actor as MetaTaskActor,
      provides: strings('meta_task_template.provides_json', r.provides_json),
      cites: strings('meta_task_template.cites_json', r.cites_json),
      condition: (r.condition ?? null) as MetaTaskCondition | null,
      completionMode: r.completion_mode as CompletionMode,
      notifyRoles: strings(
        'meta_task_template.notify_roles_json',
        r.notify_roles_json,
      ) as NotifyRole[],
      notifyAt: (r.notify_at ?? null) as NotifyAt | null,
      note: r.note ?? null,
      sortOrder: Number(r.sort_order ?? 1),
      isActive: Boolean(r.is_active),
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  function mapCommonFlowRow(r: Record<string, any>): CommonFlow {
    return {
      taskKind: r.task_kind as CommonFlowKind,
      presetMetaTasks: presetsOf('common_flow.preset_meta_tasks_json', r.preset_meta_tasks_json),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  return { mapReviewModelRow, mapTaskTemplateRow, mapMetaTaskTemplateRow, mapCommonFlowRow };
}
