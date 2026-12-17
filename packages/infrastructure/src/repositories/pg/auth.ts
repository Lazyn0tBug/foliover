import type { Sql } from 'postgres';
import { toIsoString, toIsoStringRequired } from '../../../../db/src/pg/converters.ts';
import type {
  AuthRepository,
  SessionWithUserRecord,
  UserAuthRecord,
} from '../../../../domain/src/ports/repositories.ts';
import { mapUserRow } from './row-mappers.ts';

/** 登录会话与账号认证的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createAuthRepositories(q: Sql): { auth: AuthRepository } {
  const auth: AuthRepository = {
    async findSessionWithUserByTokenHash(tokenHash): Promise<SessionWithUserRecord | undefined> {
      const rows = await q<Record<string, any>[]>`
        SELECT s.id AS session_id, s.expires_at, s.revoked_at,
               u.id, u.username, u.display_name, u.emp_no, u.dept_code, u.industry_code, u.job_grade,
               u.is_expert, u.platform_role, u.status, u.failed_login_attempts, u.locked_until,
               u.must_change_pwd, u.last_login_at, u.created_at
        FROM sys_session s
        JOIN sys_user u ON u.id = s.user_id
        WHERE s.token_hash = ${tokenHash}
      `;
      const row = rows[0];
      if (!row) return undefined;
      return {
        sessionId: row.session_id,
        expiresAt: toIsoStringRequired(row.expires_at),
        revokedAt: toIsoString(row.revoked_at),
        user: mapUserRow(row),
      };
    },

    async findUserAuthByUsername(username): Promise<UserAuthRecord | undefined> {
      const rows = await q<
        Record<string, any>[]
      >`SELECT * FROM sys_user WHERE username = ${username}`;
      const row = rows[0];
      if (!row) return undefined;
      return { user: mapUserRow(row), passwordHash: row.password_hash };
    },

    async findUserPasswordHash(userId) {
      const rows = await q<
        { password_hash: string }[]
      >`SELECT password_hash FROM sys_user WHERE id = ${userId}`;
      return rows[0]?.password_hash;
    },

    async recordFailedLogin(userId, maxAttempts, lockedUntilIfReached) {
      // 在库内加 1，并发的失败登录各自累加，不会因为读到同一个旧值而漏算。
      const rows = await q<{ failed_login_attempts: number }[]>`
        UPDATE sys_user
        SET failed_login_attempts = failed_login_attempts + 1,
            locked_until = CASE
              WHEN failed_login_attempts + 1 >= ${maxAttempts}
                THEN ${lockedUntilIfReached}::timestamptz
              ELSE locked_until
            END,
            updated_at = NOW()
        WHERE id = ${userId}
        RETURNING failed_login_attempts
      `;
      const attempts = Number(rows[0]?.failed_login_attempts ?? 0);
      return { attempts, locked: attempts >= maxAttempts };
    },

    async upgradePasswordHash(userId, passwordHash) {
      await q`UPDATE sys_user SET password_hash = ${passwordHash}, updated_at = NOW() WHERE id = ${userId}`;
    },

    async recordLoginSuccessAndCreateSession(userId, session) {
      await q`
        UPDATE sys_user
        SET failed_login_attempts = 0, locked_until = NULL, last_login_at = NOW(), updated_at = NOW()
        WHERE id = ${userId}
      `;
      await q`
        INSERT INTO sys_session (id, user_id, token_hash, ip_address, user_agent, expires_at)
        VALUES (${session.id}, ${userId}, ${session.tokenHash}, ${session.ipAddress ?? null}, ${session.userAgent ?? null}, ${session.expiresAt}::timestamptz)
      `;
    },

    async revokeSessionById(sessionId) {
      await q`UPDATE sys_session SET revoked_at = NOW() WHERE id = ${sessionId}`;
    },

    async revokeActiveSessionsForUser(userId, exceptSessionId) {
      if (exceptSessionId) {
        await q`
          UPDATE sys_session SET revoked_at = NOW()
          WHERE user_id = ${userId} AND revoked_at IS NULL AND id <> ${exceptSessionId}
        `;
        return;
      }
      await q`UPDATE sys_session SET revoked_at = NOW() WHERE user_id = ${userId} AND revoked_at IS NULL`;
    },

    async updatePasswordAndClearMustChange(userId, passwordHash) {
      await q`
        UPDATE sys_user
        SET password_hash = ${passwordHash}, must_change_pwd = false, updated_at = NOW()
        WHERE id = ${userId}
      `;
    },
  };

  return { auth };
}
