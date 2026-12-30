import type { Sql } from 'postgres';
import type { ExpertGroupRepository } from '../../../../domain/src/ports/expert-groups.ts';
import type { ExpertGroup } from '../../../../domain/src/review/assignments/expert-groups.ts';
import { UpdateBuilder } from '../update-builder.ts';

/** 专家组仓储的 PostgreSQL 实现。 */
export function createExpertGroupRepository(q: Sql): ExpertGroupRepository {
  async function loadMembersByGroup(groupIds: string[]): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>(groupIds.map((id) => [id, []]));
    if (groupIds.length === 0) return map;
    const rows = await q<{ group_id: string; user_id: string }[]>`
      SELECT group_id, user_id FROM expert_group_member
      WHERE group_id = ANY(${groupIds}::uuid[])
      ORDER BY sort_order, user_id
    `;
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
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
    };
  }

  return {
    async listExpertGroups(opts) {
      const rows = opts?.includeInactive
        ? await q<Record<string, any>[]>`
            SELECT * FROM expert_group ORDER BY is_active DESC, name, id
          `
        : await q<Record<string, any>[]>`
            SELECT * FROM expert_group WHERE is_active = TRUE ORDER BY name, id
          `;
      const members = await loadMembersByGroup(rows.map((r) => r.id));
      return rows.map((r) => mapRow(r, members.get(r.id) ?? []));
    },

    async findExpertGroupById(id) {
      const rows = await q<Record<string, any>[]>`SELECT * FROM expert_group WHERE id = ${id}`;
      if (!rows[0]) return undefined;
      const members = await loadMembersByGroup([id]);
      return mapRow(rows[0], members.get(id) ?? []);
    },

    async findExpertGroupByName(name) {
      const rows = await q<Record<string, any>[]>`SELECT * FROM expert_group WHERE name = ${name}`;
      if (!rows[0]) return undefined;
      const members = await loadMembersByGroup([rows[0].id]);
      return mapRow(rows[0], members.get(rows[0].id) ?? []);
    },

    async createExpertGroup(input) {
      await q`
        INSERT INTO expert_group (id, name, description, is_active, created_by)
        VALUES (${input.id}, ${input.name}, ${input.description}, TRUE, ${input.createdBy})
      `;
      for (const [idx, uid] of input.memberIds.entries()) {
        await q`
          INSERT INTO expert_group_member (group_id, user_id, sort_order)
          VALUES (${input.id}, ${uid}, ${idx + 1})
        `;
      }
    },

    async updateExpertGroup(id, patch) {
      const update = new UpdateBuilder('postgres', 'expert_group')
        .set('name', patch.name)
        .set('description', patch.description)
        .setBoolean('is_active', patch.isActive);
      if (!update.hasChanges) return;
      const statement = update.buildById(id);
      await q.unsafe(statement.sql, statement.args as any[]);
    },

    async setExpertGroupMembers(id, memberIds) {
      await q`DELETE FROM expert_group_member WHERE group_id = ${id}`;
      for (const [idx, uid] of memberIds.entries()) {
        await q`
          INSERT INTO expert_group_member (group_id, user_id, sort_order)
          VALUES (${id}, ${uid}, ${idx + 1})
        `;
      }
      await q`UPDATE expert_group SET updated_at = NOW() WHERE id = ${id}`;
    },
  };
}
