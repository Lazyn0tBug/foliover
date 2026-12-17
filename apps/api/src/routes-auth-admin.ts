import crypto from 'node:crypto';
import type { Hono } from 'hono';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { parseUserImportFile } from '../../../packages/infrastructure/src/doc-extract.ts';
import {
  generateSessionToken,
  hashPassword,
  verifyPassword,
} from '../../../packages/infrastructure/src/security.ts';
import {
  type AppEnv,
  authSessionMiddleware,
  clearSessionCookie,
  getSysConfigValue,
  parseJsonBody,
  parseQuery,
  pathId,
  pathText,
  readUploadedFile,
  requirePlatformRole,
  sendError,
  sendOk,
  setSessionCookie,
  useCaseContext,
  requestLog,
} from './middleware.ts';
import { uploadFileMaxBytes } from './body-limits.ts';
import {
  changePassword,
  getCurrentUser,
  listDictItems,
} from '../../../packages/application/src/account.ts';
import { listExperts, setExpertProfile } from '../../../packages/application/src/expert-pool.ts';
import {
  createModel,
  deleteModel,
  listModels,
  reorderModels,
  testModel,
  updateModel,
} from '../../../packages/application/src/models.ts';
import {
  getSystemHealth,
  listAuditLogs,
  listConfigs,
  setConfig,
  triggerBackup,
  upsertDictItem,
} from '../../../packages/application/src/system.ts';
import {
  createUser,
  importUsers,
  listRoles,
  listUsers,
  resetUserPassword,
  updateUser,
} from '../../../packages/application/src/users.ts';

let dummyHashPromise: Promise<string> | null = null;

/** 账号不存在时用来做一次“陪跑”校验的哈希（进程内只算一次）。 */
function dummyPasswordHash(): Promise<string> {
  dummyHashPromise ??= hashPassword(crypto.randomUUID());
  return dummyHashPromise;
}

