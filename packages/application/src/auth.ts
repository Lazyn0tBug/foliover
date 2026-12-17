/**
 * 登录与登出用例（DOC-02 §3.1）。
 * 接口层只负责解析请求、设置/清除会话 Cookie；账号校验、失败计数与锁定、哈希升级、
 * 建立与吊销会话以及安全事件日志都在这里完成。
 */
import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { UserRecord } from '../../domain/src/common/types.ts';
import type { PlatformServices } from '../../domain/src/ports/services.ts';
import type { AnonymousUseCaseContext, ReqBody, UseCaseContext } from './context.ts';

/** 会话有效期：7 天。 */
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** 会话记录里保存的 User-Agent 最长字符数。 */
const USER_AGENT_MAX_LENGTH = 250;

const dummyHashByServices = new WeakMap<PlatformServices, Promise<string>>();

/** 账号不存在时用来做一次“陪跑”校验的哈希（每套平台服务只算一次）。 */
function dummyPasswordHash(services: PlatformServices): Promise<string> {
  let promise = dummyHashByServices.get(services);
  if (!promise) {
    promise = services.hashPassword(crypto.randomUUID());
    dummyHashByServices.set(services, promise);
  }
  return promise;
}

export interface LoginResult {
  /** 会话令牌原文：只交给客户端（Cookie 与响应体），库里只存哈希。 */
  rawToken: string;
  user: UserRecord;
  mustChangePwd: boolean;
}

/**
 * 账号密码登录。失败时抛出 DomainError（UNAUTHORIZED / ACCOUNT_LOCKED / VALIDATION_ERROR），
 * 提示文字与原路由一致；成功时建立会话并返回令牌原文。
 */
export async function login(
  ctx: AnonymousUseCaseContext,
  input: ReqBody<'login'> & { userAgent: string | null },
): Promise<LoginResult> {
  const { repos, services, log, clientIp: ip } = ctx;
  const { username, password } = input;
  if (
    typeof username !== 'string' ||
    typeof password !== 'string' ||
    !username.trim() ||
    !password
  ) {
    throw new DomainError('VALIDATION_ERROR', '请输入账号和密码');
  }

  // 登录相关的安全事件都记 warn（不记录输入的账号文本，避免把误输入的密码写进日志）
  const authRecord = await repos.auth.findUserAuthByUsername(username.trim());
  if (!authRecord) {
    // 账号不存在时也做一次同等耗时的密码校验，避免按响应快慢判断账号是否存在。
    await services.verifyPassword(password, await dummyPasswordHash(services));
    log.warn('auth.login_failed', { reason: 'unknown_account', ip });
    throw new DomainError('UNAUTHORIZED', '账号或密码错误');
  }
  const { user, passwordHash } = authRecord;

  if (user.status !== 'ACTIVE') {
    log.warn('auth.login_failed', { reason: 'account_disabled', userId: user.id, ip });
    throw new DomainError('UNAUTHORIZED', '该账号已被禁用，请联系系统管理员');
  }
  const lockedRemainingMs = user.lockedUntil
    ? new Date(user.lockedUntil).getTime() - Date.now()
    : 0;
  if (lockedRemainingMs > 0) {
    log.warn('auth.login_failed', {
      reason: 'account_locked',
      userId: user.id,
      ip,
      lockedRemainingMs,
    });
    throw new DomainError(
      'ACCOUNT_LOCKED',
      `连续输错密码次数过多，账号已临时锁定，请 ${Math.ceil(lockedRemainingMs / 60000)} 分钟后再试`,
    );
  }

  const maxAttempts = await repos.systemConfig.getConfigValue<number>('auth.maxFailedAttempts', 5);
  const lockMinutes = await repos.systemConfig.getConfigValue<number>('auth.lockMinutes', 15);

  if (!(await services.verifyPassword(password, passwordHash))) {
    const lockedUntil = new Date(Date.now() + lockMinutes * 60 * 1000).toISOString();
    const { attempts, locked } = await repos.auth.recordFailedLogin(
      user.id,
      maxAttempts,
      lockedUntil,
    );
    if (locked) {
      log.warn('auth.account_locked', { userId: user.id, ip, attempts, maxAttempts, lockMinutes });
      throw new DomainError(
        'ACCOUNT_LOCKED',
        `连续登录失败 ${maxAttempts} 次，账号已锁定 ${lockMinutes} 分钟`,
      );
    }
    log.warn('auth.login_failed', {
      reason: 'wrong_password',
      userId: user.id,
      ip,
      attempts,
      maxAttempts,
    });
    throw new DomainError(
      'UNAUTHORIZED',
      `账号或密码错误（连续失败 ${attempts}/${maxAttempts} 次将锁定）`,
    );
  }

  const upgradedHash = services.passwordNeedsRehash(passwordHash)
    ? await services.hashPassword(password)
    : null;
  const { rawToken, tokenHash } = services.generateSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  const sessionId = crypto.randomUUID();

  await repos.runInTx(async (tx) => {
    if (upgradedHash) {
      await tx.auth.upgradePasswordHash(user.id, upgradedHash);
    }
    await tx.auth.recordLoginSuccessAndCreateSession(user.id, {
      id: sessionId,
      tokenHash,
      ipAddress: ip,
      userAgent: (input.userAgent ?? '').slice(0, USER_AGENT_MAX_LENGTH),
      expiresAt,
    });
  });

  log.info('auth.login_succeeded', {
    userId: user.id,
    ip,
    sessionId,
    passwordHashUpgraded: Boolean(upgradedHash),
  });
  return { rawToken, user, mustChangePwd: user.mustChangePwd };
}

/** 登出：吊销当前会话（Cookie 由接口层清除）。 */
export async function logout(ctx: UseCaseContext): Promise<{ loggedOut: true }> {
  const { sessionId } = ctx;
  if (sessionId) {
    await ctx.repos.auth.revokeSessionById(sessionId);
  }
  ctx.log.info('auth.logout', { userId: ctx.actor.id, sessionId });
  return { loggedOut: true };
}
