import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { ReviewModelRepository } from '../../../../domain/src/ports/templates.ts';
import { createTemplateRowMappers } from '../template-row-mappers.ts';
import { UpdateBuilder } from '../update-builder.ts';
import { sqliteRowCodec } from './row-mappers.ts';

const { mapReviewModelRow } = createTemplateRowMappers(sqliteRowCodec);

/** 模板与目录的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createTemplateRepositories(db: DbClient): { reviewModels: ReviewModelRepository } {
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
  return { reviewModels };
}
