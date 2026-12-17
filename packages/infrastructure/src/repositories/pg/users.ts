import type { Sql } from 'postgres';
import type { PlatformRole } from '../../../../domain/src/common/types.ts';
import { mapUserRow } from './row-mappers.ts';
import type { UserRepository, ExpertListItem } from '../../../../domain/src/ports/users.ts';

/** 平台用户与专家池的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createUserRepositories(q: Sql): { users: UserRepository } {
  const users: UserRepository = {
    async listUsers(filter) {
      const conditions: string[] = ['1=1'];
      const args: any[] = [];
      if (filter.keyword) {
        const idx = args.length + 1;
        conditions.push(
          `(username ILIKE $${idx} OR display_name ILIKE $${idx} OR COALESCE(emp_no, '') ILIKE $${idx})`,
        );
        args.push(`%${filter.keyword}%`);
      }
      if (filter.deptCode) {
        args.push(filter.deptCode);
        conditions.push(`dept_code = $${args.length}`);
      }
      if (filter.industryCode) {
        args.push(filter.industryCode);
        conditions.push(`industry_code = $${args.length}`);
      }
      if (filter.platformRole) {
        args.push(filter.platformRole);
        conditions.push(`platform_role = $${args.length}`);
      }
      if (typeof filter.isExpert === 'boolean') {
        args.push(filter.isExpert);
        conditions.push(`is_expert = $${args.length}`);
      }
      if (filter.status) {
        args.push(filter.status);
        conditions.push(`status = $${args.length}`);
      }
      const whereSql = conditions.join(' AND ');
      const countRows = await q.unsafe<{ total: number }[]>(
        `SELECT COUNT(*)::int AS total FROM sys_user WHERE ${whereSql}`,
        args,
      );
      const limitIdx = args.length + 1;
      const offsetIdx = args.length + 2;
      const rows = await q.unsafe<Record<string, any>[]>(
        `SELECT * FROM sys_user WHERE ${whereSql} ORDER BY created_at DESC LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...args, filter.pageSize, (filter.page - 1) * filter.pageSize],
      );
      return { items: rows.map(mapUserRow), total: Number(countRows[0]?.total ?? 0) };
    },

    async countUsersByRole() {
      const rows = await q<{ platform_role: PlatformRole; c: number }[]>`
        SELECT platform_role, COUNT(*)::int AS c FROM sys_user GROUP BY platform_role
      `;
      const counts: Record<PlatformRole, number> = { SYS_ADMIN: 0, BIZ_ADMIN: 0, USER: 0 };
      for (const r of rows) {
        if (r.platform_role in counts) {
          counts[r.platform_role] = Number(r.c);
        }
      }
      return counts;
    },

    async listExperts(filter) {
      const conditions: string[] = ['1=1'];
      const args: any[] = [];
      if (!filter.includeNonExperts) {
        conditions.push(`u.is_expert = true`);
      }
      if (filter.industryCode) {
        args.push(filter.industryCode);
        conditions.push(`u.industry_code = $${args.length}`);
      }
      if (filter.keyword) {
        args.push(`%${filter.keyword}%`);
        conditions.push(
          `(u.username ILIKE $${args.length} OR u.display_name ILIKE $${args.length})`,
        );
      }
      const whereSql = conditions.join(' AND ');
      const rows = await q.unsafe<Record<string, any>[]>(
        `SELECT u.id, u.username, u.display_name, u.dept_code, u.industry_code, u.is_expert,
           (
             SELECT COUNT(*)::int
             FROM review_execution_expert ee
             JOIN review_execution e ON e.id = ee.execution_id
             WHERE ee.user_id = u.id AND ee.status = 'ASSIGNED' AND e.lifecycle_status = 'SCORING' AND e.is_revoked = false
           ) AS pending_count
         FROM sys_user u
         WHERE ${whereSql}
         ORDER BY u.is_expert DESC, u.display_name ASC`,
        args,
      );
      return rows.map((r): ExpertListItem => ({
        userId: r.id,
        username: r.username,
        displayName: r.display_name,
        deptCode: r.dept_code,
        industryCode: r.industry_code,
        isExpert: Boolean(r.is_expert),
        pendingCount: Number(r.pending_count ?? 0),
      }));
    },

    async updateExpertStatus(userId, isExpert) {
      await q`UPDATE sys_user SET is_expert = ${isExpert}, updated_at = NOW() WHERE id = ${userId}`;
    },

    async findUserById(userId) {
      const rows = await q<Record<string, any>[]>`SELECT * FROM sys_user WHERE id = ${userId}`;
      return rows[0] ? mapUserRow(rows[0]) : undefined;
    },

    async findUsersByIds(userIds) {
      if (userIds.length === 0) return [];
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM sys_user WHERE id = ANY(${[...new Set(userIds)]}::uuid[])
      `;
      return rows.map(mapUserRow);
    },

    async findUserIdByUsername(username) {
      const rows = await q<{ id: string }[]>`SELECT id FROM sys_user WHERE username = ${username}`;
      return rows[0]?.id;
    },

    async createUser(input) {
      await q`
        INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, job_grade, is_expert, platform_role, status, must_change_pwd)
        VALUES (${input.id}, ${input.username}, ${input.passwordHash}, ${input.displayName}, ${input.empNo ?? null}, ${input.deptCode}, ${input.industryCode}, ${input.jobGrade ?? null}, ${input.isExpert}, ${input.platformRole}, 'ACTIVE', true)
      `;
    },

    async updateUser(userId, patch) {
      await q`
        UPDATE sys_user
        SET display_name = ${patch.displayName},
            dept_code = ${patch.deptCode},
            industry_code = ${patch.industryCode},
            job_grade = ${patch.jobGrade},
            platform_role = ${patch.platformRole},
            status = ${patch.status},
            is_expert = ${patch.isExpert},
            updated_at = NOW()
        WHERE id = ${userId}
      `;
    },

    async resetUserPassword(userId, passwordHash) {
      await q`
        UPDATE sys_user
        SET password_hash = ${passwordHash},
            must_change_pwd = true,
            failed_login_attempts = 0,
            locked_until = NULL,
            updated_at = NOW()
        WHERE id = ${userId}
      `;
    },
  };

  return { users };
}
