import type { Sql } from 'postgres';
import type { MaterialRepository } from '../../../../domain/src/ports/materials.ts';
import { createMaterialRowMappers } from '../material-row-mappers.ts';
import { pgRowCodec } from './row-mappers.ts';

const { mapMaterialRow } = createMaterialRowMappers(pgRowCodec);

type Row = Record<string, any>;

/** 资料的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createMaterialRepository(q: Sql): MaterialRepository {
  return {
    async listProjectMaterials(projectId) {
      const rows = await q<Row[]>`
        SELECT * FROM material WHERE project_id = ${projectId}
        ORDER BY material_kind_code ASC, series_id ASC, version_no DESC`;
      return rows.map(mapMaterialRow);
    },

    async findMaterial(id) {
      const [row] = await q<Row[]>`SELECT * FROM material WHERE id = ${id}`;
      return row ? mapMaterialRow(row) : undefined;
    },

    async listSeries(seriesId) {
      const rows = await q<Row[]>`
        SELECT * FROM material WHERE series_id = ${seriesId} ORDER BY version_no DESC`;
      return rows.map(mapMaterialRow);
    },

    async createMaterial(m) {
      await q`
        INSERT INTO material (id, project_id, material_kind_code, series_id, version_no, title, form, url,
          file_name, file_size, mime_type, checksum, storage_path, note, uploaded_by, uploaded_at)
        VALUES (${m.id}, ${m.projectId}, ${m.materialKindCode}, ${m.seriesId}, ${m.versionNo}, ${m.title},
          ${m.form}, ${m.url}, ${m.fileName}, ${m.fileSize}, ${m.mimeType}, ${m.checksum}, ${m.storagePath},
          ${m.note}, ${m.uploadedBy}, ${m.uploadedAt})`;
    },

    async deleteMaterials(ids) {
      if (ids.length === 0) return;
      await q`DELETE FROM material WHERE id = ANY(${[...ids]}::uuid[])`;
    },

    async countByStoragePath(storagePath) {
      const [row] = await q<{ n: string }[]>`
        SELECT COUNT(*) AS n FROM material WHERE storage_path = ${storagePath}`;
      return Number(row?.n ?? 0);
    },

    async listKindCodesByProjects(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await q<Array<{ project_id: string; material_kind_code: string }>>`
        SELECT DISTINCT project_id::text AS project_id, material_kind_code FROM material
        WHERE project_id = ANY(${projectIds as string[]}::uuid[])`;
      return rows.map((r) => ({ projectId: r.project_id, materialKindCode: r.material_kind_code }));
    },
  };
}
