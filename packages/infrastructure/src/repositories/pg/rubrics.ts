import type { Sql } from 'postgres';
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

/** 评分模型与基线的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createRubricRepositories(q: Sql): { rubrics: RubricRepository } {
  const rows = (sql: string, args: any[] = []) => q.unsafe<Record<string, any>[]>(sql, args);

  const rubrics: RubricRepository = {
    async listRubricModels(filter) {
      const list = filter.keyword
        ? await rows(`SELECT * FROM rubric WHERE name ILIKE $1 OR code ILIKE $1 ORDER BY code`, [
            `%${filter.keyword}%`,
          ])
        : await rows(`SELECT * FROM rubric ORDER BY code`);
      return list.map(mapRubricModelRow);
    },

    async findRubricModel(rubricId) {
      const list = await q<Record<string, any>[]>`SELECT * FROM rubric WHERE id = ${rubricId}`;
      return list[0] ? mapRubricModelRow(list[0]) : undefined;
    },

    async findRubricModelForUpdate(rubricId) {
      const list = await q<
        Record<string, any>[]
      >`SELECT * FROM rubric WHERE id = ${rubricId} FOR UPDATE`;
      return list[0] ? mapRubricModelRow(list[0]) : undefined;
    },

    async findBaselineById(baselineId) {
      const list = await rows(`${BASELINE_SELECT} WHERE b.id = $1`, [baselineId]);
      return list[0] ? mapRubricBaselineRow(list[0]) : undefined;
    },

    async findInitialBaseline(rubricId) {
      const list = await rows(`${BASELINE_SELECT} WHERE b.rubric_id = $1 AND b.kind = 'INITIAL'`, [
        rubricId,
      ]);
      return list[0] ? mapRubricBaselineRow(list[0]) : undefined;
    },

    async findReviewBaseline(reviewId) {
      const list = await rows(`${BASELINE_SELECT} WHERE b.review_id = $1 AND b.kind = 'REVIEW'`, [
        reviewId,
      ]);
      return list[0] ? mapRubricBaselineRow(list[0]) : undefined;
    },

    async listReviewBaselineSummaries(reviewIds) {
      if (reviewIds.length === 0) return [];
      const list = await rows(
        `${SUMMARY_SELECT} WHERE b.kind = 'REVIEW' AND b.review_id = ANY($1::uuid[])`,
        [reviewIds as string[]],
      );
      return list.map(mapRubricBaselineSummaryRow);
    },

    async listBaselineSummariesByRubricIds(rubricIds) {
      if (rubricIds.length === 0) return [];
      const list = await rows(
        `${SUMMARY_SELECT} WHERE b.rubric_id = ANY($1::uuid[])
          ORDER BY b.kind, b.frozen_at DESC NULLS FIRST, b.created_at DESC`,
        [rubricIds as string[]],
      );
      return list.map(mapRubricBaselineSummaryRow);
    },

    async listSelectableBaselines() {
      const list = await rows(
        `${SUMMARY_SELECT} WHERE b.kind = 'INITIAL' OR b.frozen_at IS NOT NULL
          ORDER BY r.code, b.kind, b.frozen_at DESC`,
      );
      return list.map(mapRubricBaselineSummaryRow);
    },

    async createRubricModel(input) {
      await q`
        INSERT INTO rubric (id, code, name, bound_review_id, created_by)
        VALUES (${input.id}, ${input.code}, ${input.name}, ${input.boundReviewId ?? null}, ${input.createdBy})
      `;
    },

    async renameRubricModel(rubricId, name) {
      await q`UPDATE rubric SET name = ${name}, updated_at = NOW() WHERE id = ${rubricId}`;
    },

    async setBoundReview(rubricId, reviewId) {
      await q`UPDATE rubric SET bound_review_id = ${reviewId}, updated_at = NOW() WHERE id = ${rubricId}`;
    },

    async unbindReview(reviewId) {
      const list = await q<{ id: string }[]>`
        UPDATE rubric SET bound_review_id = NULL, updated_at = NOW()
        WHERE bound_review_id = ${reviewId}
        RETURNING id
      `;
      return list.map((r) => String(r.id));
    },

    async findModelBoundToReview(reviewId) {
      const list = await q<
        Record<string, any>[]
      >`SELECT * FROM rubric WHERE bound_review_id = ${reviewId} LIMIT 1`;
      return list[0] ? mapRubricModelRow(list[0]) : undefined;
    },

    async createBaseline(input) {
      await q`
        INSERT INTO rubric_baseline
          (id, rubric_id, kind, review_id, copied_from_baseline_id, source_type, source_meta_json,
           schema_json, sop_markdown, created_by)
        VALUES (
          ${input.id}, ${input.rubricId}, ${input.kind}, ${input.reviewId}, ${input.copiedFromBaselineId},
          ${input.sourceType}, ${q.json((input.sourceMetaJson ?? {}) as any)},
          ${q.json(input.schemaJson as any)}, ${input.sopMarkdown ?? ''}, ${input.createdBy}
        )
      `;
    },

    async updateBaselineContent(baselineId, expectedRevision, patch) {
      const current = await q<{ revision: number; frozen_at: unknown }[]>`
        SELECT revision, frozen_at FROM rubric_baseline WHERE id = ${baselineId} FOR UPDATE
      `;
      if (!current[0]) throw new DomainError('NOT_FOUND', '基线不存在');
      if (current[0].frozen_at) {
        throw new DomainError('REVIEW_RUBRIC_LOCKED', '评审已开评，基线已冻结，不能再修改');
      }
      if (Number(current[0].revision) !== expectedRevision) {
        throw new DomainError(
          'VERSION_CONFLICT',
          '评分模型在你打开之后已被他人保存，请重新载入后再修改',
          409,
        );
      }
      const setCopied = patch.copiedFromBaselineId !== undefined;
      await q`
        UPDATE rubric_baseline
           SET schema_json = ${q.json(patch.schemaJson as any)},
               sop_markdown = ${patch.sopMarkdown ?? ''},
               source_type = ${patch.sourceType},
               source_meta_json = ${q.json((patch.sourceMetaJson ?? {}) as any)},
               rubric_id = COALESCE(${patch.rubricId ?? null}::uuid, rubric_id),
               copied_from_baseline_id = CASE WHEN ${setCopied} THEN ${patch.copiedFromBaselineId ?? null}::uuid
                                              ELSE copied_from_baseline_id END,
               revision = revision + 1,
               updated_at = NOW()
         WHERE id = ${baselineId}
      `;
      return expectedRevision + 1;
    },

    async confirmBaseline(baselineId, revision, confirmedBy) {
      const list = await q<{ id: string }[]>`
        UPDATE rubric_baseline
           SET confirmed_by = ${confirmedBy}, confirmed_at = NOW(), confirmed_revision = revision,
               updated_at = NOW()
         WHERE id = ${baselineId} AND revision = ${revision}
        RETURNING id
      `;
      if (list.length === 0) {
        throw new DomainError(
          'VERSION_CONFLICT',
          '评分模型在你打开之后已被他人保存，请重新载入后再确认',
          409,
        );
      }
    },

    async freezeBaseline(baselineId) {
      const list = await q<{ id: string }[]>`
        UPDATE rubric_baseline SET frozen_at = NOW(), updated_at = NOW()
         WHERE id = ${baselineId} AND kind = 'REVIEW' AND frozen_at IS NULL
        RETURNING id
      `;
      return list.length > 0;
    },

    async countReviewBaselines(rubricId) {
      const list = await q<{ c: number }[]>`
        SELECT COUNT(*)::int AS c FROM rubric_baseline WHERE rubric_id = ${rubricId} AND kind = 'REVIEW'
      `;
      return Number(list[0]?.c ?? 0);
    },

    async countBaselineReferences(baselineId) {
      const list = await q<{ c: number }[]>`
        SELECT (SELECT COUNT(*) FROM review_activity_spec WHERE rubric_baseline_id = ${baselineId})
             + (SELECT COUNT(*) FROM review_execution WHERE rubric_baseline_id = ${baselineId}) AS c
      `;
      return Number(list[0]?.c ?? 0);
    },

    async deleteRubricModel(rubricId) {
      await q`DELETE FROM rubric WHERE id = ${rubricId}`;
    },
  };

  return { rubrics };
}
