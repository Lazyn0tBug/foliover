import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Hono } from 'hono';
import { testModelEndpointConnectivity } from '../../../packages/agent-harness/src/model-router.ts';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { PlatformRole } from '../../../packages/domain/src/common/types.ts';
import type { ModelConfigRecord } from '../../../packages/domain/src/ports/repositories.ts';
import type { V5RepositoryContext } from '../../../packages/domain/src/ports/v5-repositories.ts';
import { parseUserImportFile } from '../../../packages/infrastructure/src/doc-extract.ts';
import {
  decryptSecret,
  encryptSecret,
  generateSessionToken,
  hashPassword,
  maskApiKey,
  verifyPassword,
} from '../../../packages/infrastructure/src/security.ts';
import { getBackupRoot, getStorageRoot } from '../../../packages/infrastructure/src/storage.ts';
import { performBackup } from '../../worker/src/worker.ts';
import {
  type AppEnv,
  authSessionMiddleware,
  clearSessionCookie,
  getSysConfigValue,
  parseJsonBody,
  parseQuery,
  readUploadedFile,
  requirePlatformRole,
  sendError,
  sendOk,
  setSessionCookie,
} from './middleware.ts';

export function registerAuthAndAdminRoutes(app: Hono<AppEnv>, repos: V5RepositoryContext): void {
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

      const authRecord = await repos.auth.findUserAuthByUsername(username.trim());
      if (!authRecord) {
        throw new DomainError('UNAUTHORIZED', '账号或密码错误');
      }
      const { user, passwordHash } = authRecord;

      if (user.status !== 'ACTIVE') {
        throw new DomainError('UNAUTHORIZED', '该账号已被禁用，请联系系统管理员');
      }
      if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) {
        throw new DomainError(
          'ACCOUNT_LOCKED',
          '连续输错密码次数过多，账号已临时锁定，请 15 分钟后再试',
        );
      }

      const maxAttempts = await getSysConfigValue<number>(repos, 'auth.maxFailedAttempts', 5);
      const lockMinutes = await getSysConfigValue<number>(repos, 'auth.lockMinutes', 15);

      if (!(await verifyPassword(password, passwordHash))) {
        const nextFailed = (user.failedLoginAttempts ?? 0) + 1;
        if (nextFailed >= maxAttempts) {
          const lockedUntil = new Date(Date.now() + lockMinutes * 60 * 1000).toISOString();
          await repos.auth.recordFailedLogin(user.id, nextFailed, lockedUntil);
          throw new DomainError(
            'ACCOUNT_LOCKED',
            `连续登录失败 ${maxAttempts} 次，账号已锁定 ${lockMinutes} 分钟`,
          );
        }
        await repos.auth.recordFailedLogin(user.id, nextFailed, null);
        throw new DomainError(
          'UNAUTHORIZED',
          `账号或密码错误（连续失败 ${nextFailed}/${maxAttempts} 次将锁定）`,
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
      clearSessionCookie(c);
      return sendOk(c, { loggedOut: true });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/auth/me', requireAuthAllowPwdChange, async (c) => {
    try {
      const user = c.get('currentUser')!;
      const unreadCount = await repos.notifications.countUnreadNotifications(user.id);
      return sendOk(c, { user, unreadCount });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/auth/change-password', requireAuthAllowPwdChange, async (c) => {
    try {
      const user = c.get('currentUser')!;
      const { oldPassword, newPassword } = await parseJsonBody(c, Req.changePassword);
      if (
        typeof oldPassword !== 'string' ||
        typeof newPassword !== 'string' ||
        newPassword.length < 8
      ) {
        throw new DomainError('VALIDATION_ERROR', '新密码长度至少 8 位');
      }

      const currentHash = await repos.auth.findUserPasswordHash(user.id);
      if (!currentHash || !(await verifyPassword(oldPassword, currentHash))) {
        throw new DomainError('UNAUTHORIZED', '原密码校验失败');
      }

      const nextHash = await hashPassword(newPassword);
      await repos.auth.updatePasswordAndClearMustChange(user.id, nextHash);

      return sendOk(c, { changed: true });
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.2 Dicts, Roles, Users, Experts & Audit ====================
  app.get('/dicts/:dictType', requireAuth, async (c) => {
    try {
      const dictType = String(c.req.param('dictType')).toUpperCase();
      const q = parseQuery(c, Query.includeInactive);
      const includeInactive = q.includeInactive === true;
      const items = await repos.admin.listDicts(dictType, includeInactive);
      return sendOk(c, items);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/admin/dicts', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const { dictType, dictCode, dictLabel, sortOrder, extra, isActive } = await parseJsonBody(
        c,
        Req.upsertDict,
      );
      if (!dictType || !dictCode || !dictLabel) {
        throw new DomainError('VALIDATION_ERROR', '字典类型、编码与名称不能为空');
      }
      const id = crypto.randomUUID();
      await repos.runInTx(async (tx) => {
        await tx.admin.upsertDict({
          id,
          dictType: String(dictType).toUpperCase(),
          dictCode: String(dictCode).trim(),
          dictLabel: String(dictLabel).trim(),
          sortOrder: Number(sortOrder ?? 0),
          extra: (extra ?? {}) as Record<string, unknown>,
          isActive: isActive !== false,
        });
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'DICT_CHANGED',
          targetType: 'SYS_DICT',
          targetId: `${dictType}:${dictCode}`,
          diffSnapshot: { dictLabel, isActive: isActive !== false },
          clientIp: c.get('clientIp'),
        });
      });
      return sendOk(c, { saved: true });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/admin/roles', requireAuth, requirePlatformRole('SYS_ADMIN', 'BIZ_ADMIN'), async (c) => {
    try {
      const counts: Record<PlatformRole, number> = repos.admin.countUsersByRole
        ? await repos.admin.countUsersByRole()
        : { SYS_ADMIN: 0, BIZ_ADMIN: 0, USER: 0 };

      return sendOk(c, [
        {
          role: 'SYS_ADMIN',
          label: '系统管理员',
          description:
            '负责用户账号、角色与组织字典、AI 模型端点与路由、全局参数及安全审计（严格执行评审分数盲视隔离）。',
          scoreBlind: true,
          userCount: counts.SYS_ADMIN,
          capabilities: [
            'USER_MANAGE',
            'USER_IMPORT',
            'ROLE_VIEW',
            'DICT_MANAGE',
            'MODEL_MANAGE',
            'AGENT_ROUTE_MANAGE',
            'SYSTEM_CONFIG',
            'BACKUP_TRIGGER',
            'AUDIT_VIEW_MASKED',
          ],
        },
        {
          role: 'BIZ_ADMIN',
          label: '业务管理员（PMO）',
          description:
            '负责有序阶段维护、评分体系工坊与 Excel AI 编译、项目立项、专家库维护及分支链表评审统筹。',
          scoreBlind: false,
          userCount: counts.BIZ_ADMIN,
          capabilities: [
            'STAGE_MANAGE',
            'RUBRIC_MANAGE',
            'RUBRIC_COMPILE_EXCEL',
            'PROJECT_MANAGE',
            'ACTIVITY_MANAGE',
            'EXPERT_POOL_MANAGE',
            'EXECUTION_ORCHESTRATE',
            'AUDIT_VIEW',
          ],
        },
        {
          role: 'USER',
          label: '普通用户 / 评审专家',
          description:
            '项目团队成员按可见范围查看项目进展与已出分结果；具备专家资格时受邀对获派评审活动独立盲评打分。',
          scoreBlind: false,
          userCount: counts.USER,
          capabilities: [
            'PROJECT_VIEW_VISIBLE',
            'ACTIVITY_VIEW_VISIBLE',
            'EXPERT_SCORE_WHEN_ASSIGNED',
            'EXECUTION_RESULT_VIEW',
          ],
        },
      ]);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/admin/users', requireAuth, requirePlatformRole('SYS_ADMIN', 'BIZ_ADMIN'), async (c) => {
    try {
      const q = parseQuery(c, Query.listUsers);
      const keyword = q.keyword;
      const deptCode = q.deptCode;
      const industryCode = q.industryCode;
      const platformRole = q.platformRole;
      const isExpert = q.isExpert;
      const status = q.status;
      const page = q.page;
      const pageSize = q.pageSize;

      const result = await repos.admin.listUsers({
        keyword,
        deptCode,
        industryCode,
        platformRole: platformRole || undefined,
        isExpert,
        status,
        page,
        pageSize,
      });
      return sendOk(c, {
        items: result.items,
        total: result.total,
        page,
        pageSize,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/admin/users', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const {
        username,
        displayName,
        empNo,
        deptCode,
        industryCode,
        platformRole,
        isExpert,
        initPassword,
      } = await parseJsonBody(c, Req.createUser);
      if (!username || !displayName || !deptCode || !industryCode || !initPassword) {
        throw new DomainError('VALIDATION_ERROR', '账号、姓名、部门、行业与初始密码均为必填');
      }
      if (String(initPassword).length < 8) {
        throw new DomainError('VALIDATION_ERROR', '初始密码至少 8 位');
      }
      const existing = await repos.admin.findUserIdByUsername(String(username).trim());
      if (existing) {
        throw new DomainError('VALIDATION_ERROR', `账号「${username}」已存在`);
      }

      const userId = crypto.randomUUID();
      const role: PlatformRole =
        platformRole === 'SYS_ADMIN' || platformRole === 'BIZ_ADMIN' ? platformRole : 'USER';
      const pwdHash = await hashPassword(String(initPassword));

      await repos.runInTx(async (tx) => {
        await tx.admin.createUser({
          id: userId,
          username: String(username).trim(),
          passwordHash: pwdHash,
          displayName: String(displayName).trim(),
          empNo: empNo ? String(empNo).trim() : null,
          deptCode: String(deptCode).trim(),
          industryCode: String(industryCode).trim(),
          isExpert: Boolean(isExpert),
          platformRole: role,
        });
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'USER_CREATED',
          targetType: 'SYS_USER',
          targetId: userId,
          diffSnapshot: {
            username,
            displayName,
            deptCode,
            industryCode,
            platformRole: role,
            isExpert: Boolean(isExpert),
          },
          clientIp: c.get('clientIp'),
        });
      });

      const created = await repos.admin.findUserById(userId);
      return sendOk(c, created!);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/admin/users/import', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const { file, buffer } = await readUploadedFile(c, 20 * 1024 * 1024);
      if (!file || !buffer) {
        throw new DomainError('VALIDATION_ERROR', '请上传 .xlsx 或 .csv 文件');
      }
      const ext = file.name.toLowerCase().endsWith('.csv') ? '.csv' : '.xlsx';
      const parsedRows = await parseUserImportFile(ext, buffer);
      let imported = 0;
      const failedRows: Array<{ rowNo: number; username: string; reason: string }> = [];

      for (const r of parsedRows) {
        if (!r.username || !r.displayName || !r.deptCode || !r.industryCode) {
          failedRows.push({
            rowNo: r.rowNo,
            username: r.username,
            reason: '账号、姓名、部门或行业缺失',
          });
          continue;
        }
        const dup = await repos.admin.findUserIdByUsername(r.username);
        if (dup) {
          failedRows.push({ rowNo: r.rowNo, username: r.username, reason: '账号已存在' });
          continue;
        }
        const uid = crypto.randomUUID();
        const pwdHash = await hashPassword(r.initPassword);
        await repos.runInTx(async (tx) => {
          await tx.admin.createUser({
            id: uid,
            username: r.username,
            passwordHash: pwdHash,
            displayName: r.displayName,
            empNo: r.empNo ?? null,
            deptCode: r.deptCode,
            industryCode: r.industryCode,
            isExpert: Boolean(r.isExpert),
            platformRole: r.platformRole,
          });
          await tx.audit.recordAuditLog({
            traceId,
            actorId: actor.id,
            actorRole: actor.platformRole,
            action: 'USER_CREATED',
            targetType: 'SYS_USER',
            targetId: uid,
            diffSnapshot: {
              source: 'BULK_IMPORT',
              username: r.username,
              platformRole: r.platformRole,
            },
            clientIp: c.get('clientIp'),
          });
        });
        imported++;
      }

      return sendOk(c, { total: parsedRows.length, imported, failedRows });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/admin/users/:userId', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const targetId = String(c.req.param('userId'));
      const target = await repos.admin.findUserById(targetId);
      if (!target) {
        throw new DomainError('NOT_FOUND', '未找到指定用户');
      }

      const { displayName, deptCode, industryCode, platformRole, status, isExpert } =
        await parseJsonBody(c, Req.updateUser);
      if (targetId === actor.id && platformRole && platformRole !== actor.platformRole) {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员不能修改自己的平台角色');
      }
      if (targetId === actor.id && status === 'DISABLED') {
        throw new DomainError('FORBIDDEN_ROLE', '不能禁用当前登录的管理员账号');
      }

      if (platformRole && !['SYS_ADMIN', 'BIZ_ADMIN', 'USER'].includes(String(platformRole))) {
        throw new DomainError('VALIDATION_ERROR', '无效的平台角色');
      }

      const nextStatus =
        status === 'DISABLED' ? 'DISABLED' : status === 'ACTIVE' ? 'ACTIVE' : target.status;
      const nextRole = (platformRole ?? target.platformRole) as PlatformRole;

      await repos.runInTx(async (tx) => {
        await tx.admin.updateUser(targetId, {
          displayName: displayName ?? target.displayName,
          deptCode: deptCode ?? target.deptCode,
          industryCode: industryCode ?? target.industryCode,
          platformRole: nextRole,
          status: nextStatus,
          isExpert: typeof isExpert === 'boolean' ? isExpert : target.isExpert,
        });

        if (nextStatus === 'DISABLED') {
          await tx.auth.revokeActiveSessionsForUser(targetId);
        }

        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: nextStatus === 'DISABLED' ? 'USER_DISABLED' : 'USER_UPDATED',
          targetType: 'SYS_USER',
          targetId,
          diffSnapshot: {
            before: {
              deptCode: target.deptCode,
              industryCode: target.industryCode,
              platformRole: target.platformRole,
              status: target.status,
              isExpert: target.isExpert,
            },
            after: {
              deptCode: deptCode ?? target.deptCode,
              industryCode: industryCode ?? target.industryCode,
              platformRole: nextRole,
              status: nextStatus,
              isExpert: typeof isExpert === 'boolean' ? isExpert : target.isExpert,
            },
          },
          clientIp: c.get('clientIp'),
        });
      });

      const updated = await repos.admin.findUserById(targetId);
      return sendOk(c, updated!);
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
        const actor = c.get('currentUser')!;
        const traceId = c.get('traceId');
        const targetId = String(c.req.param('userId'));
        const { newPassword } = await parseJsonBody(c, Req.resetPassword);
        if (typeof newPassword !== 'string' || newPassword.length < 8) {
          throw new DomainError('VALIDATION_ERROR', '重置密码长度至少 8 位');
        }
        const target = await repos.admin.findUserById(targetId);
        if (!target) {
          throw new DomainError('NOT_FOUND', '未找到目标用户');
        }

        const pwdHash = await hashPassword(newPassword);
        await repos.runInTx(async (tx) => {
          await tx.admin.resetUserPassword(targetId, pwdHash);
          await tx.auth.revokeActiveSessionsForUser(targetId);
          await tx.audit.recordAuditLog({
            traceId,
            actorId: actor.id,
            actorRole: actor.platformRole,
            action: 'USER_PWD_RESET',
            targetType: 'SYS_USER',
            targetId,
            diffSnapshot: { username: target.username, sessionsRevoked: true },
            clientIp: c.get('clientIp'),
          });
        });

        return sendOk(c, { reset: true });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  // Expert Pool Management
  app.get('/experts', requireAuth, requirePlatformRole('SYS_ADMIN', 'BIZ_ADMIN'), async (c) => {
    try {
      const q = parseQuery(c, Query.listExperts);
      const includeNonExperts = q.includeNonExperts === true;
      const industryCode = q.industryCode;
      const keyword = q.keyword;
      const items = repos.admin.listExperts
        ? await repos.admin.listExperts({
            includeNonExperts,
            industryCode: industryCode || undefined,
            keyword: keyword || undefined,
          })
        : [];
      return sendOk(c, items);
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
        const actor = c.get('currentUser')!;
        const traceId = c.get('traceId');
        const userId = String(c.req.param('userId'));
        const { isExpert } = await parseJsonBody(c, Req.setExpert);
        if (typeof isExpert !== 'boolean') {
          throw new DomainError('VALIDATION_ERROR', '缺少布尔字段 isExpert');
        }
        const target = await repos.admin.findUserById(userId);
        if (!target) {
          throw new DomainError('NOT_FOUND', '未找到指定用户');
        }

        await repos.runInTx(async (tx) => {
          if (tx.admin.updateExpertStatus) {
            await tx.admin.updateExpertStatus(userId, isExpert);
          }
          await tx.audit.recordAuditLog({
            traceId,
            actorId: actor.id,
            actorRole: actor.platformRole,
            action: 'EXPERT_POOL_CHANGED',
            targetType: 'SYS_USER',
            targetId: userId,
            diffSnapshot: { before: target.isExpert, after: isExpert, username: target.username },
            clientIp: c.get('clientIp'),
          });
        });

        const updated = await repos.admin.findUserById(userId);
        return sendOk(c, updated!);
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/admin/configs', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const rows = await repos.admin.listConfigs();
      return sendOk(c, rows);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/admin/configs/:configKey', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const configKey = String(c.req.param('configKey'));
      const { value } = await parseJsonBody(c, Req.setConfig);
      if (value === undefined) {
        throw new DomainError('VALIDATION_ERROR', '缺少配置值 value');
      }
      const prev = await repos.admin.getConfigValue<unknown>(configKey, null);

      await repos.runInTx(async (tx) => {
        await tx.admin.upsertConfig(configKey, value, actor.id);
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'CONFIG_CHANGED',
          targetType: 'SYS_CONFIG',
          targetId: configKey,
          diffSnapshot: { before: prev, after: value },
          clientIp: c.get('clientIp'),
        });
      });

      return sendOk(c, { configKey, value });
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
        const actor = c.get('currentUser')!;
        const q = parseQuery(c, Query.auditLogs);
        const action = q.action;
        const targetType = q.targetType;
        const targetId = q.targetId;
        const page = q.page;
        const pageSize = q.pageSize;

        const result = await repos.admin.listAuditLogs({
          action,
          targetType,
          targetId,
          page,
          pageSize,
        });
        const items = result.items.map((item) => {
          // Strictly mask any review score/verdict/comment fields from SYS_ADMIN per DOC-03-API §3.1
          if (
            actor.platformRole === 'SYS_ADMIN' &&
            (item.targetType.startsWith('REVIEW_') ||
              item.action.startsWith('ROUND_') ||
              item.action.startsWith('EXECUTION_') ||
              item.action.startsWith('SUBMISSION_'))
          ) {
            return { ...item, diffSnapshot: maskScoresRecursively(item.diffSnapshot) };
          }
          return item;
        });

        return sendOk(c, { items, total: result.total, page, pageSize });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/admin/health', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const dbLatencyMs = await repos.admin.pingDbLatency();
      const modelEndpoints = await repos.admin.listModels();

      if (actor.platformRole !== 'SYS_ADMIN') {
        return sendOk(c, {
          dbStatus: 'OK',
          dbLatencyMs,
          activeModelsCount: modelEndpoints.filter((m) => m.isActive).length,
          modelEndpoints: modelEndpoints.map((m) => ({
            id: m.id,
            displayName: m.displayName,
            capabilityType: m.capabilityType,
            isActive: m.isActive,
            lastTestStatus: m.lastTestStatus ?? null,
          })),
        });
      }

      const backupDir = `${getBackupRoot()}/db`;
      const backupExt = repos.maintenance.backupFileExtension;
      let lastBackupAt: string | null = null;
      if (fs.existsSync(backupDir)) {
        const files = fs
          .readdirSync(backupDir)
          .filter((f) => f.endsWith(backupExt))
          .sort()
          .reverse();
        if (files.length > 0) {
          lastBackupAt = fs.statSync(`${backupDir}/${files[0]}`).mtime.toISOString();
        }
      }

      let diskFreePct = 85;
      try {
        const statFs = fs.statfsSync(getStorageRoot());
        diskFreePct = Math.round((statFs.bavail / Math.max(1, statFs.blocks)) * 100);
      } catch {
        diskFreePct = 85;
      }

      const backupClientAligned = await repos.maintenance.isBackupClientAligned();

      return sendOk(c, {
        dbStatus: 'OK',
        dbLatencyMs,
        backupClientAligned,
        storageEngine: repos.maintenance.storageEngineLabel,
        diskFreePct,
        pendingJobs: 0,
        failedJobs: 0,
        lastBackupAt,
        modelEndpoints: modelEndpoints.map((m) => ({
          id: m.id,
          displayName: m.displayName,
          capabilityType: m.capabilityType,
          isActive: m.isActive,
          lastTestedAt: m.lastTestedAt ?? null,
          lastTestStatus: m.lastTestStatus ?? null,
          lastTestLatencyMs: m.lastTestLatencyMs ?? null,
        })),
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/admin/backups/trigger', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const result = await performBackup(repos);
      const fileName = path.basename(result.backupFile);

      await repos.audit.recordAuditLog({
        traceId,
        actorId: actor.id,
        actorRole: actor.platformRole,
        action: 'BACKUP_RUN',
        targetType: 'SYS_BACKUP',
        targetId: fileName,
        diffSnapshot: { source: 'MANUAL_TRIGGER', createdAt: result.createdAt },
        clientIp: c.get('clientIp'),
      });

      return sendOk(c, { backupFile: fileName, createdAt: result.createdAt });
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.3 Models & Agent Routes ====================
  app.get('/admin/models', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const q = parseQuery(c, Query.listModels);
      const capabilityType = q.capabilityType;
      const rows = await repos.admin.listModels(capabilityType || undefined);
      return sendOk(c, rows.map(toPublicModelDto));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/admin/models', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const { displayName, capabilityType, baseUrl, apiKey, modelName, defaultParams, timeoutMs } =
        await parseJsonBody(c, Req.createModel);
      if (!displayName || !baseUrl || !apiKey || !modelName) {
        throw new DomainError(
          'VALIDATION_ERROR',
          '显示名称、接口地址、API Key 与模型标识均不能为空',
        );
      }
      const cap =
        capabilityType === 'VISION' || capabilityType === 'EMBEDDING' ? capabilityType : 'CHAT';
      const id = crypto.randomUUID();
      const enc = String(baseUrl).startsWith('mock://') ? 'mock' : encryptSecret(String(apiKey));
      const mask = maskApiKey(String(apiKey));

      await repos.runInTx(async (tx) => {
        await tx.admin.createModel({
          id,
          displayName: String(displayName).trim(),
          capabilityType: cap,
          baseUrl: String(baseUrl).trim(),
          apiKeyEncrypted: enc,
          apiKeyMask: mask,
          modelName: String(modelName).trim(),
          defaultParams: defaultParams ?? { temperature: 0.1, max_tokens: 8192 },
          timeoutMs: Number(timeoutMs ?? 60000),
          createdBy: actor.id,
        });
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'MODEL_CONFIG_CHANGED',
          targetType: 'AI_MODEL_CONFIG',
          targetId: id,
          diffSnapshot: { displayName, capabilityType: cap, baseUrl, modelName, apiKeyMask: mask },
          clientIp: c.get('clientIp'),
        });
      });

      const created = await repos.admin.findModelById(id);
      return sendOk(c, toPublicModelDto(created!));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/admin/models/:modelId', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const modelId = String(c.req.param('modelId'));
      const existing = await repos.admin.findModelById(modelId);
      if (!existing) {
        throw new DomainError('NOT_FOUND', '未找到模型端点配置');
      }

      const { displayName, baseUrl, apiKey, modelName, defaultParams, timeoutMs, isActive } =
        await parseJsonBody(c, Req.updateModel);
      const nextUrl = baseUrl ? String(baseUrl).trim() : existing.baseUrl;
      const nextEnc = apiKey
        ? nextUrl.startsWith('mock://')
          ? 'mock'
          : encryptSecret(String(apiKey))
        : existing.apiKeyEncrypted;
      const nextMask = apiKey ? maskApiKey(String(apiKey)) : existing.apiKeyMask;

      await repos.runInTx(async (tx) => {
        await tx.admin.updateModel(modelId, {
          displayName: displayName ?? existing.displayName,
          baseUrl: nextUrl,
          apiKeyEncrypted: nextEnc,
          apiKeyMask: nextMask,
          modelName: modelName ?? existing.modelName,
          defaultParams: defaultParams ?? existing.defaultParams,
          timeoutMs: timeoutMs ?? existing.timeoutMs,
          isActive: typeof isActive === 'boolean' ? isActive : existing.isActive,
          updatedBy: actor.id,
        });
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'MODEL_CONFIG_CHANGED',
          targetType: 'AI_MODEL_CONFIG',
          targetId: modelId,
          diffSnapshot: {
            displayName: displayName ?? existing.displayName,
            isActive: isActive ?? existing.isActive,
          },
          clientIp: c.get('clientIp'),
        });
      });

      const updated = await repos.admin.findModelById(modelId);
      return sendOk(c, toPublicModelDto(updated!));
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
        const modelId = String(c.req.param('modelId'));
        const existing = await repos.admin.findModelById(modelId);
        if (!existing) {
          throw new DomainError('NOT_FOUND', '未找到模型端点');
        }

        const body = await parseJsonBody(c, Req.testModel);
        const baseUrl = body.baseUrl ? String(body.baseUrl).trim() : existing.baseUrl;
        const apiKey = body.apiKey
          ? String(body.apiKey)
          : existing.baseUrl.startsWith('mock://')
            ? 'mock'
            : decryptSecret(existing.apiKeyEncrypted);
        const modelName = body.modelName ? String(body.modelName).trim() : existing.modelName;
        const capabilityType = body.capabilityType || existing.capabilityType;

        const probe = await testModelEndpointConnectivity({
          baseUrl,
          apiKey,
          modelName,
          capabilityType,
          timeoutMs: existing.timeoutMs,
        });

        await repos.admin.recordModelTestResult(modelId, probe.status, probe.latencyMs);

        return sendOk(c, probe);
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/admin/agent-routes', requireAuth, requirePlatformRole('SYS_ADMIN'), async (c) => {
    try {
      const rows = await repos.admin.listAgentRoutes();
      return sendOk(c, rows);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put(
    '/admin/agent-routes/:agentType',
    requireAuth,
    requirePlatformRole('SYS_ADMIN'),
    async (c) => {
      try {
        const actor = c.get('currentUser')!;
        const traceId = c.get('traceId');
        const agentType = String(c.req.param('agentType'));
        const existing = await repos.admin.findAgentRoute(agentType);
        if (!existing) {
          throw new DomainError('NOT_FOUND', `未找到智能体场景 ${agentType}`);
        }
        const { primaryModelId, fallbackModelId } = await parseJsonBody(c, Req.setAgentRoute);
        const expectedCap =
          agentType === 'VISION_PARSER'
            ? 'VISION'
            : agentType === 'CAP_EMBEDDING'
              ? 'EMBEDDING'
              : 'CHAT';

        const validateModel = async (id: string | null | undefined) => {
          if (!id) return;
          const m = await repos.admin.findModelById(id);
          if (!m) throw new DomainError('NOT_FOUND', `模型端点 ${id} 不存在`);
          if (m.capabilityType !== expectedCap) {
            throw new DomainError(
              'VALIDATION_ERROR',
              `场景 ${agentType} 需要 ${expectedCap} 模型，当前选定模型为 ${m.capabilityType}`,
            );
          }
        };

        await validateModel(primaryModelId);
        await validateModel(fallbackModelId);

        await repos.runInTx(async (tx) => {
          await tx.admin.updateAgentRoute(
            agentType,
            primaryModelId ?? null,
            fallbackModelId ?? null,
            actor.id,
          );
          await tx.audit.recordAuditLog({
            traceId,
            actorId: actor.id,
            actorRole: actor.platformRole,
            action: 'AGENT_ROUTE_CHANGED',
            targetType: 'AI_AGENT_ROUTE',
            targetId: agentType,
            diffSnapshot: {
              primaryModelId: primaryModelId ?? null,
              fallbackModelId: fallbackModelId ?? null,
            },
            clientIp: c.get('clientIp'),
          });
        });

        return sendOk(c, {
          agentType,
          primaryModelId: primaryModelId ?? null,
          fallbackModelId: fallbackModelId ?? null,
        });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );
}

function toPublicModelDto(m: ModelConfigRecord) {
  return {
    id: m.id,
    displayName: m.displayName,
    providerType: m.providerType,
    capabilityType: m.capabilityType,
    baseUrl: m.baseUrl,
    apiKeyMask: m.apiKeyMask,
    modelName: m.modelName,
    defaultParams: m.defaultParams,
    timeoutMs: m.timeoutMs,
    isActive: m.isActive,
    lastTestedAt: m.lastTestedAt ?? null,
    lastTestStatus: m.lastTestStatus ?? null,
    lastTestLatencyMs: m.lastTestLatencyMs ?? null,
    createdAt: m.createdAt,
  };
}

function maskScoresRecursively(obj: unknown): any {
  if (Array.isArray(obj)) return obj.map(maskScoresRecursively);
  if (!obj || typeof obj !== 'object') return obj;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (/score|avg|final|pass|comment|verdict|metric/i.test(k)) {
      out[k] = '[MASKED_FOR_SYS_ADMIN]';
    } else {
      out[k] = maskScoresRecursively(v);
    }
  }
  return out;
}
