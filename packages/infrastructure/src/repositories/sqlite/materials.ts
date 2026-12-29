import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { MaterialRepository } from '../../../../domain/src/ports/materials.ts';
import { createMaterialRowMappers } from '../material-row-mappers.ts';
import { sqliteRowCodec } from './row-mappers.ts';

const { mapMaterialRow } = createMaterialRowMappers(sqliteRowCodec);

type Row = Record<string, any>;

const ORDER = 'ORDER BY material_kind_code ASC, series_id ASC, version_no DESC';

/** 资料的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createMaterialRepository(db: DbClient): MaterialRepository {
  return {
    async listProjectMaterials(projectId) {
      const rows = db
        .prepare(`SELECT * FROM material WHERE project_id = ? ${ORDER}`)
        .all(projectId) as Row[];
      return rows.map(mapMaterialRow);
    },

    async findMaterial(id) {
      const row = db.prepare(`SELECT * FROM material WHERE id = ?`).get(id) as Row | undefined;
      return row ? mapMaterialRow(row) : undefined;
    },

    async listSeries(seriesId) {
      const rows = db
        .prepare(`SELECT * FROM material WHERE series_id = ? ORDER BY version_no DESC`)
        .all(seriesId) as Row[];
      return rows.map(mapMaterialRow);
    },

    async createMaterial(m) {
      db.prepare(
        `INSERT INTO material (id, project_id, material_kind_code, series_id, version_no, title, form, url,
           file_name, file_size, mime_type, checksum, storage_path, note, uploaded_by, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        m.id,
        m.projectId,
        m.materialKindCode,
        m.seriesId,
        m.versionNo,
        m.title,
        m.form,
        m.url,
        m.fileName,
        m.fileSize,
        m.mimeType,
        m.checksum,
        m.storagePath,
        m.note,
        m.uploadedBy,
        m.uploadedAt,
      );
    },

    async deleteMaterials(ids) {
      const del = db.prepare(`DELETE FROM material WHERE id = ?`);
      for (const id of ids) del.run(id);
    },

    async countByStoragePath(storagePath) {
      const row = db
        .prepare(`SELECT COUNT(*) AS n FROM material WHERE storage_path = ?`)
        .get(storagePath) as { n: number };
      return Number(row.n);
    },

    async listKindCodesByProjects(projectIds) {
      if (projectIds.length === 0) return [];
      const marks = projectIds.map(() => '?').join(', ');
      const rows = db
        .prepare(
          `SELECT DISTINCT project_id, material_kind_code FROM material WHERE project_id IN (${marks})`,
        )
        .all(...projectIds) as Array<{ project_id: string; material_kind_code: string }>;
      return rows.map((r) => ({ projectId: r.project_id, materialKindCode: r.material_kind_code }));
    },
  };
}
