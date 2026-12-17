import { describe, expect, test } from 'bun:test';
import { login, logout } from '../src/auth.ts';
import type { AnonymousUseCaseContext, UseCaseContext } from '../src/context.ts';
import { DomainError } from '../../domain/src/common/errors.ts';

// 登录用例不依赖 HTTP 与数据库：用假的仓储与平台服务，逐条验证失败分支、锁定、哈希升级与建会话。

type LogEntry = { level: 'info' | 'warn'; event: string; fields?: Record<string, unknown> };

interface FakeUser {
  id: string;
  status: string;
  lockedUntil: string | null;
  mustChangePwd: boolean;
}

function setup(opts: {
  user?: Partial<FakeUser> | null;
  passwordHash?: string;
  correctPassword?: string;
  failedAttemptsBefore?: number;
}) {
  const logs: LogEntry[] = [];
  const calls = {
    verify: [] as Array<[string, string]>,
    failed: [] as Array<[string, number, string]>,
    upgraded: [] as Array<[string, string]>,
    sessions: [] as Array<{ userId: string; session: Record<string, unknown> }>,
    revoked: [] as string[],
  };
  const user =
    opts.user === null
      ? null
      : {
          id: 'u1',
          status: 'ACTIVE',
          lockedUntil: null,
          mustChangePwd: false,
          ...opts.user,
        };
  let attempts = opts.failedAttemptsBefore ?? 0;
  const auth = {
    findUserAuthByUsername: async (username: string) =>
      user && username === 'alice'
        ? { user, passwordHash: opts.passwordHash ?? '$argon2id$stored' }
        : undefined,
    recordFailedLogin: async (userId: string, max: number, lockedUntil: string) => {
      calls.failed.push([userId, max, lockedUntil]);
      attempts += 1;
      return { attempts, locked: attempts >= max };
    },
    upgradePasswordHash: async (userId: string, hash: string) => {
      calls.upgraded.push([userId, hash]);
    },
    recordLoginSuccessAndCreateSession: async (
      userId: string,
      session: Record<string, unknown>,
    ) => {
      calls.sessions.push({ userId, session });
    },
    revokeSessionById: async (id: string) => {
      calls.revoked.push(id);
    },
  };
  const repos = {
    auth,
    systemConfig: { getConfigValue: async (_key: string, fallback: unknown) => fallback },
    runInTx: async (fn: (tx: unknown) => Promise<unknown>) => fn({ auth }),
  };
  const services = {
    hashPassword: async (plain: string) => `$argon2id$new:${plain}`,
    verifyPassword: async (plain: string, hash: string) => {
      calls.verify.push([plain, hash]);
      return plain === (opts.correctPassword ?? 'secret');
    },
    passwordNeedsRehash: (hash: string) => !hash.startsWith('$argon2id$'),
    generateSessionToken: () => ({ rawToken: 'raw-token', tokenHash: 'hashed-token' }),
  };
  const log = {
    info: (event: string, fields?: Record<string, unknown>) =>
      logs.push({ level: 'info', event, fields }),
    warn: (event: string, fields?: Record<string, unknown>) =>
      logs.push({ level: 'warn', event, fields }),
  };
  const ctx = {
    repos,
    services,
    traceId: 't-1',
    clientIp: '10.0.0.8',
    log,
  } as unknown as AnonymousUseCaseContext;
  return { ctx, logs, calls };
}

async function loginError(
  ctx: AnonymousUseCaseContext,
  username: string,
  password: string,
): Promise<DomainError> {
  const err = await login(ctx, { username, password, userAgent: null }).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(DomainError);
  return err as DomainError;
}

