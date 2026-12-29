import type { Sql } from 'postgres';
import type { ReviewKindRepository } from '../../../../domain/src/ports/catalog.ts';
import type {
  CommonFlowRepository,
  MetaTaskTemplateRepository,
  ReviewModelRepository,
  TaskTemplateRepository,
} from '../../../../domain/src/ports/templates.ts';
import { reviewKindsFromTemplates } from '../../../../domain/src/review/kinds.ts';
import { createTemplateRowMappers } from '../template-row-mappers.ts';
import { UpdateBuilder } from '../update-builder.ts';
import { pgRowCodec } from './row-mappers.ts';

const { mapReviewModelRow, mapTaskTemplateRow, mapMetaTaskTemplateRow, mapCommonFlowRow } =
  createTemplateRowMappers(pgRowCodec);

/** 模板与目录的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createTemplateRepositories(q: Sql): {
  taskTemplates: TaskTemplateRepository;
  metaTaskTemplates: MetaTaskTemplateRepository;
  commonFlows: CommonFlowRepository;
  reviewKinds: ReviewKindRepository;
  reviewModels: ReviewModelRepository;
} {
  const taskTemplates: TaskTemplateRepository = {
    async listTaskTemplates() {
      const rows = await q<Record<string, any>[]>`SELECT * FROM task_template`;
      return rows.map(mapTaskTemplateRow);
    },

    async findTaskTemplate(code) {
      const rows = await q<Record<string, any>[]>`SELECT * FROM task_template WHERE code = ${code}`;
      return rows[0] ? mapTaskTemplateRow(rows[0]) : undefined;
    },

    async createTaskTemplate(t) {
      await q`
        INSERT INTO task_template (code, name, task_kind, parent_code, sort_order, is_required,
          predecessor_codes_json, check_kind, confirm_options_json, exit_codes_json, default_review_model_id,
          default_rubric_id, default_material_set_code, uses_common_flow, preset_meta_tasks_json,
          is_active, updated_by)
        VALUES (${t.code}, ${t.name}, ${t.taskKind}, ${t.parentCode}, ${t.sortOrder}, ${t.isRequired},
          ${JSON.stringify(t.predecessorCodes)}::text::jsonb, ${t.checkKind},
          ${JSON.stringify(t.confirmOptions)}::text::jsonb, ${JSON.stringify(t.exitCodes)}::text::jsonb,
          ${t.defaultReviewModelId}, ${t.defaultRubricId}, ${t.defaultMaterialSetCode}, ${t.usesCommonFlow},
          ${JSON.stringify(t.presetMetaTasks)}::text::jsonb, ${t.isActive}, ${t.actorId})
      `;
    },

    async updateTaskTemplate(code, f, actorId) {
      const statement = new UpdateBuilder('postgres', 'task_template')
        .set('name', f.name)
        .set('task_kind', f.taskKind)
        .set('parent_code', f.parentCode)
        .set('sort_order', f.sortOrder)
        .setBoolean('is_required', f.isRequired)
        .setJson('predecessor_codes_json', f.predecessorCodes)
        .set('check_kind', f.checkKind)
        .setJson('confirm_options_json', f.confirmOptions)
        .setJson('exit_codes_json', f.exitCodes)
        .set('default_review_model_id', f.defaultReviewModelId)
        .set('default_rubric_id', f.defaultRubricId)
        .set('default_material_set_code', f.defaultMaterialSetCode)
        .setBoolean('uses_common_flow', f.usesCommonFlow)
        .setJson('preset_meta_tasks_json', f.presetMetaTasks)
        .setBoolean('is_active', f.isActive)
        .set('updated_by', actorId)
        .buildByKey('code', code);
      await q.unsafe(statement.sql, statement.args as any[]);
    },
  };

  const metaTaskTemplates: MetaTaskTemplateRepository = {
    async listMetaTaskTemplates() {
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM meta_task_template ORDER BY sort_order ASC, code ASC
      `;
      return rows.map(mapMetaTaskTemplateRow);
    },

    async findMetaTaskTemplate(code) {
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM meta_task_template WHERE code = ${code}
      `;
      return rows[0] ? mapMetaTaskTemplateRow(rows[0]) : undefined;
    },

    async createMetaTaskTemplate(m) {
      await q`
        INSERT INTO meta_task_template (code, name, actor, provides_json, cites_json, condition,
          completion_mode, notify_roles_json, notify_at, note, material_role, sort_order, is_active,
          updated_by)
        VALUES (${m.code}, ${m.name}, ${m.actor}, ${JSON.stringify(m.provides)}::text::jsonb,
          ${JSON.stringify(m.cites)}::text::jsonb, ${m.condition}, ${m.completionMode},
          ${JSON.stringify(m.notifyRoles)}::text::jsonb, ${m.notifyAt}, ${m.note}, ${m.materialRole},
          ${m.sortOrder},
          ${m.isActive}, ${m.actorId})
      `;
    },

    async updateMetaTaskTemplate(code, f, actorId) {
      const statement = new UpdateBuilder('postgres', 'meta_task_template')
        .set('name', f.name)
        .set('actor', f.actor)
        .setJson('provides_json', f.provides)
        .setJson('cites_json', f.cites)
        .set('condition', f.condition)
        .set('completion_mode', f.completionMode)
        .setJson('notify_roles_json', f.notifyRoles)
        .set('notify_at', f.notifyAt)
        .set('note', f.note)
        .set('material_role', f.materialRole)
        .set('sort_order', f.sortOrder)
        .setBoolean('is_active', f.isActive)
        .set('updated_by', actorId)
        .buildByKey('code', code);
      await q.unsafe(statement.sql, statement.args as any[]);
    },
  };

  const commonFlows: CommonFlowRepository = {
    async listCommonFlows() {
      const rows = await q<Record<string, any>[]>`SELECT * FROM common_flow ORDER BY task_kind`;
      return rows.map(mapCommonFlowRow);
    },

    async saveCommonFlow(taskKind, presets, actorId) {
      const statement = new UpdateBuilder('postgres', 'common_flow')
        .setJson('preset_meta_tasks_json', presets)
        .set('updated_by', actorId)
        .buildByKey('task_kind', taskKind);
      await q.unsafe(statement.sql, statement.args as any[]);
    },
  };

  const reviewKinds: ReviewKindRepository = {
    async listReviewKinds(includeInactive) {
      const kinds = reviewKindsFromTemplates(await taskTemplates.listTaskTemplates());
      return includeInactive ? kinds : kinds.filter((k) => k.isActive);
    },
    async findReviewKind(kindCode) {
      const kinds = reviewKindsFromTemplates(await taskTemplates.listTaskTemplates());
      return kinds.find((k) => k.kindCode === kindCode);
    },
  };

  const reviewModels: ReviewModelRepository = {
    async listReviewModels(includeInactive) {
      const rows = includeInactive
        ? await q<Record<string, any>[]>`
            SELECT * FROM review_model ORDER BY sort_order ASC, code ASC
          `
        : await q<Record<string, any>[]>`
            SELECT * FROM review_model WHERE is_active = true ORDER BY sort_order ASC, code ASC
          `;
      return rows.map(mapReviewModelRow);
    },

    async findReviewModelById(id) {
      const rows = await q<Record<string, any>[]>`SELECT * FROM review_model WHERE id = ${id}`;
      return rows[0] ? mapReviewModelRow(rows[0]) : undefined;
    },

    async listReviewModelCodes() {
      const rows = await q<{ code: string }[]>`SELECT code FROM review_model`;
      return rows.map((r) => r.code);
    },

    async createReviewModel(m) {
      await q`
        INSERT INTO review_model (id, code, name, nature, review_mode, required_experts, max_rounds,
          score_caps_json, allow_revoke, confirm_basis, description, is_active, sort_order, updated_by)
        VALUES (${m.id}, ${m.code}, ${m.name}, ${m.nature}, ${m.reviewMode}, ${m.requiredExperts},
          ${m.maxRounds}, ${JSON.stringify(m.scoreCaps)}::text::jsonb, ${m.allowRevoke},
          ${m.confirmBasis}, ${m.description}, ${m.isActive}, ${m.sortOrder}, ${m.actorId})
      `;
    },

    async updateReviewModel(id, f, actorId) {
      const statement = new UpdateBuilder('postgres', 'review_model')
        .set('name', f.name)
        .set('nature', f.nature)
        .set('review_mode', f.reviewMode)
        .set('required_experts', f.requiredExperts)
        .set('max_rounds', f.maxRounds)
        .setJson('score_caps_json', f.scoreCaps)
        .setBoolean('allow_revoke', f.allowRevoke)
        .set('confirm_basis', f.confirmBasis)
        .set('description', f.description)
        .setBoolean('is_active', f.isActive)
        .set('sort_order', f.sortOrder)
        .set('updated_by', actorId)
        .buildById(id);
      await q.unsafe(statement.sql, statement.args as any[]);
    },
  };
  return { taskTemplates, metaTaskTemplates, commonFlows, reviewKinds, reviewModels };
}
