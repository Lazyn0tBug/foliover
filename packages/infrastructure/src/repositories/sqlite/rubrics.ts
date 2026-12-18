import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import { DomainError } from '../../../../domain/src/common/errors.ts';
import type { RubricRepository } from '../../../../domain/src/ports/rubrics.ts';
import {
  mapRubricBaselineRow,
  mapRubricBaselineSummaryRow,
  mapRubricModelRow,
} from './row-mappers.ts';

/** 基线查询：带出评分模型的编码、名称与评审的编码、标题、种类。 */
const BASELINE_SELECT = `SELECT b.*, r.code AS rubric_code, r.name AS rubric_name,
        v.review_code AS review_code, v.title AS review_title, v.kind_code AS review_kind_code
   FROM rubric_baseline b
   JOIN rubric r ON r.id = b.rubric_id
   LEFT JOIN review v ON v.id = b.review_id`;

/** 概要不读内容三列。 */
const SUMMARY_SELECT = `SELECT b.id, b.rubric_id, b.kind, b.review_id, b.frozen_at, b.revision,
        b.confirmed_by, b.confirmed_at, b.confirmed_revision, b.copied_from_baseline_id,
        b.source_type, b.created_by, b.created_at, b.updated_at,
        r.code AS rubric_code, r.name AS rubric_name,
        v.review_code AS review_code, v.title AS review_title, v.kind_code AS review_kind_code
   FROM rubric_baseline b
   JOIN rubric r ON r.id = b.rubric_id
   LEFT JOIN review v ON v.id = b.review_id`;

function placeholders(n: number): string {
  return Array.from({ length: n }, () => '?').join(', ');
}

