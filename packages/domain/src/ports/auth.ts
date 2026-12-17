import type { UserRecord } from '../common/types.ts';

// 登录、会话与密码的仓储接口。

export interface SessionWithUserRecord {
  sessionId: string;
  expiresAt: string;
  revokedAt?: string | null;
  user: UserRecord;
}

export interface UserAuthRecord {
  user: UserRecord;
  passwordHash: string;
}

export interface AuthRepository {
  findSessionWithUserByTokenHash(tokenHash: string): Promise<SessionWithUserRecord | undefined>;
  findUserAuthByUsername(username: string): Promise<UserAuthRecord | undefined>;
  findUserPasswordHash(userId: string): Promise<string | undefined>;
  /**
   * 登录失败计数加 1（原子操作，并发失败不会漏算）；累计达到 maxAttempts 时同时写入锁定截止时间。
   * 返回累计次数与是否已锁定。
   */
  recordFailedLogin(
    userId: string,
    maxAttempts: number,
    lockedUntilIfReached: string,
  ): Promise<{ attempts: number; locked: boolean }>;
  upgradePasswordHash(userId: string, passwordHash: string): Promise<void>;
  recordLoginSuccessAndCreateSession(
    userId: string,
    session: {
      id: string;
      tokenHash: string;
      ipAddress?: string | null;
      userAgent?: string | null;
      expiresAt: string;
    },
  ): Promise<void>;
  revokeSessionById(sessionId: string): Promise<void>;
  /** 吊销用户的全部有效会话；传 exceptSessionId 时保留该会话（改密码时保留当前登录）。 */
  revokeActiveSessionsForUser(userId: string, exceptSessionId?: string): Promise<void>;
  updatePasswordAndClearMustChange(userId: string, passwordHash: string): Promise<void>;
}
