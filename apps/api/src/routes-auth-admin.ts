import type { Hono } from 'hono';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createLogThrottle } from '../../../packages/infrastructure/src/logger.ts';
import type { AppEnv } from './http/context.ts';
import { requestLog, sendError, sendOk } from './http/responses.ts';
import { parseJsonBody, parseQuery, pathId, pathText, readUploadedFile } from './http/request.ts';
import {
  authSessionMiddleware,
  clearSessionCookie,
  requireCapability,
  setSessionCookie,
} from './http/session.ts';
import { getClientIp } from './http/trace.ts';
import { anonymousUseCaseContext, useCaseContext } from './http/use-case.ts';
import { uploadFileMaxBytes } from './body-limits.ts';
import { createRateLimiter } from './rate-limit.ts';
import { login, logout } from '../../../packages/application/src/auth.ts';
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
  startBackupJob,
  upsertDictItem,
} from '../../../packages/application/src/system.ts';
import {
  createAdminAccount,
  createUser,
  importUsersFromExcel,
  listRoles,
  listUsers,
  resetUserPassword,
  setBizAdmin,
  setUserStatus,
  updateAdminAccount,
  updateUser,
} from '../../../packages/application/src/users.ts';

/** 同一来源每分钟最多发起 30 次登录请求，防止无差别暴力试探与口令哈希资源耗尽。 */
export const LOGIN_RATE_LIMIT = { windowMs: 60_000, max: 30 } as const;

