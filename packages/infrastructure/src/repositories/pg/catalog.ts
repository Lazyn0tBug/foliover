import type { Sql } from 'postgres';
import { UpdateBuilder } from '../update-builder.ts';
import type { ProjectSetRepository } from '../../../../domain/src/ports/catalog.ts';
import { mapProjectSetRow } from './row-mappers.ts';

/** 项目集的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createCatalogRepositories(q: Sql): {
  projectSets: ProjectSetRepository;
} {
  const projectSets: ProjectSetRepository = {
    async listProjectSets() {
      const rows = await q<Record<string, any>[]>`
        SELECT b.*, (SELECT COUNT(*)::int FROM project p WHERE p.project_set_id = b.id) AS project_count
        FROM project_set b
        ORDER BY b.sort_order ASC, b.created_at DESC
      `;
      return rows.map((r) => ({
        ...mapProjectSetRow(r),
        projectCount: Number(r.project_count ?? 0),
      }));
    },

    async findProjectSetById(projectSetId) {
      const rows = await q<
        Record<string, any>[]
      >`SELECT * FROM project_set WHERE id = ${projectSetId}`;
      return rows[0] ? mapProjectSetRow(rows[0]) : undefined;
    },

    async findProjectSetByCode(code) {
      const rows = await q<Record<string, any>[]>`SELECT * FROM project_set WHERE code = ${code}`;
      return rows[0] ? mapProjectSetRow(rows[0]) : undefined;
    },

    async createProjectSet(input) {
      await q`
        INSERT INTO project_set (id, code, name, description, sort_order)
        VALUES (${input.id}, ${input.code}, ${input.name}, ${input.description ?? null}, ${input.sortOrder})
      `;
    },

    async updateProjectSet(projectSetId, patch) {
      const update = new UpdateBuilder('postgres', 'project_set')
        .set('name', patch.name)
        .set('description', patch.description)
        .set('sort_order', patch.sortOrder);
      if (!update.hasChanges) return;
      const statement = update.buildById(projectSetId);
      await q.unsafe(statement.sql, statement.args as any[]);
    },

    async deleteProjectSet(projectSetId) {
      await q`DELETE FROM project_set WHERE id = ${projectSetId}`;
    },

    async setProjectsProjectSet(projectIds, projectSetId) {
      for (const id of projectIds) {
        await q`UPDATE project SET project_set_id = ${projectSetId}, updated_at = NOW() WHERE id = ${id}`;
      }
    },
  };

  return { projectSets };
}
