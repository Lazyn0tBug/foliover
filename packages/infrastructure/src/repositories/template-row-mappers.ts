import type { TaskConfig } from '../../../domain/src/common/extensions.ts';
import type {
  MaterialKind,
  MaterialSubmitter,
} from '../../../domain/src/materials/material-kinds.ts';
import type { MaterialSet, MaterialSetEntry } from '../../../domain/src/materials/material-sets.ts';
import type { StageCode } from '../../../domain/src/research/stages.ts';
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
  MaterialRole,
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
      maxRounds: r.max_rounds === null || r.max_rounds === undefined ? null : Number(r.max_rounds),
      scoreCaps: Array.isArray(caps) ? caps.map((x) => (x === null ? null : Number(x))) : [],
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
      isRequired: Boolean(r.is_required),
      predecessorCodes: strings('task_template.predecessor_codes_json', r.predecessor_codes_json),
      checkKind: (r.check_kind ?? null) as CheckKind | null,
      confirmOptions: strings('task_template.confirm_options_json', r.confirm_options_json),
      config: c.json<TaskConfig>('task_template.config_json', r.config_json, {}),
      exitCodes: strings('task_template.exit_codes_json', r.exit_codes_json),
      defaultReviewModelId: r.default_review_model_id ?? null,
      defaultRubricId: r.default_rubric_id ?? null,
      defaultMaterialSetCode: r.default_material_set_code ?? null,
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
      materialRole: (r.material_role ?? null) as MaterialRole | null,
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

  function mapMaterialKindRow(r: Record<string, any>): MaterialKind {
    return {
      code: r.code,
      name: r.name,
      tags: strings('material_kind.tags_json', r.tags_json),
      defaultSubmitter: r.default_submitter as MaterialSubmitter,
      suggestedStages: strings(
        'material_kind.suggested_stages_json',
        r.suggested_stages_json,
      ) as StageCode[],
      suggestedTaskKinds: strings(
        'material_kind.suggested_task_kinds_json',
        r.suggested_task_kinds_json,
      ) as TaskKind[],
      condition: (r.condition ?? null) as MetaTaskCondition | null,
      note: r.note ?? null,
      sortOrder: Number(r.sort_order ?? 1),
      isActive: Boolean(r.is_active),
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  function mapMaterialSetEntryRow(r: Record<string, any>): MaterialSetEntry {
    return {
      materialKindCode: r.material_kind_code,
      required: Boolean(r.required),
      note: r.note ?? null,
    };
  }

  /** 材料集与它的条目（条目已按 set_code、seq 排好） */
  function mapMaterialSetRows(
    sets: Record<string, any>[],
    entries: Record<string, any>[],
  ): MaterialSet[] {
    const bySet = new Map<string, MaterialSetEntry[]>();
    for (const e of entries) {
      bySet.set(e.set_code, [...(bySet.get(e.set_code) ?? []), mapMaterialSetEntryRow(e)]);
    }
    return sets.map((r) => ({
      code: r.code,
      name: r.name,
      description: r.description ?? null,
      entries: bySet.get(r.code) ?? [],
      sortOrder: Number(r.sort_order ?? 1),
      isActive: Boolean(r.is_active),
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    }));
  }

  return {
    mapReviewModelRow,
    mapTaskTemplateRow,
    mapMetaTaskTemplateRow,
    mapCommonFlowRow,
    mapMaterialKindRow,
    mapMaterialSetRows,
  };
}
