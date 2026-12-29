import type { Sql } from 'postgres';
import type { ReviewModelRepository } from '../../../../domain/src/ports/templates.ts';
import { createTemplateRowMappers } from '../template-row-mappers.ts';
import { UpdateBuilder } from '../update-builder.ts';
import { pgRowCodec } from './row-mappers.ts';

const { mapReviewModelRow } = createTemplateRowMappers(pgRowCodec);

/** 模板与目录的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createTemplateRepositories(q: Sql): { reviewModels: ReviewModelRepository } {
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
  return { reviewModels };
}
