import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { CapabilityRepository } from '../../../../domain/src/ports/capabilities.ts';
import { createCapabilityRowMappers } from '../capability-row-mappers.ts';
import { UpdateBuilder } from '../update-builder.ts';
import { sqliteRowCodec } from './row-mappers.ts';

const { mapListRow, mapEntryRow, mapCapabilityRow, mapRelationRow, mapAchievementRow } =
  createCapabilityRowMappers(sqliteRowCodec);

type Row = Record<string, any>;
const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/** 能力与成果库的 SQLite 仓储实现。 */
export function createCapabilityRepository(db: DbClient): CapabilityRepository {
  return {
    async findListByTaskAndProject(taskId, projectId) {
      const row = db
        .prepare(`SELECT * FROM capability_list WHERE task_id = ? AND project_id = ?`)
        .get(taskId, projectId) as Row | undefined;
      return row ? mapListRow(row) : null;
    },

    async findListById(listId) {
      const row = db.prepare(`SELECT * FROM capability_list WHERE id = ?`).get(listId) as
        | Row
        | undefined;
      return row ? mapListRow(row) : null;
    },

    async listListsByTask(taskId) {
      const rows = db
        .prepare(`SELECT * FROM capability_list WHERE task_id = ? ORDER BY updated_at DESC`)
        .all(taskId) as Row[];
      return rows.map(mapListRow);
    },

    async upsertList(list) {
      db.prepare(
        `INSERT INTO capability_list (id, task_id, project_id, material_id, note, uploaded_by, uploaded_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(task_id, project_id) DO UPDATE SET
           material_id = excluded.material_id,
           note = excluded.note,
           uploaded_by = excluded.uploaded_by,
           uploaded_at = excluded.uploaded_at,
           updated_at = excluded.updated_at`,
      ).run(
        list.id,
        list.taskId,
        list.projectId,
        list.materialId,
        list.note,
        list.uploadedBy,
        list.uploadedAt,
        list.createdAt,
        list.updatedAt,
      );
    },

    async listEntriesByList(listId) {
      const rows = db
        .prepare(
          `SELECT * FROM capability_list_entry WHERE list_id = ? ORDER BY created_at ASC, id ASC`,
        )
        .all(listId) as Row[];
      return rows.map(mapEntryRow);
    },

    async listEntriesByTargetCapability(capabilityId) {
      const rows = db
        .prepare(
          `SELECT * FROM capability_list_entry WHERE target_capability_id = ? ORDER BY created_at ASC`,
        )
        .all(capabilityId) as Row[];
      return rows.map(mapEntryRow);
    },

    async findEntry(entryId) {
      const row = db.prepare(`SELECT * FROM capability_list_entry WHERE id = ?`).get(entryId) as
        | Row
        | undefined;
      return row ? mapEntryRow(row) : null;
    },

    async replacePendingEntries(listId, entries) {
      db.prepare(`DELETE FROM capability_list_entry WHERE list_id = ? AND status = 'PENDING'`).run(
        listId,
      );
      const stmt = db.prepare(
        `INSERT INTO capability_list_entry
           (id, list_id, name, entry_kind, type_code, description, version, registration_no,
            registered_at, resolution, target_capability_id, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const e of entries) {
        stmt.run(
          e.id,
          e.listId,
          e.name,
          e.entryKind,
          e.typeCode,
          e.description,
          e.version,
          e.registrationNo,
          e.registeredAt,
          e.resolution,
          e.targetCapabilityId,
          e.status,
          e.createdAt,
          e.updatedAt,
        );
      }
    },

    async updateEntryResolution(entryId, resolution, targetCapabilityId) {
      db.prepare(
        `UPDATE capability_list_entry
         SET resolution = ?, target_capability_id = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(resolution, targetCapabilityId, entryId);
    },

    async markEntriesRegistered(entryIds) {
      if (entryIds.length === 0) return;
      db.prepare(
        `UPDATE capability_list_entry
         SET status = 'REGISTERED', updated_at = datetime('now')
         WHERE id IN (${marks(entryIds.length)})`,
      ).run(...entryIds);
    },

    async listCapabilities(filter) {
      const where: string[] = ['1 = 1'];
      const args: unknown[] = [];
      if (filter?.capabilityType) {
        where.push('c.capability_type = ?');
        args.push(filter.capabilityType);
      }
      if (filter?.sourceProjectId) {
        where.push('c.source_project_id = ?');
        args.push(filter.sourceProjectId);
      }
      if (filter?.projectSetId) {
        where.push('p.project_set_id = ?');
        args.push(filter.projectSetId);
      }
      if (filter?.keyword) {
        where.push('(LOWER(c.name) LIKE ? OR LOWER(c.description) LIKE ?)');
        const kw = `%${filter.keyword.toLowerCase()}%`;
        args.push(kw, kw);
      }
      const rows = db
        .prepare(
          `SELECT c.* FROM capability c
           JOIN project p ON p.id = c.source_project_id
           WHERE ${where.join(' AND ')}
           ORDER BY c.created_at DESC, c.id DESC`,
        )
        .all(...(args as any[])) as Row[];
      return rows.map(mapCapabilityRow);
    },

    async findCapability(id) {
      const row = db.prepare(`SELECT * FROM capability WHERE id = ?`).get(id) as Row | undefined;
      return row ? mapCapabilityRow(row) : null;
    },

    async createCapabilities(items) {
      const stmt = db.prepare(
        `INSERT INTO capability
           (id, capability_type, name, description, version, previous_version_id,
            source_project_id, source_entry_id, availability_override, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const c of items) {
        stmt.run(
          c.id,
          c.capabilityType,
          c.name,
          c.description,
          c.version,
          c.previousVersionId,
          c.sourceProjectId,
          c.sourceEntryId,
          c.availabilityOverride,
          c.createdBy,
          c.createdAt,
          c.updatedAt,
        );
      }
    },

    async updateCapability(id, patch) {
      const b = new UpdateBuilder('sqlite', 'capability');
      b.set('name', patch.name);
      b.set('capability_type', patch.capabilityType);
      b.set('description', patch.description);
      b.set('version', patch.version);
      b.set('availability_override', patch.availabilityOverride);
      if (!b.hasChanges) return;
      const stmt = b.buildById(id);
      db.prepare(stmt.sql).run(...(stmt.args as any[]));
    },

    async listAllRelations() {
      const rows = db
        .prepare(`SELECT * FROM capability_relation ORDER BY created_at ASC`)
        .all() as Row[];
      return rows.map(mapRelationRow);
    },

    async listRelationsForCapability(capabilityId) {
      const rows = db
        .prepare(
          `SELECT * FROM capability_relation
           WHERE from_capability_id = ? OR to_capability_id = ?
           ORDER BY created_at ASC`,
        )
        .all(capabilityId, capabilityId) as Row[];
      return rows.map(mapRelationRow);
    },

    async createRelation(rel) {
      db.prepare(
        `INSERT INTO capability_relation (id, from_capability_id, to_capability_id, relation_type, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        rel.id,
        rel.fromCapabilityId,
        rel.toCapabilityId,
        rel.relationType,
        rel.createdBy,
        rel.createdAt,
      );
    },

    async deleteRelation(id) {
      db.prepare(`DELETE FROM capability_relation WHERE id = ?`).run(id);
    },

    async listAchievements(filter) {
      const where: string[] = ['1 = 1'];
      const args: unknown[] = [];
      if (filter?.achievementType) {
        where.push('a.achievement_type = ?');
        args.push(filter.achievementType);
      }
      if (filter?.status) {
        where.push('a.status = ?');
        args.push(filter.status);
      }
      if (filter?.sourceProjectId) {
        where.push('a.source_project_id = ?');
        args.push(filter.sourceProjectId);
      }
      if (filter?.projectSetId) {
        where.push('p.project_set_id = ?');
        args.push(filter.projectSetId);
      }
      if (filter?.keyword) {
        where.push("(LOWER(a.title) LIKE ? OR LOWER(COALESCE(a.registration_no, '')) LIKE ?)");
        const kw = `%${filter.keyword.toLowerCase()}%`;
        args.push(kw, kw);
      }
      const rows = db
        .prepare(
          `SELECT a.* FROM achievement a
           JOIN project p ON p.id = a.source_project_id
           WHERE ${where.join(' AND ')}
           ORDER BY a.created_at DESC, a.id DESC`,
        )
        .all(...(args as any[])) as Row[];
      return rows.map(mapAchievementRow);
    },

    async findAchievement(id) {
      const row = db.prepare(`SELECT * FROM achievement WHERE id = ?`).get(id) as Row | undefined;
      return row ? mapAchievementRow(row) : null;
    },

    async createAchievements(items) {
      const stmt = db.prepare(
        `INSERT INTO achievement
           (id, achievement_type, title, status, registration_no, registered_at,
            source_project_id, source_entry_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const a of items) {
        stmt.run(
          a.id,
          a.achievementType,
          a.title,
          a.status,
          a.registrationNo,
          a.registeredAt,
          a.sourceProjectId,
          a.sourceEntryId,
          a.createdBy,
          a.createdAt,
          a.updatedAt,
        );
      }
    },

    async updateAchievement(id, patch) {
      const b = new UpdateBuilder('sqlite', 'achievement');
      b.set('title', patch.title);
      b.set('achievement_type', patch.achievementType);
      b.set('status', patch.status);
      b.set('registration_no', patch.registrationNo);
      b.set('registered_at', patch.registeredAt);
      if (!b.hasChanges) return;
      const stmt = b.buildById(id);
      db.prepare(stmt.sql).run(...(stmt.args as any[]));
    },
  };
}
