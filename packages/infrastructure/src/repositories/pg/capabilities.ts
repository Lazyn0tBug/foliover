import type { Sql } from 'postgres';
import type { CapabilityRepository } from '../../../../domain/src/ports/capabilities.ts';
import { createCapabilityRowMappers } from '../capability-row-mappers.ts';
import { UpdateBuilder } from '../update-builder.ts';
import { pgRowCodec } from './row-mappers.ts';

const { mapListRow, mapEntryRow, mapCapabilityRow, mapRelationRow, mapAchievementRow } =
  createCapabilityRowMappers(pgRowCodec);

type Row = Record<string, any>;

/** 能力与成果库的 PostgreSQL 仓储实现。 */
export function createCapabilityRepository(q: Sql): CapabilityRepository {
  return {
    async findListByProject(projectId) {
      const rows = await q<Row[]>`
        SELECT * FROM capability_list WHERE project_id = ${projectId}`;
      return rows[0] ? mapListRow(rows[0]) : null;
    },

    async findListById(listId) {
      const rows = await q<Row[]>`SELECT * FROM capability_list WHERE id = ${listId}`;
      return rows[0] ? mapListRow(rows[0]) : null;
    },

    async upsertList(list) {
      await q`
        INSERT INTO capability_list (id, project_id, material_id, note, uploaded_by, uploaded_at, created_at, updated_at)
        VALUES (${list.id}, ${list.projectId}, ${list.materialId}, ${list.note},
          ${list.uploadedBy}, ${list.uploadedAt}, ${list.createdAt}, ${list.updatedAt})
        ON CONFLICT (project_id) DO UPDATE SET
          material_id = EXCLUDED.material_id,
          note = EXCLUDED.note,
          uploaded_by = EXCLUDED.uploaded_by,
          uploaded_at = EXCLUDED.uploaded_at,
          updated_at = EXCLUDED.updated_at`;
    },

    async listEntriesByList(listId) {
      const rows = await q<Row[]>`
        SELECT * FROM capability_list_entry WHERE list_id = ${listId} ORDER BY created_at ASC, id ASC`;
      return rows.map(mapEntryRow);
    },

    async listEntriesByTargetCapability(capabilityId) {
      const rows = await q<Row[]>`
        SELECT * FROM capability_list_entry WHERE target_capability_id = ${capabilityId} ORDER BY created_at ASC`;
      return rows.map(mapEntryRow);
    },

    async findEntry(entryId) {
      const rows = await q<Row[]>`SELECT * FROM capability_list_entry WHERE id = ${entryId}`;
      return rows[0] ? mapEntryRow(rows[0]) : null;
    },

    async replacePendingEntries(listId, entries) {
      await q`DELETE FROM capability_list_entry WHERE list_id = ${listId} AND status = 'PENDING'`;
      for (const e of entries) {
        await q`
          INSERT INTO capability_list_entry
            (id, list_id, name, entry_kind, type_code, description, version, registration_no,
             registered_at, resolution, target_capability_id, status, created_at, updated_at)
          VALUES (${e.id}, ${e.listId}, ${e.name}, ${e.entryKind}, ${e.typeCode}, ${e.description},
            ${e.version}, ${e.registrationNo}, ${e.registeredAt}, ${e.resolution},
            ${e.targetCapabilityId}, ${e.status}, ${e.createdAt}, ${e.updatedAt})`;
      }
    },

    async updateEntryResolution(entryId, resolution, targetCapabilityId) {
      await q`
        UPDATE capability_list_entry
        SET resolution = ${resolution}, target_capability_id = ${targetCapabilityId}, updated_at = NOW()
        WHERE id = ${entryId}`;
    },

    async markEntriesRegistered(entryIds) {
      if (entryIds.length === 0) return;
      await q`
        UPDATE capability_list_entry
        SET status = 'REGISTERED', updated_at = NOW()
        WHERE id = ANY(${entryIds}::uuid[])`;
    },

    async listCapabilities(filter) {
      const kw = filter?.keyword ? `%${filter.keyword.toLowerCase()}%` : null;
      const rows = await q<Row[]>`
        SELECT c.* FROM capability c
        JOIN project p ON p.id = c.source_project_id
        WHERE (${filter?.capabilityType ?? null}::varchar IS NULL OR c.capability_type = ${filter?.capabilityType ?? null})
          AND (${filter?.sourceProjectId ?? null}::uuid IS NULL OR c.source_project_id = ${filter?.sourceProjectId ?? null}::uuid)
          AND (${filter?.projectSetId ?? null}::uuid IS NULL OR p.project_set_id = ${filter?.projectSetId ?? null}::uuid)
          AND (${kw}::text IS NULL OR LOWER(c.name) LIKE ${kw} OR LOWER(c.description) LIKE ${kw})
        ORDER BY c.created_at DESC, c.id DESC`;
      return rows.map(mapCapabilityRow);
    },

    async findCapability(id) {
      const rows = await q<Row[]>`SELECT * FROM capability WHERE id = ${id}`;
      return rows[0] ? mapCapabilityRow(rows[0]) : null;
    },

    async createCapabilities(items) {
      for (const c of items) {
        await q`
          INSERT INTO capability
            (id, capability_type, name, description, version, previous_version_id,
             source_project_id, source_entry_id, availability_override, metadata_json, created_by, created_at, updated_at)
          VALUES (${c.id}, ${c.capabilityType}, ${c.name}, ${c.description}, ${c.version},
            ${c.previousVersionId}, ${c.sourceProjectId}, ${c.sourceEntryId}, ${c.availabilityOverride},
            ${q.json((c.metadata ?? {}) as any)},
            ${c.createdBy}, ${c.createdAt}, ${c.updatedAt})`;
      }
    },

    async updateCapability(id, patch) {
      const b = new UpdateBuilder('postgres', 'capability');
      b.set('name', patch.name);
      b.set('capability_type', patch.capabilityType);
      b.set('description', patch.description);
      b.set('version', patch.version);
      b.set('availability_override', patch.availabilityOverride);
      if (patch.metadata !== undefined) b.setJson('metadata_json', patch.metadata);
      if (!b.hasChanges) return;
      const stmt = b.buildById(id);
      await q.unsafe(stmt.sql, stmt.args as any[]);
    },

    async listAllRelations() {
      const rows = await q<Row[]>`SELECT * FROM capability_relation ORDER BY created_at ASC`;
      return rows.map(mapRelationRow);
    },

    async listRelationsForCapability(capabilityId) {
      const rows = await q<Row[]>`
        SELECT * FROM capability_relation
        WHERE from_capability_id = ${capabilityId} OR to_capability_id = ${capabilityId}
        ORDER BY created_at ASC`;
      return rows.map(mapRelationRow);
    },

    async createRelation(rel) {
      await q`
        INSERT INTO capability_relation (id, from_capability_id, to_capability_id, relation_type, created_by, created_at)
        VALUES (${rel.id}, ${rel.fromCapabilityId}, ${rel.toCapabilityId}, ${rel.relationType}, ${rel.createdBy}, ${rel.createdAt})`;
    },

    async deleteRelation(id) {
      await q`DELETE FROM capability_relation WHERE id = ${id}`;
    },

    async listAchievements(filter) {
      const kw = filter?.keyword ? `%${filter.keyword.toLowerCase()}%` : null;
      const rows = await q<Row[]>`
        SELECT a.* FROM achievement a
        JOIN project p ON p.id = a.source_project_id
        WHERE (${filter?.achievementType ?? null}::varchar IS NULL OR a.achievement_type = ${filter?.achievementType ?? null})
          AND (${filter?.status ?? null}::varchar IS NULL OR a.status = ${filter?.status ?? null})
          AND (${filter?.sourceProjectId ?? null}::uuid IS NULL OR a.source_project_id = ${filter?.sourceProjectId ?? null}::uuid)
          AND (${filter?.projectSetId ?? null}::uuid IS NULL OR p.project_set_id = ${filter?.projectSetId ?? null}::uuid)
          AND (${kw}::text IS NULL OR LOWER(a.title) LIKE ${kw} OR LOWER(COALESCE(a.registration_no, '')) LIKE ${kw})
        ORDER BY a.created_at DESC, a.id DESC`;
      return rows.map(mapAchievementRow);
    },

    async findAchievement(id) {
      const rows = await q<Row[]>`SELECT * FROM achievement WHERE id = ${id}`;
      return rows[0] ? mapAchievementRow(rows[0]) : null;
    },

    async createAchievements(items) {
      for (const a of items) {
        await q`
          INSERT INTO achievement
            (id, achievement_type, title, status, registration_no, registered_at,
             source_project_id, source_entry_id, metadata_json, created_by, created_at, updated_at)
          VALUES (${a.id}, ${a.achievementType}, ${a.title}, ${a.status}, ${a.registrationNo},
            ${a.registeredAt}, ${a.sourceProjectId}, ${a.sourceEntryId}, ${q.json((a.metadata ?? {}) as any)},
            ${a.createdBy}, ${a.createdAt}, ${a.updatedAt})`;
      }
    },

    async updateAchievement(id, patch) {
      const b = new UpdateBuilder('postgres', 'achievement');
      b.set('title', patch.title);
      b.set('achievement_type', patch.achievementType);
      b.set('status', patch.status);
      b.set('registration_no', patch.registrationNo);
      b.set('registered_at', patch.registeredAt);
      if (patch.metadata !== undefined) b.setJson('metadata_json', patch.metadata);
      if (!b.hasChanges) return;
      const stmt = b.buildById(id);
      await q.unsafe(stmt.sql, stmt.args as any[]);
    },
  };
}
