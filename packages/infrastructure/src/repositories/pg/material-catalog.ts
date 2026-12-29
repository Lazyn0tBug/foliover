import type { Sql } from 'postgres';
import type {
  MaterialKindRepository,
  MaterialSetRepository,
} from '../../../../domain/src/ports/templates.ts';
import type { MaterialSetEntry } from '../../../../domain/src/materials/material-sets.ts';
import { createTemplateRowMappers } from '../template-row-mappers.ts';
import { UpdateBuilder } from '../update-builder.ts';
import { pgRowCodec } from './row-mappers.ts';

const { mapMaterialKindRow, mapMaterialSetRows } = createTemplateRowMappers(pgRowCodec);

type Row = Record<string, any>;
const json = (v: unknown) => JSON.stringify(v);

/** 材料名录与材料集的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createMaterialCatalogRepositories(q: Sql): {
  materialKinds: MaterialKindRepository;
  materialSets: MaterialSetRepository;
} {
  const materialKinds: MaterialKindRepository = {
    async listMaterialKinds() {
      const rows = await q<Row[]>`SELECT * FROM material_kind ORDER BY sort_order ASC, code ASC`;
      return rows.map(mapMaterialKindRow);
    },

    async findMaterialKind(code) {
      const rows = await q<Row[]>`SELECT * FROM material_kind WHERE code = ${code}`;
      return rows[0] ? mapMaterialKindRow(rows[0]) : undefined;
    },

    async createMaterialKind(k) {
      await q`
        INSERT INTO material_kind (code, name, tags_json, default_submitter, suggested_stages_json,
          suggested_task_kinds_json, condition, note, sort_order, is_active, updated_by)
        VALUES (${k.code}, ${k.name}, ${json(k.tags)}::text::jsonb, ${k.defaultSubmitter},
          ${json(k.suggestedStages)}::text::jsonb, ${json(k.suggestedTaskKinds)}::text::jsonb,
          ${k.condition}, ${k.note}, ${k.sortOrder}, ${k.isActive}, ${k.actorId})`;
    },

    async updateMaterialKind(code, f, actorId) {
      const statement = new UpdateBuilder('postgres', 'material_kind')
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
      await q.unsafe(statement.sql, statement.args as any[]);
    },
  };

  const saveEntries = async (setCode: string, entries: MaterialSetEntry[]) => {
    await q`DELETE FROM material_set_entry WHERE set_code = ${setCode}`;
    for (const [i, e] of entries.entries()) {
      await q`
        INSERT INTO material_set_entry (set_code, seq, material_kind_code, required, note)
        VALUES (${setCode}, ${i + 1}, ${e.materialKindCode}, ${e.required}, ${e.note})`;
    }
  };

  const materialSets: MaterialSetRepository = {
    async listMaterialSets() {
      const sets = await q<Row[]>`SELECT * FROM material_set ORDER BY sort_order ASC, code ASC`;
      const entries = await q<Row[]>`SELECT * FROM material_set_entry ORDER BY set_code, seq`;
      return mapMaterialSetRows(sets, entries);
    },

    async findMaterialSet(code) {
      const sets = await q<Row[]>`SELECT * FROM material_set WHERE code = ${code}`;
      if (!sets[0]) return undefined;
      const entries = await q<Row[]>`
        SELECT * FROM material_set_entry WHERE set_code = ${code} ORDER BY seq`;
      return mapMaterialSetRows(sets, entries)[0];
    },

    async createMaterialSet(s) {
      await q`
        INSERT INTO material_set (code, name, description, sort_order, is_active, updated_by)
        VALUES (${s.code}, ${s.name}, ${s.description}, ${s.sortOrder}, ${s.isActive}, ${s.actorId})`;
      await saveEntries(s.code, s.entries);
    },

    async updateMaterialSet(code, f, actorId) {
      const statement = new UpdateBuilder('postgres', 'material_set')
        .set('name', f.name)
        .set('description', f.description)
        .set('sort_order', f.sortOrder)
        .setBoolean('is_active', f.isActive)
        .set('updated_by', actorId)
        .buildByKey('code', code);
      await q.unsafe(statement.sql, statement.args as any[]);
      await saveEntries(code, f.entries);
    },
  };

  return { materialKinds, materialSets };
}