describe('login use case', () => {
  test('rejects blank username before touching the repository', async () => {
    const { ctx, calls } = setup({});
    const err = await loginError(ctx, '   ', 'secret');
    expect(err.code).toBe('VALIDATION_ERROR');
    expect(calls.verify).toEqual([]);
  });

  test('unknown account still runs a password check and gives the generic message', async () => {
    const { ctx, logs, calls } = setup({ user: null });
    const err = await loginError(ctx, 'nobody', 'secret');
    expect(err.code).toBe('UNAUTHORIZED');
    expect(err.message).toBe('账号或密码错误');
    expect(calls.verify).toHaveLength(1);
    expect(logs).toEqual([
      {
        level: 'warn',
        event: 'auth.login_failed',
        fields: { reason: 'unknown_account', ip: '10.0.0.8' },
      },
    ]);
  });

  test('disabled account is refused', async () => {
    const { ctx, logs } = setup({ user: { status: 'DISABLED' } });
    const err = await loginError(ctx, 'alice', 'secret');
    expect(err.code).toBe('UNAUTHORIZED');
    expect(err.message).toBe('该账号已被禁用，请联系系统管理员');
    expect(logs[0]?.fields?.reason).toBe('account_disabled');
  });

  test('locked account reports the remaining minutes without checking the password', async () => {
    const lockedUntil = new Date(Date.now() + 4.5 * 60 * 1000).toISOString();
    const { ctx, calls } = setup({ user: { lockedUntil } });
    const err = await loginError(ctx, 'alice', 'secret');
    expect(err.code).toBe('ACCOUNT_LOCKED');
    expect(err.message).toContain('请 5 分钟后再试');
    expect(calls.verify).toEqual([]);
  });

  test('wrong password counts the failure with the configured limit', async () => {
    const { ctx, logs, calls } = setup({});
    const err = await loginError(ctx, 'alice', 'wrong');
    expect(err.code).toBe('UNAUTHORIZED');
    expect(err.message).toBe('账号或密码错误（连续失败 1/5 次将锁定）');
    expect(calls.failed[0]?.[1]).toBe(5);
    expect(logs[0]).toMatchObject({
      event: 'auth.login_failed',
      fields: { reason: 'wrong_password' },
    });
  });

  test('reaching the limit locks the account', async () => {
    const { ctx, logs } = setup({ failedAttemptsBefore: 4 });
    const err = await loginError(ctx, 'alice', 'wrong');
    expect(err.code).toBe('ACCOUNT_LOCKED');
    expect(err.message).toBe('连续登录失败 5 次，账号已锁定 15 分钟');
    expect(logs[0]?.event).toBe('auth.account_locked');
  });

  test('success creates a session, trims the user agent and keeps a current hash', async () => {
    const { ctx, logs, calls } = setup({ user: { mustChangePwd: true } });
    const result = await login(ctx, {
      username: ' alice ',
      password: 'secret',
      userAgent: 'x'.repeat(300),
    });
    expect(result.rawToken).toBe('raw-token');
    expect(result.mustChangePwd).toBe(true);
    expect(calls.upgraded).toEqual([]);
    expect(calls.sessions).toHaveLength(1);
    const session = calls.sessions[0]!.session;
    expect(session.tokenHash).toBe('hashed-token');
    expect(session.ipAddress).toBe('10.0.0.8');
    expect(String(session.userAgent)).toHaveLength(250);
    const ttl = new Date(String(session.expiresAt)).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(7 * 24 * 60 * 60 * 1000 - 60_000);
    expect(logs).toMatchObject([
      { level: 'info', event: 'auth.login_succeeded', fields: { passwordHashUpgraded: false } },
    ]);
  });

  test('success with a legacy hash upgrades it in the same transaction', async () => {
    const { ctx, logs, calls } = setup({ passwordHash: '$2b$legacy' });
    await login(ctx, { username: 'alice', password: 'secret', userAgent: null });
    expect(calls.upgraded).toEqual([['u1', '$argon2id$new:secret']]);
    expect(logs[0]?.fields?.passwordHashUpgraded).toBe(true);
  });
});

describe('logout use case', () => {
  test('revokes the current session and logs it', async () => {
    const { ctx, logs, calls } = setup({});
    const authed = {
      ...ctx,
      actor: { id: 'u1' },
      sessionId: 's-9',
    } as unknown as UseCaseContext;
    expect(await logout(authed)).toEqual({ loggedOut: true });
    expect(calls.revoked).toEqual(['s-9']);
    expect(logs).toEqual([
      { level: 'info', event: 'auth.logout', fields: { userId: 'u1', sessionId: 's-9' } },
    ]);
  });
});
