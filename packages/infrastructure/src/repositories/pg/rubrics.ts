import type { Sql } from 'postgres';
import { DomainError } from '../../../../domain/src/common/errors.ts';
import type { RubricRepository } from '../../../../domain/src/ports/repository-context.ts';
import { mapRubricRow, mapRubricVersionRow } from './row-mappers.ts';

/** 评分模型及其版本的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createRubricRepositories(q: Sql): { rubrics: RubricRepository } {
  const rubrics: RubricRepository = {
    async listRubricVersions(filter) {
      const conditions: string[] = ['1=1'];
      const args: any[] = [];
      if (filter.code) {
        args.push(filter.code);
        conditions.push(`r.code = $${args.length}`);
      }
      if (filter.keyword) {
        args.push(`%${filter.keyword}%`);
        conditions.push(`(r.name ILIKE $${args.length} OR r.code ILIKE $${args.length})`);
      }
      const rows = await q.unsafe<Record<string, any>[]>(
        `SELECT r.id, r.code, r.name, r.version, r.completed_at, r.source_type, r.updated_at,
                (SELECT v.id FROM review v WHERE v.rubric_id = r.id AND v.rubric_owned LIMIT 1) AS owner_review_id,
                (SELECT COUNT(*)::int FROM review v WHERE v.rubric_id = r.id) AS used_by_review_count
           FROM rubric r
          WHERE ${conditions.join(' AND ')}
          ORDER BY r.code, r.version DESC`,
        args,
      );
      return rows.map(mapRubricVersionRow);
    },

    async findRubricById(rubricId) {
      const rows = await q<Record<string, any>[]>`SELECT * FROM rubric WHERE id = ${rubricId}`;
      return rows[0] ? mapRubricRow(rows[0]) : undefined;
    },

    async findLatestCompletedRubric(code) {
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM rubric WHERE code = ${code} AND completed_at IS NOT NULL
        ORDER BY version DESC LIMIT 1
      `;
      return rows[0] ? mapRubricRow(rows[0]) : undefined;
    },

    async createRubricVersion(input) {
      // 同一编码的版本号串行分配：事务级咨询锁，避免并发时取到同一个 MAX + 1。
      await q`SELECT pg_advisory_xact_lock(hashtext(${'rubric:' + input.code}))`;
      const rows = await q<{ version: number }[]>`
        INSERT INTO rubric
          (id, code, name, version, completed_at, source_type, source_meta_json, schema_json, sop_markdown, created_by)
        VALUES (
          ${input.id}, ${input.code}, ${input.name},
          (SELECT COALESCE(MAX(version), 0) + 1 FROM rubric WHERE code = ${input.code}),
          NULL, ${input.sourceType}, ${q.json((input.sourceMetaJson ?? {}) as any)},
          ${q.json(input.schemaJson as any)}, ${input.sopMarkdown ?? ''}, ${input.createdBy}
        )
        RETURNING version
      `;
      return Number(rows[0]!.version);
    },

    async updateRubricContent(rubricId, patch) {
      const updated = patch.sourceMetaJson
        ? await q<{ id: string }[]>`
            UPDATE rubric
            SET name = ${patch.name},
                schema_json = ${q.json(patch.schemaJson as any)},
                sop_markdown = ${patch.sopMarkdown},
                source_meta_json = ${q.json(patch.sourceMetaJson as any)},
                updated_at = NOW()
            WHERE id = ${rubricId} AND completed_at IS NULL
            RETURNING id
          `
        : await q<{ id: string }[]>`
            UPDATE rubric
            SET name = ${patch.name},
                schema_json = ${q.json(patch.schemaJson as any)},
                sop_markdown = ${patch.sopMarkdown},
                updated_at = NOW()
            WHERE id = ${rubricId} AND completed_at IS NULL
            RETURNING id
          `;
      if (updated.length === 0) {
        throw new DomainError('VERSION_CONFLICT', '评分模型已完成，不能再原地修改', 409);
      }
    },

    async markRubricCompleted(rubricId) {
      const rows = await q<{ id: string }[]>`
        UPDATE rubric SET completed_at = NOW(), updated_at = NOW()
        WHERE id = ${rubricId} AND completed_at IS NULL
        RETURNING id
      `;
      return rows.length > 0;
    },

    async countRubricUsage(rubricId) {
      const rows = await q<{ c: number }[]>`
        SELECT (SELECT COUNT(*) FROM review WHERE rubric_id = ${rubricId})
             + (SELECT COUNT(*) FROM review_activity_spec WHERE rubric_id = ${rubricId})
             + (SELECT COUNT(*) FROM review_execution WHERE rubric_id = ${rubricId}) AS c
      `;
      return Number(rows[0]?.c ?? 0);
    },

    async deleteRubric(rubricId) {
      await q`DELETE FROM rubric WHERE id = ${rubricId}`;
    },
  };

  return { rubrics };
}
