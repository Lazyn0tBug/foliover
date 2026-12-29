import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import { UpdateBuilder } from '../update-builder.ts';
import type { ProjectSetRepository } from '../../../../domain/src/ports/catalog.ts';
import { mapProjectSetRow } from './row-mappers.ts';

/** 项目集的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createCatalogRepositories(db: DbClient): {
  projectSets: ProjectSetRepository;
} {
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

  return { projectSets };
}
