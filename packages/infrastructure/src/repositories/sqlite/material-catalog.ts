import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type {
  MaterialKindRepository,
  MaterialSetRepository,
} from '../../../../domain/src/ports/templates.ts';
import type { MaterialSetEntry } from '../../../../domain/src/materials/material-sets.ts';
import { createTemplateRowMappers } from '../template-row-mappers.ts';
import { UpdateBuilder } from '../update-builder.ts';
import { sqliteRowCodec } from './row-mappers.ts';

const { mapMaterialKindRow, mapMaterialSetRows } = createTemplateRowMappers(sqliteRowCodec);

type Row = Record<string, any>;

/** 材料名录与材料集的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createMaterialCatalogRepositories(db: DbClient): {
  materialKinds: MaterialKindRepository;
  materialSets: MaterialSetRepository;
} {
  const materialKinds: MaterialKindRepository = {
    async listMaterialKinds() {
      const rows = db
        .prepare(`SELECT * FROM material_kind ORDER BY sort_order ASC, code ASC`)
        .all() as Row[];
      return rows.map(mapMaterialKindRow);
    },

    async findMaterialKind(code) {
      const row = db.prepare(`SELECT * FROM material_kind WHERE code = ?`).get(code) as
        | Row
        | undefined;
      return row ? mapMaterialKindRow(row) : undefined;
    },

    async createMaterialKind(k) {
      db.prepare(
        `INSERT INTO material_kind (code, name, tags_json, default_submitter, suggested_stages_json,
           suggested_task_kinds_json, condition, note, sort_order, is_active, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        k.code,
        k.name,
        JSON.stringify(k.tags),
        k.defaultSubmitter,
        JSON.stringify(k.suggestedStages),
        JSON.stringify(k.suggestedTaskKinds),
        k.condition,
        k.note,
        k.sortOrder,
        k.isActive ? 1 : 0,
        k.actorId,
      );
    },

    async updateMaterialKind(code, f, actorId) {
      const statement = new UpdateBuilder('sqlite', 'material_kind')
        .set('name', f.name)
        .setJson('tags_json', f.tags)
        .set('default_submitter', f.defaultSubmitter)
        .setJson('suggested_stages_json', f.suggestedStages)
        .setJson('suggested_task_kinds_json', f.suggestedTaskKinds)
        .set('condition', f.condition)
        .set('note', f.note)
        .set('sort_order', f.sortOrder)
        .setBoolean('is_active', f.isActive)
        .set('updated_by', actorId)
        .buildByKey('code', code);
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },
  };

  const saveEntries = (setCode: string, entries: MaterialSetEntry[]) => {
    db.prepare(`DELETE FROM material_set_entry WHERE set_code = ?`).run(setCode);
    const ins = db.prepare(
      `INSERT INTO material_set_entry (set_code, seq, material_kind_code, required, note)
       VALUES (?, ?, ?, ?, ?)`,
    );
    entries.forEach((e, i) =>
      ins.run(setCode, i + 1, e.materialKindCode, e.required ? 1 : 0, e.note),
    );
  };

  const materialSets: MaterialSetRepository = {
    async listMaterialSets() {
      const sets = db
        .prepare(`SELECT * FROM material_set ORDER BY sort_order ASC, code ASC`)
        .all() as Row[];
      const entries = db
        .prepare(`SELECT * FROM material_set_entry ORDER BY set_code, seq`)
        .all() as Row[];
      return mapMaterialSetRows(sets, entries);
    },

    async findMaterialSet(code) {
      const set = db.prepare(`SELECT * FROM material_set WHERE code = ?`).get(code) as
        | Row
        | undefined;
      if (!set) return undefined;
      const entries = db
        .prepare(`SELECT * FROM material_set_entry WHERE set_code = ? ORDER BY seq`)
        .all(code) as Row[];
      return mapMaterialSetRows([set], entries)[0];
    },

    async createMaterialSet(s) {
      db.prepare(
        `INSERT INTO material_set (code, name, description, sort_order, is_active, updated_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(s.code, s.name, s.description, s.sortOrder, s.isActive ? 1 : 0, s.actorId);
      saveEntries(s.code, s.entries);
    },

    async updateMaterialSet(code, f, actorId) {
      const statement = new UpdateBuilder('sqlite', 'material_set')
        .set('name', f.name)
        .set('description', f.description)
        .set('sort_order', f.sortOrder)
        .setBoolean('is_active', f.isActive)
        .set('updated_by', actorId)
        .buildByKey('code', code);
      db.prepare(statement.sql).run(...(statement.args as any[]));
      saveEntries(code, f.entries);
    },
  };

  return { materialKinds, materialSets };
}
