import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { RoleId } from '../../../../domain/src/common/permissions.ts';
import { mapUserRow } from './row-mappers.ts';
import { selectByIds } from './select-by-ids.ts';
import type { UserRepository, ExpertListItem } from '../../../../domain/src/ports/users.ts';

/** 业务角色对应的列；只用于拼接固定的条件，不接受外部字符串 */
const ROLE_COLUMN = {
  LEADER: 'is_leader',
  BIZ_ADMIN: 'is_biz_admin',
  EXPERT: 'is_expert',
} as const;

/** 人员、账号与专家池的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createUserRepositories(db: DbClient): { users: UserRepository } {
  const users: UserRepository = {
    async listUsers(filter) {
      const conditions: string[] = [];
      const args: any[] = [];
      if (filter.keyword) {
        conditions.push(`(username LIKE ? OR display_name LIKE ? OR emp_no LIKE ?)`);
        args.push(`%${filter.keyword}%`, `%${filter.keyword}%`, `%${filter.keyword}%`);
      }
      if (filter.deptCode) {
        conditions.push(`dept_code = ?`);
        args.push(filter.deptCode);
      }
      if (filter.industryCode) {
        conditions.push(`industry_code = ?`);
        args.push(filter.industryCode);
      }
      if (filter.accountKind) {
        conditions.push(`account_kind = ?`);
        args.push(filter.accountKind);
      }
      if (filter.role) {
        conditions.push(`account_kind = 'PERSON'`);
        conditions.push(ROLE_COLUMN[filter.role] + ' = 1');
      }
      if (typeof filter.isExpert === 'boolean') {
        conditions.push(`is_expert = ?`);
        args.push(filter.isExpert ? 1 : 0);
      }
      if (filter.status) {
        conditions.push(`status = ?`);
        args.push(filter.status);
      }

      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const total = (
        db.prepare(`SELECT COUNT(*) AS c FROM sys_user ${whereSql}`).get(...args) as { c: number }
      ).c;
      const rows = db
        .prepare(`SELECT * FROM sys_user ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
        .all(...args, filter.pageSize, (filter.page - 1) * filter.pageSize) as Array<
        Record<string, any>
      >;

      return { items: rows.map(mapUserRow), total };
    },

    async countUsersByRole() {
      const r = db
        .prepare(
          `SELECT
             SUM(CASE WHEN account_kind = 'ADMIN' THEN 1 ELSE 0 END) AS sys_admin,
             SUM(CASE WHEN account_kind = 'PERSON' AND is_leader = 1 THEN 1 ELSE 0 END) AS leader,
             SUM(CASE WHEN account_kind = 'PERSON' AND is_biz_admin = 1 THEN 1 ELSE 0 END) AS biz_admin,
             SUM(CASE WHEN account_kind = 'PERSON' AND is_expert = 1 THEN 1 ELSE 0 END) AS expert,
             SUM(CASE WHEN account_kind = 'PERSON' THEN 1 ELSE 0 END) AS member
           FROM sys_user`,
        )
        .get() as Record<string, number | null>;
      const counts: Record<RoleId, number> = {
        SYS_ADMIN: Number(r.sys_admin ?? 0),
        LEADER: Number(r.leader ?? 0),
        BIZ_ADMIN: Number(r.biz_admin ?? 0),
        EXPERT: Number(r.expert ?? 0),
        MEMBER: Number(r.member ?? 0),
      };
      return counts;
    },

    async listExperts(filter) {
      const conditions: string[] = [];
      const args: any[] = [];
      conditions.push(`u.account_kind = 'PERSON'`);
      if (!filter.includeNonExperts) {
        conditions.push(`u.is_expert = 1`);
      }
      if (filter.industryCode) {
        conditions.push(`u.industry_code = ?`);
        args.push(filter.industryCode);
      }
      if (filter.keyword) {
        conditions.push(`(u.username LIKE ? OR u.display_name LIKE ?)`);
        args.push(`%${filter.keyword}%`, `%${filter.keyword}%`);
      }
      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db
        .prepare(
          `SELECT u.id, u.username, u.display_name, u.dept_code, u.industry_code, u.is_expert,
             (
               SELECT COUNT(*)
               FROM review_execution_expert ee
               JOIN review_execution e ON e.id = ee.execution_id
               WHERE ee.user_id = u.id AND ee.status = 'ASSIGNED' AND e.lifecycle_status = 'SCORING' AND e.is_revoked = 0
             ) AS pending_count
           FROM sys_user u
           ${whereSql}
           ORDER BY u.is_expert DESC, u.display_name ASC`,
        )
        .all(...args) as Array<Record<string, any>>;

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
      db.prepare(
        `UPDATE sys_user SET is_expert = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(isExpert ? 1 : 0, userId);
    },

    async findUserById(userId) {
      const row = db.prepare(`SELECT * FROM sys_user WHERE id = ?`).get(userId) as
        | Record<string, any>
        | undefined;
      return row ? mapUserRow(row) : undefined;
    },

    async findUsersByIds(userIds) {
      return selectByIds(db, userIds, (ph) => `SELECT * FROM sys_user WHERE id IN (${ph})`).map(
        mapUserRow,
      );
    },

    async findUserIdByUsername(username) {
      const row = db.prepare(`SELECT id FROM sys_user WHERE username = ?`).get(username) as
        | { id: string }
        | undefined;
      return row?.id;
    },

    async createUser(input) {
      db.prepare(
        `INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, job_grade, account_kind, is_leader, is_biz_admin, is_expert, status, must_change_pwd)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 1)`,
      ).run(
        input.id,
        input.username,
        input.passwordHash,
        input.displayName,
        input.empNo ?? null,
        input.deptCode,
        input.industryCode,
        input.jobGrade ?? null,
        input.accountKind,
        input.isLeader ? 1 : 0,
        input.isBizAdmin ? 1 : 0,
        input.isExpert ? 1 : 0,
      );
    },

    async updateUser(userId, patch) {
      db.prepare(
        `UPDATE sys_user
         SET display_name = ?, dept_code = ?, industry_code = ?, job_grade = ?, status = ?, is_leader = ?, is_biz_admin = ?, is_expert = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(
        patch.displayName,
        patch.deptCode,
        patch.industryCode,
        patch.jobGrade,
        patch.status,
        patch.isLeader ? 1 : 0,
        patch.isBizAdmin ? 1 : 0,
        patch.isExpert ? 1 : 0,
        userId,
      );
    },

    async resetUserPassword(userId, passwordHash) {
      db.prepare(
        `UPDATE sys_user
         SET password_hash = ?, must_change_pwd = 1, failed_login_attempts = 0, locked_until = NULL, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(passwordHash, userId);
    },
  };

  return { users };
}
