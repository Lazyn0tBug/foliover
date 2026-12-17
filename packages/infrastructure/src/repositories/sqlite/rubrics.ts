import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import { DomainError } from '../../../../domain/src/common/errors.ts';
import type { RubricRepository } from '../../../../domain/src/ports/rubrics.ts';
import { mapRubricRow, mapRubricVersionRow } from './row-mappers.ts';

/** 评分模型及其版本的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createRubricRepositories(db: DbClient): { rubrics: RubricRepository } {
  const rubrics: RubricRepository = {
    async listRubricVersions(filter) {
      const conditions: string[] = [];
      const args: any[] = [];
      if (filter.code) {
        conditions.push(`r.code = ?`);
        args.push(filter.code);
      }
      if (filter.keyword) {
        conditions.push(`(r.name LIKE ? OR r.code LIKE ?)`);
        args.push(`%${filter.keyword}%`, `%${filter.keyword}%`);
      }
      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db
        .prepare(
          `SELECT r.id, r.code, r.name, r.version, r.completed_at, r.source_type, r.updated_at,
                  (SELECT v.id FROM review v WHERE v.rubric_id = r.id AND v.rubric_owned = 1 LIMIT 1) AS owner_review_id,
                  (SELECT COUNT(*) FROM review v WHERE v.rubric_id = r.id) AS used_by_review_count
             FROM rubric r ${whereSql}
            ORDER BY r.code, r.version DESC`,
        )
        .all(...args) as Array<Record<string, any>>;
      return rows.map(mapRubricVersionRow);
    },

    async findRubricById(rubricId) {
      const row = db.prepare(`SELECT * FROM rubric WHERE id = ?`).get(rubricId) as
        | Record<string, any>
        | undefined;
      return row ? mapRubricRow(row) : undefined;
    },

    async findLatestCompletedRubric(code) {
      const row = db
        .prepare(
          `SELECT * FROM rubric WHERE code = ? AND completed_at IS NOT NULL ORDER BY version DESC LIMIT 1`,
        )
        .get(code) as Record<string, any> | undefined;
      return row ? mapRubricRow(row) : undefined;
    },

    async createRubricVersion(input) {
      db.prepare(
        `INSERT INTO rubric
          (id, code, name, version, completed_at, source_type, source_meta_json, schema_json, sop_markdown, created_by)
         VALUES (?, ?, ?, (SELECT COALESCE(MAX(version), 0) + 1 FROM rubric WHERE code = ?), NULL, ?, ?, ?, ?, ?)`,
      ).run(
        input.id,
        input.code,
        input.name,
        input.code,
        input.sourceType,
        JSON.stringify(input.sourceMetaJson ?? {}),
        JSON.stringify(input.schemaJson),
        input.sopMarkdown ?? '',
        input.createdBy,
      );
      const row = db.prepare(`SELECT version FROM rubric WHERE id = ?`).get(input.id) as {
        version: number;
      };
      return Number(row.version);
    },

    async updateRubricContent(rubricId, patch) {
      const res = db
        .prepare(
          `UPDATE rubric
           SET name = ?, schema_json = ?, sop_markdown = ?,
               source_meta_json = COALESCE(?, source_meta_json),
               updated_at = datetime('now')
           WHERE id = ? AND completed_at IS NULL`,
        )
        .run(
          patch.name,
          JSON.stringify(patch.schemaJson),
          patch.sopMarkdown,
          patch.sourceMetaJson ? JSON.stringify(patch.sourceMetaJson) : null,
          rubricId,
        );
      if (Number(res.changes ?? 0) === 0) {
        throw new DomainError('VERSION_CONFLICT', '评分模型已完成，不能再原地修改', 409);
      }
    },

    async markRubricCompleted(rubricId) {
      const res = db
        .prepare(
          `UPDATE rubric SET completed_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ? AND completed_at IS NULL`,
        )
        .run(rubricId);
      return Number(res.changes ?? 0) > 0;
    },

    async countRubricUsage(rubricId) {
      const row = db
        .prepare(
          `SELECT (SELECT COUNT(*) FROM review WHERE rubric_id = ?)
                + (SELECT COUNT(*) FROM review_activity_spec WHERE rubric_id = ?)
                + (SELECT COUNT(*) FROM review_execution WHERE rubric_id = ?) AS c`,
        )
        .get(rubricId, rubricId, rubricId) as { c: number };
      return Number(row.c);
    },

    async deleteRubric(rubricId) {
      db.prepare(`DELETE FROM rubric WHERE id = ?`).run(rubricId);
    },
  };

  return { rubrics };
}
