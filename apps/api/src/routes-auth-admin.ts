import type { Hono } from 'hono';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { parseUserImportFile } from '../../../packages/infrastructure/src/doc-extract.ts';
import {
  type AppEnv,
  anonymousUseCaseContext,
  authSessionMiddleware,
  clearSessionCookie,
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
} from './middleware.ts';
import { uploadFileMaxBytes } from './body-limits.ts';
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

export function registerAuthAndAdminRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);
  const requireAuthAllowPwdChange = authSessionMiddleware(repos, { allowMustChangePwd: true });

  // ==================== 3.1 Auth ====================
  app.post('/auth/login', async (c) => {
    try {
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
