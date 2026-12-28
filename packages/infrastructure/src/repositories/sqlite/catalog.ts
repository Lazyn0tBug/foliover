import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import { UpdateBuilder } from '../update-builder.ts';
import type {
  ProjectSetRepository,
  ReviewKindRepository,
  StageCatalogRepository,
} from '../../../../domain/src/ports/catalog.ts';
import { mapStageRow, mapProjectSetRow, mapReviewKindRow } from './row-mappers.ts';

/** 阶段目录、项目集、评审种类的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createCatalogRepositories(db: DbClient): {
  stages: StageCatalogRepository;
  projectSets: ProjectSetRepository;
  reviewKinds: ReviewKindRepository;
} {
  const stages: StageCatalogRepository = {
    async listStageDefinitions(includeInactive) {
      const rows = db
        .prepare(
          `SELECT stage_code, name, sort_order, is_active, project_status_label, revision
           FROM stage_definition
           ${includeInactive ? '' : 'WHERE is_active = 1'}
           ORDER BY sort_order ASC, stage_code ASC`,
        )
        .all() as Array<Record<string, any>>;
      return rows.map(mapStageRow);
    },

    async listUsedStageCodes() {
      const rows = db
        .prepare(
          `SELECT DISTINCT stage_code FROM activity
           UNION
           SELECT DISTINCT current_stage_code AS stage_code FROM project WHERE current_stage_code IS NOT NULL`,
        )
        .all() as Array<{ stage_code: string }>;
      return rows.map((r) => r.stage_code);
    },

    async replaceStageDefinitions(params) {
      // Clear active sort_order index slots first so arbitrary reordering never violates uq_stage_def_order
      db.prepare(`UPDATE stage_definition SET is_active = 0`).run();

      const upsert = db.prepare(
        `INSERT INTO stage_definition (stage_code, name, sort_order, is_active, project_status_label, revision, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT (stage_code) DO UPDATE SET
           name = excluded.name,
           sort_order = excluded.sort_order,
           is_active = excluded.is_active,
           project_status_label = excluded.project_status_label,
           revision = excluded.revision,
           updated_by = excluded.updated_by,
           updated_at = datetime('now')`,
      );

      for (const s of params.stages) {
        upsert.run(
          s.stageCode,
          s.name,
          s.sortOrder,
          s.isActive ? 1 : 0,
          s.projectStatusLabel ?? null,
          params.nextRevision,
          params.actorId,
        );
      }
    },
  };

  const projectSets: ProjectSetRepository = {
    async listProjectSets() {
      const rows = db
        .prepare(
          `SELECT b.*, (SELECT COUNT(*) FROM project p WHERE p.project_set_id = b.id) AS project_count
           FROM project_set b
           ORDER BY b.sort_order ASC, b.created_at DESC`,
        )
        .all() as Array<Record<string, any>>;
      return rows.map((r) => ({
        ...mapProjectSetRow(r),
        projectCount: Number(r.project_count ?? 0),
      }));
    },

    async findProjectSetById(projectSetId) {
      const row = db.prepare(`SELECT * FROM project_set WHERE id = ?`).get(projectSetId) as
        | Record<string, any>
        | undefined;
      return row ? mapProjectSetRow(row) : undefined;
    },

    async findProjectSetByCode(code) {
      const row = db.prepare(`SELECT * FROM project_set WHERE code = ?`).get(code) as
        | Record<string, any>
        | undefined;
      return row ? mapProjectSetRow(row) : undefined;
    },

    async createProjectSet(input) {
      db.prepare(
        `INSERT INTO project_set (id, code, name, description, sort_order)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(input.id, input.code, input.name, input.description ?? null, input.sortOrder);
    },

    async updateProjectSet(projectSetId, patch) {
      const update = new UpdateBuilder('sqlite', 'project_set')
        .set('name', patch.name)
        .set('description', patch.description)
        .set('sort_order', patch.sortOrder);
      if (!update.hasChanges) return;
      const statement = update.buildById(projectSetId);
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },

    async deleteProjectSet(projectSetId) {
      db.prepare(`DELETE FROM project_set WHERE id = ?`).run(projectSetId);
    },

    async setProjectsProjectSet(projectIds, projectSetId) {
      const upd = db.prepare(
        `UPDATE project SET project_set_id = ?, updated_at = datetime('now') WHERE id = ?`,
      );
      for (const id of projectIds) {
        upd.run(projectSetId, id);
      }
    },
  };

  const reviewKinds: ReviewKindRepository = {
    async listReviewKinds(includeInactive) {
      const rows = db
        .prepare(
          `SELECT * FROM review_kind
           ${includeInactive ? '' : 'WHERE is_active = 1'}
           ORDER BY sort_order ASC, kind_code ASC`,
        )
        .all() as Array<Record<string, any>>;
      return rows.map(mapReviewKindRow);
    },

    async findReviewKind(kindCode) {
      const row = db.prepare(`SELECT * FROM review_kind WHERE kind_code = ?`).get(kindCode) as
        | Record<string, any>
        | undefined;
      return row ? mapReviewKindRow(row) : undefined;
    },

    async replaceReviewKinds(params) {
      db.prepare(`UPDATE review_kind SET is_active = 0`).run();
      const upsert = db.prepare(
        `INSERT INTO review_kind (kind_code, name, stage_code, allow_late_join, sort_order, is_active, revision, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT (kind_code) DO UPDATE SET
           name = excluded.name,
           stage_code = excluded.stage_code,
           allow_late_join = excluded.allow_late_join,
           sort_order = excluded.sort_order,
           is_active = excluded.is_active,
           revision = excluded.revision,
           updated_by = excluded.updated_by,
           updated_at = datetime('now')`,
      );
      for (const k of params.kinds) {
        upsert.run(
          k.kindCode,
          k.name,
          k.stageCode,
          k.allowLateJoin ? 1 : 0,
          k.sortOrder,
          k.isActive ? 1 : 0,
          params.nextRevision,
          params.actorId,
        );
      }
    },
  };

  return { stages, projectSets, reviewKinds };
}