export function registerAuthAndAdminRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);
  const requireAuthAllowPwdChange = authSessionMiddleware(repos, { allowMustChangePwd: true });

  // ==================== 3.1 Auth ====================
  app.post('/auth/login', async (c) => {
    try {
      const { username, password } = await parseJsonBody(c, Req.login);
      if (
        typeof username !== 'string' ||
        typeof password !== 'string' ||
        !username.trim() ||
        !password
      ) {
        throw new DomainError('VALIDATION_ERROR', '请输入账号和密码');
      }

      // 登录相关的安全事件都记 warn（不记录输入的账号文本，避免把误输入的密码写进日志）
      const authLog = requestLog(c);
      const ip = c.get('clientIp');
      const authRecord = await repos.auth.findUserAuthByUsername(username.trim());
      if (!authRecord) {
        // 账号不存在时也做一次同等耗时的密码校验，避免按响应快慢判断账号是否存在。
        await verifyPassword(password, await dummyPasswordHash());
        authLog.warn('auth.login_failed', { reason: 'unknown_account', ip });
        throw new DomainError('UNAUTHORIZED', '账号或密码错误');
      }
      const { user, passwordHash } = authRecord;

      if (user.status !== 'ACTIVE') {
        authLog.warn('auth.login_failed', { reason: 'account_disabled', userId: user.id, ip });
        throw new DomainError('UNAUTHORIZED', '该账号已被禁用，请联系系统管理员');
      }
      const lockedRemainingMs = user.lockedUntil
        ? new Date(user.lockedUntil).getTime() - Date.now()
        : 0;
      if (lockedRemainingMs > 0) {
        authLog.warn('auth.login_failed', {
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

      const maxAttempts = await getSysConfigValue<number>(repos, 'auth.maxFailedAttempts', 5);
      const lockMinutes = await getSysConfigValue<number>(repos, 'auth.lockMinutes', 15);

      if (!(await verifyPassword(password, passwordHash))) {
        const lockedUntil = new Date(Date.now() + lockMinutes * 60 * 1000).toISOString();
        const { attempts, locked } = await repos.auth.recordFailedLogin(
          user.id,
          maxAttempts,
          lockedUntil,
        );
        if (locked) {
          authLog.warn('auth.account_locked', {
            userId: user.id,
            ip,
            attempts,
            maxAttempts,
            lockMinutes,
          });
          throw new DomainError(
            'ACCOUNT_LOCKED',
            `连续登录失败 ${maxAttempts} 次，账号已锁定 ${lockMinutes} 分钟`,
          );
        }
        authLog.warn('auth.login_failed', {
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

      const upgradedHash = !String(passwordHash).startsWith('$argon2id$')
        ? await hashPassword(password)
        : null;
      const { rawToken, tokenHash } = generateSessionToken();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const sessionId = crypto.randomUUID();

      await repos.runInTx(async (tx) => {
        if (upgradedHash) {
          await tx.auth.upgradePasswordHash(user.id, upgradedHash);
        }
        await tx.auth.recordLoginSuccessAndCreateSession(user.id, {
          id: sessionId,
          tokenHash,
          ipAddress: c.get('clientIp'),
          userAgent: (c.req.header('user-agent') ?? '').slice(0, 250),
          expiresAt,
        });
      });

      authLog.info('auth.login_succeeded', {
        userId: user.id,
        ip,
        sessionId,
        passwordHashUpgraded: Boolean(upgradedHash),
      });
      setSessionCookie(c, rawToken);
      return sendOk(c, {
        sessionToken: rawToken,
        user,
        mustChangePwd: user.mustChangePwd,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/auth/logout', requireAuthAllowPwdChange, async (c) => {
    try {
      const sessionId = c.get('sessionId');
      if (sessionId) {
        await repos.auth.revokeSessionById(sessionId);
      }
      requestLog(c).info('auth.logout', { userId: c.get('currentUser')?.id ?? null, sessionId });
      clearSessionCookie(c);
      return sendOk(c, { loggedOut: true });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/auth/me', requireAuthAllowPwdChange, async (c) => {
    try {
      return sendOk(c, await getCurrentUser(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/auth/change-password', requireAuthAllowPwdChange, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.changePassword);
      return sendOk(c, await changePassword(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.2 Dicts, Roles, Users, Experts & Audit ====================
  app.get('/dicts/:dictType', requireAuth, async (c) => {
    try {
      const query = parseQuery(c, Query.includeInactive);
      return sendOk(
        c,
        await listDictItems(useCaseContext(c, repos), { dictType: pathText(c, 'dictType'), query }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/admin/dicts', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.upsertDict);
      return sendOk(c, await upsertDictItem(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/admin/roles', requireAuth, requirePlatformRole('SYS_ADMIN', 'BIZ_ADMIN'), async (c) => {
    try {
      return sendOk(c, await listRoles(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/admin/users', requireAuth, requirePlatformRole('SYS_ADMIN', 'BIZ_ADMIN'), async (c) => {
    try {
      const query = parseQuery(c, Query.listUsers);
      return sendOk(c, await listUsers(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/admin/users', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createUser);
      return sendOk(c, await createUser(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/admin/users/import', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const { file, buffer } = await readUploadedFile(c, await uploadFileMaxBytes(repos));
      if (!file || !buffer) {
        throw new DomainError('VALIDATION_ERROR', '请上传 .xlsx 文件');
      }
      if (!file.name.toLowerCase().endsWith('.xlsx')) {
        throw new DomainError('VALIDATION_ERROR', '仅支持 .xlsx 格式的人员导入表');
      }
      const rows = await parseUserImportFile(buffer);
      return sendOk(c, await importUsers(useCaseContext(c, repos), { rows }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/admin/users/:userId', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateUser);
      return sendOk(
        c,
        await updateUser(useCaseContext(c, repos), { userId: pathId(c, 'userId'), body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(
    '/admin/users/:userId/reset-password',
    requireAuth,
    requirePlatformRole('SYS_ADMIN'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.resetPassword);
        return sendOk(
          c,
          await resetUserPassword(useCaseContext(c, repos), {
            userId: pathId(c, 'userId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  // Expert Pool Management
  app.get('/experts', requireAuth, requirePlatformRole('SYS_ADMIN', 'BIZ_ADMIN'), async (c) => {
    try {
      const query = parseQuery(c, Query.listExperts);
      return sendOk(c, await listExperts(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put(
    '/experts/:userId',
    requireAuth,
    requirePlatformRole('SYS_ADMIN', 'BIZ_ADMIN'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.setExpert);
        return sendOk(
          c,
          await setExpertProfile(useCaseContext(c, repos), { userId: pathId(c, 'userId'), body }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/admin/configs', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      return sendOk(c, await listConfigs(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/admin/configs/:configKey', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.setConfig);
      return sendOk(
        c,
        await setConfig(useCaseContext(c, repos), { configKey: pathText(c, 'configKey'), body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get(
    '/admin/audit-logs',
    requireAuth,
    requirePlatformRole('SYS_ADMIN', 'BIZ_ADMIN'),
    async (c) => {
      try {
        const query = parseQuery(c, Query.auditLogs);
        return sendOk(c, await listAuditLogs(useCaseContext(c, repos), { query }));
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/admin/health', requireAuth, async (c) => {
    try {
      return sendOk(c, await getSystemHealth(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/admin/backups/trigger', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      return sendOk(c, await triggerBackup(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.3 Models & Agent Routes ====================
  app.get('/admin/models', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      return sendOk(c, await listModels(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/admin/models', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createModel);
      return sendOk(c, await createModel(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/admin/models/:modelId', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateModel);
      return sendOk(
        c,
        await updateModel(useCaseContext(c, repos), { modelId: pathId(c, 'modelId'), body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(
    '/admin/models/:modelId/test',
    requireAuth,
    requirePlatformRole('SYS_ADMIN'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.testModel);
        return sendOk(
          c,
          await testModel(useCaseContext(c, repos), { modelId: pathId(c, 'modelId'), body }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.delete('/admin/models/:modelId', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      return sendOk(
        c,
        await deleteModel(useCaseContext(c, repos), { modelId: pathId(c, 'modelId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/admin/models/order', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.reorderModels);
      return sendOk(c, await reorderModels(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });
}