/** 评分模型与基线的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createRubricRepositories(db: DbClient): { rubrics: RubricRepository } {
  const one = (sql: string, ...args: any[]) =>
    db.prepare(sql).get(...args) as Record<string, any> | undefined;
  const all = (sql: string, ...args: any[]) =>
    db.prepare(sql).all(...args) as Array<Record<string, any>>;

  const rubrics: RubricRepository = {
    async listRubricModels(filter) {
      const rows = filter.keyword
        ? all(
            `SELECT * FROM rubric WHERE name LIKE ? OR code LIKE ? ORDER BY code`,
            `%${filter.keyword}%`,
            `%${filter.keyword}%`,
          )
        : all(`SELECT * FROM rubric ORDER BY code`);
      return rows.map(mapRubricModelRow);
    },

    async findRubricModel(rubricId) {
      const row = one(`SELECT * FROM rubric WHERE id = ?`, rubricId);
      return row ? mapRubricModelRow(row) : undefined;
    },

    async findRubricModelForUpdate(rubricId) {
      return rubrics.findRubricModel(rubricId);
    },

    async findBaselineById(baselineId) {
      const row = one(`${BASELINE_SELECT} WHERE b.id = ?`, baselineId);
      return row ? mapRubricBaselineRow(row) : undefined;
    },

    async findInitialBaseline(rubricId) {
      const row = one(`${BASELINE_SELECT} WHERE b.rubric_id = ? AND b.kind = 'INITIAL'`, rubricId);
      return row ? mapRubricBaselineRow(row) : undefined;
    },

    async findReviewBaseline(reviewId) {
      const row = one(`${BASELINE_SELECT} WHERE b.review_id = ? AND b.kind = 'REVIEW'`, reviewId);
      return row ? mapRubricBaselineRow(row) : undefined;
    },

    async listReviewBaselineSummaries(reviewIds) {
      if (reviewIds.length === 0) return [];
      return all(
        `${SUMMARY_SELECT} WHERE b.kind = 'REVIEW' AND b.review_id IN (${placeholders(reviewIds.length)})`,
        ...reviewIds,
      ).map(mapRubricBaselineSummaryRow);
    },

    async listBaselineSummariesByRubricIds(rubricIds) {
      if (rubricIds.length === 0) return [];
      return all(
        `${SUMMARY_SELECT} WHERE b.rubric_id IN (${placeholders(rubricIds.length)})
          ORDER BY b.kind, b.frozen_at IS NULL, b.frozen_at DESC, b.created_at DESC`,
        ...rubricIds,
      ).map(mapRubricBaselineSummaryRow);
    },

    async listSelectableBaselines() {
      return all(
        `${SUMMARY_SELECT} WHERE b.kind = 'INITIAL' OR b.frozen_at IS NOT NULL
          ORDER BY r.code, b.kind, b.frozen_at DESC`,
      ).map(mapRubricBaselineSummaryRow);
    },

    async createRubricModel(input) {
      db.prepare(
        `INSERT INTO rubric (id, code, name, bound_review_id, created_by) VALUES (?, ?, ?, ?, ?)`,
      ).run(input.id, input.code, input.name, input.boundReviewId ?? null, input.createdBy);
    },

    async renameRubricModel(rubricId, name) {
      db.prepare(`UPDATE rubric SET name = ?, updated_at = datetime('now') WHERE id = ?`).run(
        name,
        rubricId,
      );
    },

    async setBoundReview(rubricId, reviewId) {
      db.prepare(
        `UPDATE rubric SET bound_review_id = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(reviewId, rubricId);
    },

    async unbindReview(reviewId) {
      const rows = all(`SELECT id FROM rubric WHERE bound_review_id = ?`, reviewId);
      if (rows.length > 0) {
        db.prepare(
          `UPDATE rubric SET bound_review_id = NULL, updated_at = datetime('now') WHERE bound_review_id = ?`,
        ).run(reviewId);
      }
      return rows.map((r) => String(r.id));
    },

    async findModelBoundToReview(reviewId) {
      const row = one(`SELECT * FROM rubric WHERE bound_review_id = ? LIMIT 1`, reviewId);
      return row ? mapRubricModelRow(row) : undefined;
    },

    async createBaseline(input) {
      db.prepare(
        `INSERT INTO rubric_baseline
          (id, rubric_id, kind, review_id, copied_from_baseline_id, source_type, source_meta_json,
           schema_json, sop_markdown, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        input.id,
        input.rubricId,
        input.kind,
        input.reviewId,
        input.copiedFromBaselineId,
        input.sourceType,
        JSON.stringify(input.sourceMetaJson ?? {}),
        JSON.stringify(input.schemaJson),
        input.sopMarkdown ?? '',
        input.createdBy,
      );
    },

    async updateBaselineContent(baselineId, expectedRevision, patch) {
      const current = one(
        `SELECT revision, frozen_at FROM rubric_baseline WHERE id = ?`,
        baselineId,
      );
      if (!current) throw new DomainError('NOT_FOUND', '基线不存在');
      if (current.frozen_at) {
        throw new DomainError('REVIEW_RUBRIC_LOCKED', '评审已开评，基线已冻结，不能再修改');
      }
      if (Number(current.revision) !== expectedRevision) {
        throw new DomainError(
          'VERSION_CONFLICT',
          '评分模型在你打开之后已被他人保存，请重新载入后再修改',
          409,
        );
      }
      db.prepare(
        `UPDATE rubric_baseline
            SET schema_json = ?, sop_markdown = ?, source_type = ?, source_meta_json = ?,
                rubric_id = COALESCE(?, rubric_id),
                copied_from_baseline_id = CASE WHEN ? THEN ? ELSE copied_from_baseline_id END,
                revision = revision + 1, updated_at = datetime('now')
          WHERE id = ?`,
      ).run(
        JSON.stringify(patch.schemaJson),
        patch.sopMarkdown ?? '',
        patch.sourceType,
        JSON.stringify(patch.sourceMetaJson ?? {}),
        patch.rubricId ?? null,
        patch.copiedFromBaselineId !== undefined ? 1 : 0,
        patch.copiedFromBaselineId ?? null,
        baselineId,
      );
      return expectedRevision + 1;
    },

    async confirmBaseline(baselineId, revision, confirmedBy) {
      const res = db
        .prepare(
          `UPDATE rubric_baseline
              SET confirmed_by = ?, confirmed_at = datetime('now'), confirmed_revision = revision,
                  updated_at = datetime('now')
            WHERE id = ? AND revision = ?`,
        )
        .run(confirmedBy, baselineId, revision);
      if (Number(res.changes ?? 0) === 0) {
        throw new DomainError(
          'VERSION_CONFLICT',
          '评分模型在你打开之后已被他人保存，请重新载入后再确认',
          409,
        );
      }
    },

    async freezeBaseline(baselineId) {
      const res = db
        .prepare(
          `UPDATE rubric_baseline SET frozen_at = datetime('now'), updated_at = datetime('now')
            WHERE id = ? AND kind = 'REVIEW' AND frozen_at IS NULL`,
        )
        .run(baselineId);
      return Number(res.changes ?? 0) > 0;
    },

    async countReviewBaselines(rubricId) {
      const row = one(
        `SELECT COUNT(*) AS c FROM rubric_baseline WHERE rubric_id = ? AND kind = 'REVIEW'`,
        rubricId,
      );
      return Number(row?.c ?? 0);
    },

    async countBaselineReferences(baselineId) {
      const row = one(
        `SELECT (SELECT COUNT(*) FROM review_activity_spec WHERE rubric_baseline_id = ?)
              + (SELECT COUNT(*) FROM review_execution WHERE rubric_baseline_id = ?) AS c`,
        baselineId,
        baselineId,
      );
      return Number(row?.c ?? 0);
    },

    async deleteRubricModel(rubricId) {
      db.prepare(`DELETE FROM rubric WHERE id = ?`).run(rubricId);
    },
  };

  return { rubrics };
}