export function registerAuthAndAdminRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);
  const requireAuthAllowPwdChange = authSessionMiddleware(repos, { allowMustChangePwd: true });
  const loginLimiter = createRateLimiter(LOGIN_RATE_LIMIT);
  const loginLimitLogThrottle = createLogThrottle(LOGIN_RATE_LIMIT.windowMs);

  // ==================== 3.1 Auth ====================
  app.post('/auth/login', async (c) => {
    try {
      const ip = getClientIp(c);
      if (!loginLimiter.allow(ip ?? 'unknown')) {
        const gate = loginLimitLogThrottle(ip ?? 'unknown');
        if (gate.emit) {
          requestLog(c).warn('auth.login_rate_limited', {
            ip,
            suppressedSinceLast: gate.suppressed,
          });
        }
        return sendError(c, new DomainError('RATE_LIMITED', '登录请求过于频繁，请稍后再试'));
      }
      const body = await parseJsonBody(c, Req.login);
      const { rawToken, user, mustChangePwd } = await login(anonymousUseCaseContext(c, repos), {
        ...body,
        userAgent: c.req.header('user-agent') ?? null,
      });
      setSessionCookie(c, rawToken);
      return sendOk(c, { sessionToken: rawToken, user, mustChangePwd });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/auth/logout', requireAuthAllowPwdChange, async (c) => {
    try {
      const result = await logout(useCaseContext(c, repos));
      clearSessionCookie(c);
      return sendOk(c, result);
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

  app.post('/admin/dicts', requireAuth, requireCapability('DICT_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.upsertDict);
      return sendOk(c, await upsertDictItem(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/admin/roles', requireAuth, requireCapability('ROLE_VIEW'), async (c) => {
    try {
      return sendOk(c, await listRoles(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/admin/users', requireAuth, requireCapability('USER_VIEW'), async (c) => {
    try {
      const query = parseQuery(c, Query.listUsers);
      return sendOk(c, await listUsers(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/admin/users', requireAuth, requireCapability('PERSON_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createUser);
      return sendOk(c, await createUser(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/admin/users/import', requireAuth, requireCapability('PERSON_IMPORT'), async (c) => {
    try {
      const ctx = useCaseContext(c, repos);
      const { file, buffer } = await readUploadedFile(c, await uploadFileMaxBytes(repos));
      return sendOk(
        c,
        await importUsersFromExcel(ctx, {
          file: file && buffer ? { name: file.name, content: buffer } : null,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/admin/users/:userId', requireAuth, requireCapability('PERSON_MANAGE'), async (c) => {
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
    requireCapability('ACCOUNT_MANAGE'),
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

  // 账号的启用与停用、授权业务管理员（系统管理员）
  app.put(
    '/admin/users/:userId/status',
    requireAuth,
    requireCapability('ACCOUNT_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.setUserStatus);
        return sendOk(
          c,
          await setUserStatus(useCaseContext(c, repos), { userId: pathId(c, 'userId'), body }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.put(
    '/admin/users/:userId/biz-admin',
    requireAuth,
    requireCapability('BIZ_ADMIN_GRANT'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.setBizAdmin);
        return sendOk(
          c,
          await setBizAdmin(useCaseContext(c, repos), { userId: pathId(c, 'userId'), body }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  // 管理账号（系统管理员）：不在人员库中，没有业务角色
  app.get(
    '/admin/admin-accounts',
    requireAuth,
    requireCapability('ADMIN_ACCOUNT_MANAGE'),
    async (c) => {
      try {
        const query = parseQuery(c, Query.listUsers);
        return sendOk(
          c,
          await listUsers(useCaseContext(c, repos), { query: { ...query, accountKind: 'ADMIN' } }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/admin/admin-accounts',
    requireAuth,
    requireCapability('ADMIN_ACCOUNT_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.createAdminAccount);
        return sendOk(c, await createAdminAccount(useCaseContext(c, repos), { body }));
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.patch(
    '/admin/admin-accounts/:userId',
    requireAuth,
    requireCapability('ADMIN_ACCOUNT_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.updateAdminAccount);
        return sendOk(
          c,
          await updateAdminAccount(useCaseContext(c, repos), {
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
  app.get('/experts', requireAuth, requireCapability('EXPERT_POOL_MANAGE'), async (c) => {
    try {
      const query = parseQuery(c, Query.listExperts);
      return sendOk(c, await listExperts(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/experts/:userId', requireAuth, requireCapability('EXPERT_POOL_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.setExpert);
      return sendOk(
        c,
        await setExpertProfile(useCaseContext(c, repos), { userId: pathId(c, 'userId'), body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/admin/configs', requireAuth, requireCapability('SYSTEM_CONFIG'), async (c) => {
    try {
      return sendOk(c, await listConfigs(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put(
    '/admin/configs/:configKey',
    requireAuth,
    requireCapability('SYSTEM_CONFIG'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.setConfig);
        return sendOk(
          c,
          await setConfig(useCaseContext(c, repos), { configKey: pathText(c, 'configKey'), body }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/admin/audit-logs', requireAuth, requireCapability('AUDIT_VIEW'), async (c) => {
    try {
      const query = parseQuery(c, Query.auditLogs);
      return sendOk(c, await listAuditLogs(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/admin/health', requireAuth, async (c) => {
    try {
      return sendOk(c, await getSystemHealth(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(
    '/admin/backups/trigger',
    requireAuth,
    requireCapability('BACKUP_TRIGGER'),
    async (c) => {
      try {
        // 备份在后台执行，页面轮询任务取结果
        return sendOk(c, { job: await startBackupJob(useCaseContext(c, repos)) });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  // ==================== 3.3 Models & Agent Routes ====================
  app.get('/admin/models', requireAuth, requireCapability('MODEL_MANAGE'), async (c) => {
    try {
      return sendOk(c, await listModels(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/admin/models', requireAuth, requireCapability('MODEL_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createModel);
      return sendOk(c, await createModel(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/admin/models/:modelId', requireAuth, requireCapability('MODEL_MANAGE'), async (c) => {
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
    requireCapability('MODEL_MANAGE'),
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

  app.delete(
    '/admin/models/:modelId',
    requireAuth,
    requireCapability('MODEL_MANAGE'),
    async (c) => {
      try {
        return sendOk(
          c,
          await deleteModel(useCaseContext(c, repos), { modelId: pathId(c, 'modelId') }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.put('/admin/models/order', requireAuth, requireCapability('MODEL_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.reorderModels);
      return sendOk(c, await reorderModels(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });
}
