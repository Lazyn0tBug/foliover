import type { Sql } from 'postgres';
import { UpdateBuilder } from '../update-builder.ts';
import type {
  ProjectBatchRepository,
  ReviewKindRepository,
  StageCatalogRepository,
} from '../../../../domain/src/ports/repository-context.ts';
import { mapStageRow, mapBatchRow, mapReviewKindRow } from './row-mappers.ts';

/** 阶段目录、项目批次、评审种类的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createCatalogRepositories(q: Sql): {
  stages: StageCatalogRepository;
  batches: ProjectBatchRepository;
  reviewKinds: ReviewKindRepository;
} {
  const stages: StageCatalogRepository = {
    async listStageDefinitions(includeInactive) {
      const rows = includeInactive
        ? await q<Record<string, any>[]>`
            SELECT stage_code, name, sort_order, is_active, revision, project_status_label
            FROM stage_definition
            ORDER BY sort_order ASC, stage_code ASC
          `
        : await q<Record<string, any>[]>`
            SELECT stage_code, name, sort_order, is_active, revision, project_status_label
            FROM stage_definition
            WHERE is_active = true
            ORDER BY sort_order ASC, stage_code ASC
          `;
      return rows.map(mapStageRow);
    },

    async listUsedStageCodes() {
      const rows = await q<{ stage_code: string }[]>`
        SELECT DISTINCT stage_code FROM activity
        UNION
        SELECT DISTINCT current_stage_code AS stage_code FROM project WHERE current_stage_code IS NOT NULL
      `;
      return rows.map((r) => r.stage_code);
    },

    async replaceStageDefinitions(params) {
      await q`UPDATE stage_definition SET is_active = false`;
      for (const s of params.stages) {
        await q`
          INSERT INTO stage_definition (stage_code, name, sort_order, is_active, revision, project_status_label, updated_by, updated_at)
          VALUES (${s.stageCode}, ${s.name}, ${s.sortOrder}, ${s.isActive}, ${params.nextRevision}, ${s.projectStatusLabel ?? null}, ${params.actorId}, NOW())
          ON CONFLICT (stage_code) DO UPDATE SET
            name = EXCLUDED.name,
            project_status_label = EXCLUDED.project_status_label,
            sort_order = EXCLUDED.sort_order,
            is_active = EXCLUDED.is_active,
            revision = EXCLUDED.revision,
            updated_by = EXCLUDED.updated_by,
            updated_at = NOW()
        `;
      }
    },
  };

  const batches: ProjectBatchRepository = {
    async listBatches() {
      const rows = await q<Record<string, any>[]>`
        SELECT b.*, (SELECT COUNT(*)::int FROM project p WHERE p.batch_id = b.id) AS project_count
        FROM project_batch b
        ORDER BY b.sort_order ASC, b.created_at DESC
      `;
      return rows.map((r) => ({ ...mapBatchRow(r), projectCount: Number(r.project_count ?? 0) }));
    },

    async findBatchById(batchId) {
      const rows = await q<
        Record<string, any>[]
      >`SELECT * FROM project_batch WHERE id = ${batchId}`;
      return rows[0] ? mapBatchRow(rows[0]) : undefined;
    },

    async findBatchByCode(batchCode) {
      const rows = await q<
        Record<string, any>[]
      >`SELECT * FROM project_batch WHERE batch_code = ${batchCode}`;
      return rows[0] ? mapBatchRow(rows[0]) : undefined;
    },

    async createBatch(input) {
      await q`
        INSERT INTO project_batch (id, batch_code, name, description, sort_order)
        VALUES (${input.id}, ${input.batchCode}, ${input.name}, ${input.description ?? null}, ${input.sortOrder})
      `;
    },

    async updateBatch(batchId, patch) {
      const update = new UpdateBuilder('postgres', 'project_batch')
        .set('name', patch.name)
        .set('description', patch.description)
        .set('sort_order', patch.sortOrder);
      if (!update.hasChanges) return;
      const statement = update.buildById(batchId);
      await q.unsafe(statement.sql, statement.args as any[]);
    },

    async deleteBatch(batchId) {
      await q`DELETE FROM project_batch WHERE id = ${batchId}`;
    },

    async setProjectsBatch(projectIds, batchId) {
      for (const id of projectIds) {
        await q`UPDATE project SET batch_id = ${batchId}, updated_at = NOW() WHERE id = ${id}`;
      }
    },
  };

  const reviewKinds: ReviewKindRepository = {
    async listReviewKinds(includeInactive) {
      const rows = includeInactive
        ? await q<Record<string, any>[]>`
            SELECT * FROM review_kind ORDER BY sort_order ASC, kind_code ASC
          `
        : await q<Record<string, any>[]>`
            SELECT * FROM review_kind WHERE is_active = true ORDER BY sort_order ASC, kind_code ASC
          `;
      return rows.map(mapReviewKindRow);
    },

    async findReviewKind(kindCode) {
      const rows = await q<
        Record<string, any>[]
      >`SELECT * FROM review_kind WHERE kind_code = ${kindCode}`;
      return rows[0] ? mapReviewKindRow(rows[0]) : undefined;
    },

    async replaceReviewKinds(params) {
      await q`UPDATE review_kind SET is_active = false`;
      for (const k of params.kinds) {
        await q`
          INSERT INTO review_kind (kind_code, name, stage_code, allow_late_join, sort_order, is_active, revision, updated_by, updated_at)
          VALUES (${k.kindCode}, ${k.name}, ${k.stageCode}, ${k.allowLateJoin}, ${k.sortOrder}, ${k.isActive}, ${params.nextRevision}, ${params.actorId}, NOW())
          ON CONFLICT (kind_code) DO UPDATE SET
            name = EXCLUDED.name,
            stage_code = EXCLUDED.stage_code,
            allow_late_join = EXCLUDED.allow_late_join,
            sort_order = EXCLUDED.sort_order,
            is_active = EXCLUDED.is_active,
            revision = EXCLUDED.revision,
            updated_by = EXCLUDED.updated_by,
            updated_at = NOW()
        `;
      }
    },
  };

  return { stages, batches, reviewKinds };
}
