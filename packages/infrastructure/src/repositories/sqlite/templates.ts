import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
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
import { sqliteRowCodec } from './row-mappers.ts';

const { mapReviewModelRow, mapTaskTemplateRow, mapMetaTaskTemplateRow, mapCommonFlowRow } =
  createTemplateRowMappers(sqliteRowCodec);

/** 模板与目录的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createTemplateRepositories(db: DbClient): {
  taskTemplates: TaskTemplateRepository;
  metaTaskTemplates: MetaTaskTemplateRepository;
  commonFlows: CommonFlowRepository;
  reviewKinds: ReviewKindRepository;
  reviewModels: ReviewModelRepository;
} {
  const taskTemplates: TaskTemplateRepository = {
    async listTaskTemplates() {
      const rows = db.prepare(`SELECT * FROM task_template`).all() as Array<Record<string, any>>;
      return rows.map(mapTaskTemplateRow);
    },

    async findTaskTemplate(code) {
      const row = db.prepare(`SELECT * FROM task_template WHERE code = ?`).get(code) as
        | Record<string, any>
        | undefined;
      return row ? mapTaskTemplateRow(row) : undefined;
    },

    async createTaskTemplate(t) {
      db.prepare(
        `INSERT INTO task_template (code, name, task_kind, parent_code, sort_order, is_required,
           predecessor_codes_json, check_kind, confirm_options_json, exit_codes_json, default_review_model_id,
           default_rubric_id, default_material_set_code, allow_late_join, uses_common_flow, preset_meta_tasks_json,
           is_active, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        t.code,
        t.name,
        t.taskKind,
        t.parentCode,
        t.sortOrder,
        t.isRequired ? 1 : 0,
        JSON.stringify(t.predecessorCodes),
        t.checkKind,
        JSON.stringify(t.confirmOptions),
        JSON.stringify(t.exitCodes),
        t.defaultReviewModelId,
        t.defaultRubricId,
        t.defaultMaterialSetCode,
        t.allowLateJoin ? 1 : 0,
        t.usesCommonFlow ? 1 : 0,
        JSON.stringify(t.presetMetaTasks),
        t.isActive ? 1 : 0,
        t.actorId,
      );
    },

    async updateTaskTemplate(code, f, actorId) {
      const statement = new UpdateBuilder('sqlite', 'task_template')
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
        .setBoolean('allow_late_join', f.allowLateJoin)
        .setBoolean('uses_common_flow', f.usesCommonFlow)
        .setJson('preset_meta_tasks_json', f.presetMetaTasks)
        .setBoolean('is_active', f.isActive)
        .set('updated_by', actorId)
        .buildByKey('code', code);
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },
  };

  const metaTaskTemplates: MetaTaskTemplateRepository = {
    async listMetaTaskTemplates() {
      const rows = db
        .prepare(`SELECT * FROM meta_task_template ORDER BY sort_order ASC, code ASC`)
        .all() as Array<Record<string, any>>;
      return rows.map(mapMetaTaskTemplateRow);
    },

    async findMetaTaskTemplate(code) {
      const row = db.prepare(`SELECT * FROM meta_task_template WHERE code = ?`).get(code) as
        | Record<string, any>
        | undefined;
      return row ? mapMetaTaskTemplateRow(row) : undefined;
    },

    async createMetaTaskTemplate(m) {
      db.prepare(
        `INSERT INTO meta_task_template (code, name, actor, provides_json, cites_json, condition,
           completion_mode, notify_roles_json, notify_at, note, sort_order, is_active, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        m.code,
        m.name,
        m.actor,
        JSON.stringify(m.provides),
        JSON.stringify(m.cites),
        m.condition,
        m.completionMode,
        JSON.stringify(m.notifyRoles),
        m.notifyAt,
        m.note,
        m.sortOrder,
        m.isActive ? 1 : 0,
        m.actorId,
      );
    },

    async updateMetaTaskTemplate(code, f, actorId) {
      const statement = new UpdateBuilder('sqlite', 'meta_task_template')
        .set('name', f.name)
        .set('actor', f.actor)
        .setJson('provides_json', f.provides)
        .setJson('cites_json', f.cites)
        .set('condition', f.condition)
        .set('completion_mode', f.completionMode)
        .setJson('notify_roles_json', f.notifyRoles)
        .set('notify_at', f.notifyAt)
        .set('note', f.note)
        .set('sort_order', f.sortOrder)
        .setBoolean('is_active', f.isActive)
        .set('updated_by', actorId)
        .buildByKey('code', code);
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },
  };

  const commonFlows: CommonFlowRepository = {
    async listCommonFlows() {
      const rows = db.prepare(`SELECT * FROM common_flow ORDER BY task_kind`).all() as Array<
        Record<string, any>
      >;
      return rows.map(mapCommonFlowRow);
    },

    async saveCommonFlow(taskKind, presets, actorId) {
      const statement = new UpdateBuilder('sqlite', 'common_flow')
        .setJson('preset_meta_tasks_json', presets)
        .set('updated_by', actorId)
        .buildByKey('task_kind', taskKind);
      db.prepare(statement.sql).run(...(statement.args as any[]));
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
      const rows = db
        .prepare(
          `SELECT * FROM review_model
           ${includeInactive ? '' : 'WHERE is_active = 1'}
           ORDER BY sort_order ASC, code ASC`,
        )
        .all() as Array<Record<string, any>>;
      return rows.map(mapReviewModelRow);
    },

    async findReviewModelById(id) {
      const row = db.prepare(`SELECT * FROM review_model WHERE id = ?`).get(id) as
        | Record<string, any>
        | undefined;
      return row ? mapReviewModelRow(row) : undefined;
    },

    async listReviewModelCodes() {
      const rows = db.prepare(`SELECT code FROM review_model`).all() as Array<{ code: string }>;
      return rows.map((r) => r.code);
    },

    async createReviewModel(m) {
      db.prepare(
        `INSERT INTO review_model (id, code, name, nature, review_mode, required_experts, max_rounds,
           score_caps_json, allow_revoke, confirm_basis, description, is_active, sort_order, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        m.id,
        m.code,
        m.name,
        m.nature,
        m.reviewMode,
        m.requiredExperts,
        m.maxRounds,
        JSON.stringify(m.scoreCaps),
        m.allowRevoke ? 1 : 0,
        m.confirmBasis,
        m.description,
        m.isActive ? 1 : 0,
        m.sortOrder,
        m.actorId,
      );
    },

    async updateReviewModel(id, f, actorId) {
      const statement = new UpdateBuilder('sqlite', 'review_model')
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
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },
  };
  return { taskTemplates, metaTaskTemplates, commonFlows, reviewKinds, reviewModels };
}
