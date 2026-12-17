import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import { sqliteTimeToIso } from '../../../../db/src/pg/converters.ts';
import type { AuthRepository } from '../../../../domain/src/ports/auth.ts';
import { mapUserRow } from './row-mappers.ts';

/** 登录会话与账号认证的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createAuthRepositories(db: DbClient): { auth: AuthRepository } {
  const auth: AuthRepository = {
    async findSessionWithUserByTokenHash(tokenHash) {
      const row = db
        .prepare(
          `SELECT s.id AS session_id, s.expires_at, s.revoked_at, u.*
           FROM sys_session s
           JOIN sys_user u ON u.id = s.user_id
           WHERE s.token_hash = ?`,
        )
        .get(tokenHash) as Record<string, any> | undefined;
      if (!row) return undefined;
      return {
        sessionId: row.session_id,
        expiresAt: sqliteTimeToIso(row.expires_at),
        revokedAt: sqliteTimeToIso(row.revoked_at),
        user: mapUserRow(row),
      };
    },

    async findUserAuthByUsername(username) {
      const row = db.prepare(`SELECT * FROM sys_user WHERE username = ?`).get(username) as
        | Record<string, any>
        | undefined;
      if (!row) return undefined;
      return {
        user: mapUserRow(row),
        passwordHash: String(row.password_hash),
      };
    },

    async findUserPasswordHash(userId) {
      const row = db.prepare(`SELECT password_hash FROM sys_user WHERE id = ?`).get(userId) as
        | { password_hash: string }
        | undefined;
      return row?.password_hash;
    },

    async recordFailedLogin(userId, maxAttempts, lockedUntilIfReached) {
      // 在库内加 1，并发的失败登录各自累加，不会因为读到同一个旧值而漏算。
      const row = db
        .prepare(
          `UPDATE sys_user
           SET failed_login_attempts = failed_login_attempts + 1,
               locked_until = CASE WHEN failed_login_attempts + 1 >= ? THEN ? ELSE locked_until END,
               updated_at = datetime('now')
           WHERE id = ?
           RETURNING failed_login_attempts`,
        )
        .get(maxAttempts, lockedUntilIfReached, userId) as
        | { failed_login_attempts: number }
        | undefined;
      const attempts = Number(row?.failed_login_attempts ?? 0);
      return { attempts, locked: attempts >= maxAttempts };
    },

    async upgradePasswordHash(userId, passwordHash) {
      db.prepare(
        `UPDATE sys_user SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(passwordHash, userId);
    },

    async recordLoginSuccessAndCreateSession(userId, session) {
      db.prepare(
        `UPDATE sys_user SET failed_login_attempts = 0, locked_until = NULL, last_login_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
      ).run(userId);
      db.prepare(
        `INSERT INTO sys_session (id, user_id, token_hash, ip_address, user_agent, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        session.id,
        userId,
        session.tokenHash,
        session.ipAddress ?? null,
        session.userAgent ?? null,
        session.expiresAt,
      );
    },

    async revokeSessionById(sessionId) {
      db.prepare(`UPDATE sys_session SET revoked_at = datetime('now') WHERE id = ?`).run(sessionId);
    },

    async revokeActiveSessionsForUser(userId, exceptSessionId) {
      if (exceptSessionId) {
        db.prepare(
          `UPDATE sys_session SET revoked_at = datetime('now')
           WHERE user_id = ? AND revoked_at IS NULL AND id <> ?`,
        ).run(userId, exceptSessionId);
        return;
      }
      db.prepare(
        `UPDATE sys_session SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`,
      ).run(userId);
    },

    async updatePasswordAndClearMustChange(userId, passwordHash) {
      db.prepare(
        `UPDATE sys_user SET password_hash = ?, must_change_pwd = 0, updated_at = datetime('now') WHERE id = ?`,
      ).run(passwordHash, userId);
    },
  };

  return { auth };
}
