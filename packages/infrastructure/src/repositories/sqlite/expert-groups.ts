import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { ExpertGroupRepository } from '../../../../domain/src/ports/expert-groups.ts';
import type { ExpertGroup } from '../../../../domain/src/review/assignments/expert-groups.ts';
import { sqliteTimeToIso } from '../../../../db/src/pg/converters.ts';
import { UpdateBuilder } from '../update-builder.ts';

/** 专家组仓储的 SQLite 实现。 */
export function createExpertGroupRepository(db: DbClient): ExpertGroupRepository {
  function loadMembersByGroup(groupIds: string[]): Map<string, string[]> {
    const map = new Map<string, string[]>(groupIds.map((id) => [id, []]));
    if (groupIds.length === 0) return map;
    const rows = db
      .prepare(
        `SELECT group_id, user_id FROM expert_group_member
         WHERE group_id IN (${groupIds.map(() => '?').join(', ')})
         ORDER BY sort_order, user_id`,
      )
      .all(...groupIds) as Array<{ group_id: string; user_id: string }>;
    for (const r of rows) map.get(r.group_id)?.push(r.user_id);
    return map;
  }

  function mapRow(r: Record<string, any>, memberIds: string[]): ExpertGroup {
    return {
      id: r.id,
      name: r.name,
      description: r.description ?? null,
      isActive: Boolean(r.is_active),
      memberIds,
      createdBy: r.created_by,
      createdAt: sqliteTimeToIso(r.created_at)!,
      updatedAt: sqliteTimeToIso(r.updated_at)!,
    };
  }

  return {
    async listExpertGroups(opts) {
      const where = opts?.includeInactive ? '' : 'WHERE is_active = 1';
      const rows = db
        .prepare(`SELECT * FROM expert_group ${where} ORDER BY is_active DESC, name, id`)
        .all() as Array<Record<string, any>>;
      const members = loadMembersByGroup(rows.map((r) => r.id));
      return rows.map((r) => mapRow(r, members.get(r.id) ?? []));
    },

    async findExpertGroupById(id) {
      const row = db.prepare(`SELECT * FROM expert_group WHERE id = ?`).get(id) as
        | Record<string, any>
        | undefined;
      if (!row) return undefined;
      const members = loadMembersByGroup([id]);
      return mapRow(row, members.get(id) ?? []);
    },

    async findExpertGroupByName(name) {
      const row = db.prepare(`SELECT * FROM expert_group WHERE name = ?`).get(name) as
        | Record<string, any>
        | undefined;
      if (!row) return undefined;
      const members = loadMembersByGroup([row.id]);
      return mapRow(row, members.get(row.id) ?? []);
    },

    async createExpertGroup(input) {
      db.prepare(
        `INSERT INTO expert_group (id, name, description, is_active, created_by)
         VALUES (?, ?, ?, 1, ?)`,
      ).run(input.id, input.name, input.description, input.createdBy);
      const stmt = db.prepare(
        `INSERT INTO expert_group_member (group_id, user_id, sort_order) VALUES (?, ?, ?)`,
      );
      input.memberIds.forEach((uid, idx) => stmt.run(input.id, uid, idx + 1));
    },

    async updateExpertGroup(id, patch) {
      const update = new UpdateBuilder('sqlite', 'expert_group')
        .set('name', patch.name)
        .set('description', patch.description)
        .setBoolean('is_active', patch.isActive);
      if (!update.hasChanges) return;
      const statement = update.buildById(id);
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },

    async setExpertGroupMembers(id, memberIds) {
      db.prepare(`DELETE FROM expert_group_member WHERE group_id = ?`).run(id);
      const stmt = db.prepare(
        `INSERT INTO expert_group_member (group_id, user_id, sort_order) VALUES (?, ?, ?)`,
      );
      memberIds.forEach((uid, idx) => stmt.run(id, uid, idx + 1));
      db.prepare(`UPDATE expert_group SET updated_at = datetime('now') WHERE id = ?`).run(id);
    },
  };
}
