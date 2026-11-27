import crypto from 'node:crypto';
import fs from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
import { testModelEndpointConnectivity } from '../../../packages/agent-harness/src/model-router.ts';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import type { ModelConfigRecord, RepositoryContext } from '../../../packages/domain/src/ports/repositories.ts';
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
import {
  type AuthedRequest,
  authSessionMiddleware,
  clearSessionCookie,
  getSysConfigValue,
  requirePlatformRole,
  sendError,
  sendOk,
  setSessionCookie,
} from './middleware.ts';

const uploadMem = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

export function createAuthAndAdminRouter(repos: RepositoryContext): Router {
  const router = Router();
  const requireAuth = authSessionMiddleware(repos);
  const requireAuthAllowPwdChange = authSessionMiddleware(repos, { allowMustChangePwd: true });

  // ==================== 3.1 Auth ====================
  router.post('/auth/login', async (req, res) => {
    try {
      const { username, password } = req.body ?? {};
      if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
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
        throw new DomainError('ACCOUNT_LOCKED', '连续输错密码次数过多，账号已临时锁定，请 15 分钟后再试');
      }

      const maxAttempts = await getSysConfigValue<number>(repos, 'auth.maxFailedAttempts', 5);
      const lockMinutes = await getSysConfigValue<number>(repos, 'auth.lockMinutes', 15);

      if (!(await verifyPassword(password, passwordHash))) {
        const nextFailed = (user.failedLoginAttempts ?? 0) + 1;
        if (nextFailed >= maxAttempts) {
          const lockedUntil = new Date(Date.now() + lockMinutes * 60 * 1000).toISOString();
          await repos.auth.recordFailedLogin(user.id, nextFailed, lockedUntil);
          throw new DomainError('ACCOUNT_LOCKED', `连续登录失败 ${maxAttempts} 次，账号已锁定 ${lockMinutes} 分钟`);
        }
        await repos.auth.recordFailedLogin(user.id, nextFailed, null);
        throw new DomainError('UNAUTHORIZED', `账号或密码错误（连续失败 ${nextFailed}/${maxAttempts} 次将锁定）`);
      }

      const upgradedHash = !String(passwordHash).startsWith('$argon2id$') ? await hashPassword(password) : null;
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
          ipAddress: req.ip ?? null,
          userAgent: (req.header('user-agent') ?? '').slice(0, 250),
          expiresAt,
        });
      });

      setSessionCookie(req, res, rawToken);
      sendOk(req, res, {
        sessionToken: rawToken,
        user,
        mustChangePwd: user.mustChangePwd,
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/auth/logout', requireAuthAllowPwdChange, async (req, res) => {
    try {
      const authReq = req as AuthedRequest;
      if (authReq.sessionId) {
        await repos.auth.revokeSessionById(authReq.sessionId);
      }
      clearSessionCookie(req, res);
      sendOk(req, res, { loggedOut: true });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/auth/me', requireAuthAllowPwdChange, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const unreadCount = await repos.jobs.countUnreadNotifications(user.id);
      sendOk(req, res, { user, unreadCount });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/auth/change-password', requireAuthAllowPwdChange, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const { oldPassword, newPassword } = req.body ?? {};
      if (typeof oldPassword !== 'string' || typeof newPassword !== 'string' || newPassword.length < 8) {
        throw new DomainError('VALIDATION_ERROR', '新密码长度至少 8 位');
      }

      const currentHash = await repos.auth.findUserPasswordHash(user.id);
      if (!currentHash || !(await verifyPassword(oldPassword, currentHash))) {
        throw new DomainError('UNAUTHORIZED', '原密码校验失败');
      }

      const nextHash = await hashPassword(newPassword);
      await repos.auth.updatePasswordAndClearMustChange(user.id, nextHash);

      sendOk(req, res, { changed: true });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  // ==================== 3.2 Dicts & Admin ====================
  router.get('/dicts/:dictType', requireAuth, async (req, res) => {
    try {
      const dictType = String(req.params.dictType).toUpperCase();
      const includeInactive = req.query.includeInactive === 'true';
      const items = await repos.admin.listDicts(dictType, includeInactive);
      sendOk(req, res, items);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/admin/dicts', requireAuth, requirePlatformRole('SYS_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const { dictType, dictCode, dictLabel, sortOrder, extra, isActive } = req.body ?? {};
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
          clientIp: req.ip,
        });
      });
      sendOk(req, res, { saved: true });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/admin/users', requireAuth, requirePlatformRole('SYS_ADMIN', 'BIZ_ADMIN'), async (req, res) => {
    try {
      const keyword = String(req.query.keyword ?? '').trim();
      const deptCode = String(req.query.deptCode ?? '').trim();
      const status = String(req.query.status ?? '').trim();
      const page = Math.max(1, Number(req.query.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 20)));

      const result = await repos.admin.listUsers({ keyword, deptCode, status, page, pageSize });
      sendOk(req, res, {
        items: result.items,
        total: result.total,
        page,
        pageSize,
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/admin/users', requireAuth, requirePlatformRole('SYS_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const { username, displayName, empNo, deptCode, industryCode, platformRole, isExpert, initPassword } = req.body ?? {};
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
      const role = platformRole === 'SYS_ADMIN' || platformRole === 'BIZ_ADMIN' ? platformRole : 'USER';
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
          diffSnapshot: { username, displayName, deptCode, industryCode, platformRole: role },
          clientIp: req.ip,
        });
      });

      const created = await repos.admin.findUserById(userId);
      sendOk(req, res, created!);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/admin/users/import', requireAuth, requirePlatformRole('SYS_ADMIN'), uploadMem.single('file'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      if (!req.file) {
        throw new DomainError('VALIDATION_ERROR', '请上传 .xlsx 或 .csv 文件');
      }
      const ext = req.file.originalname.toLowerCase().endsWith('.csv') ? '.csv' : '.xlsx';
      const parsedRows = await parseUserImportFile(ext, req.file.buffer);
      let imported = 0;
      const failedRows: Array<{ rowNo: number; username: string; reason: string }> = [];

      for (const r of parsedRows) {
        if (!r.username || !r.displayName || !r.deptCode || !r.industryCode) {
          failedRows.push({ rowNo: r.rowNo, username: r.username, reason: '账号、姓名、部门或行业缺失' });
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
            diffSnapshot: { source: 'BULK_IMPORT', username: r.username },
            clientIp: req.ip,
          });
        });
        imported++;
      }

      sendOk(req, res, { total: parsedRows.length, imported, failedRows });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.patch('/admin/users/:userId', requireAuth, requirePlatformRole('SYS_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const targetId = String(req.params.userId);
      const target = await repos.admin.findUserById(targetId);
      if (!target) {
        throw new DomainError('NOT_FOUND', '未找到指定用户');
      }

      const { displayName, deptCode, industryCode, platformRole, status, isExpert } = req.body ?? {};
      if (targetId === actor.id && platformRole && platformRole !== actor.platformRole) {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员不能修改自己的平台角色');
      }
      if (targetId === actor.id && status === 'DISABLED') {
        throw new DomainError('FORBIDDEN_ROLE', '不能禁用当前登录的管理员账号');
      }

      const nextStatus = status === 'DISABLED' ? 'DISABLED' : status === 'ACTIVE' ? 'ACTIVE' : target.status;
      const nextRole = platformRole ?? target.platformRole;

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
            before: { deptCode: target.deptCode, industryCode: target.industryCode, platformRole: target.platformRole, status: target.status },
            after: { deptCode: deptCode ?? target.deptCode, industryCode: industryCode ?? target.industryCode, platformRole: nextRole, status: nextStatus },
          },
          clientIp: req.ip,
        });
      });

      const updated = await repos.admin.findUserById(targetId);
      sendOk(req, res, updated!);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/admin/users/:userId/reset-password', requireAuth, requirePlatformRole('SYS_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const targetId = String(req.params.userId);
      const { newPassword } = req.body ?? {};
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
          clientIp: req.ip,
        });
      });

      sendOk(req, res, { reset: true });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/admin/configs', requireAuth, requirePlatformRole('SYS_ADMIN'), async (req, res) => {
    try {
      const rows = await repos.admin.listConfigs();
      sendOk(req, res, rows);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.put('/admin/configs/:configKey', requireAuth, requirePlatformRole('SYS_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const configKey = String(req.params.configKey);
      const { value } = req.body ?? {};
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
          clientIp: req.ip,
        });
      });

      sendOk(req, res, { configKey, value });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/admin/audit-logs', requireAuth, requirePlatformRole('SYS_ADMIN', 'BIZ_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const action = String(req.query.action ?? '').trim();
      const targetType = String(req.query.targetType ?? '').trim();
      const targetId = String(req.query.targetId ?? '').trim();
      const page = Math.max(1, Number(req.query.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 20)));

      const result = await repos.admin.listAuditLogs({ action, targetType, targetId, page, pageSize });
      const items = result.items.map((item) => {
        // Strictly mask any review score fields from SYS_ADMIN per DOC-03-API §3.2
        if (actor.platformRole === 'SYS_ADMIN' && (item.targetType.startsWith('REVIEW_') || item.action.startsWith('ROUND_'))) {
          return { ...item, diffSnapshot: maskScoresRecursively(item.diffSnapshot) };
        }
        return item;
      });

      sendOk(req, res, { items, total: result.total, page, pageSize });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/admin/health', requireAuth, requirePlatformRole('SYS_ADMIN'), async (req, res) => {
    try {
      const dbLatencyMs = await repos.admin.pingDbLatency();
      const pendingJobs = await repos.admin.countJobsByStatus(['PENDING', 'RUNNING']);
      const failedJobs = await repos.admin.countJobsByStatus(['FAILED']);

      const backupDir = `${getBackupRoot()}/db`;
      const backupExt = repos.maintenance.backupFileExtension;
      let lastBackupAt: string | null = null;
      if (fs.existsSync(backupDir)) {
        const files = fs.readdirSync(backupDir).filter((f) => f.endsWith(backupExt)).sort().reverse();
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

      const [modelEndpoints, backupClientAligned] = await Promise.all([
        repos.admin.listModels(),
        repos.maintenance.isBackupClientAligned(),
      ]);

      sendOk(req, res, {
        dbStatus: 'OK',
        dbLatencyMs,
        backupClientAligned,
        storageEngine: repos.maintenance.storageEngineLabel,
        diskFreePct,
        pendingJobs,
        failedJobs,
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
      sendError(req, res, err);
    }
  });

  router.post('/admin/backups/trigger', requireAuth, requirePlatformRole('SYS_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const jobId = await repos.jobs.enqueueJob('BACKUP_RUN', { traceId }, actor.id);
      sendOk(req, res, { jobId }, 202);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  // ==================== 3.3 Models & Agent Routes ====================
  router.get('/admin/models', requireAuth, requirePlatformRole('SYS_ADMIN'), async (req, res) => {
    try {
      const capabilityType = String(req.query.capabilityType ?? '').trim();
      const rows = await repos.admin.listModels(capabilityType || undefined);
      sendOk(req, res, rows.map(toPublicModelDto));
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/admin/models', requireAuth, requirePlatformRole('SYS_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const { displayName, capabilityType, baseUrl, apiKey, modelName, defaultParams, timeoutMs } = req.body ?? {};
      if (!displayName || !baseUrl || !apiKey || !modelName) {
        throw new DomainError('VALIDATION_ERROR', '显示名称、接口地址、API Key 与模型标识均不能为空');
      }
      const cap = capabilityType === 'VISION' || capabilityType === 'EMBEDDING' ? capabilityType : 'CHAT';
      const id = crypto.randomUUID();
      const enc = baseUrl.startsWith('mock://') ? 'mock' : encryptSecret(String(apiKey));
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
          clientIp: req.ip,
        });
      });

      const created = await repos.admin.findModelById(id);
      sendOk(req, res, toPublicModelDto(created!));
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.patch('/admin/models/:modelId', requireAuth, requirePlatformRole('SYS_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const modelId = String(req.params.modelId);
      const existing = await repos.admin.findModelById(modelId);
      if (!existing) {
        throw new DomainError('NOT_FOUND', '未找到模型端点配置');
      }

      const { displayName, baseUrl, apiKey, modelName, defaultParams, timeoutMs, isActive } = req.body ?? {};
      const nextUrl = baseUrl ? String(baseUrl).trim() : existing.baseUrl;
      const nextEnc = apiKey ? (nextUrl.startsWith('mock://') ? 'mock' : encryptSecret(String(apiKey))) : existing.apiKeyEncrypted;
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
          diffSnapshot: { displayName: displayName ?? existing.displayName, isActive: isActive ?? existing.isActive },
          clientIp: req.ip,
        });
      });

      const updated = await repos.admin.findModelById(modelId);
      sendOk(req, res, toPublicModelDto(updated!));
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/admin/models/:modelId/test', requireAuth, requirePlatformRole('SYS_ADMIN'), async (req, res) => {
    try {
      const modelId = String(req.params.modelId);
      const existing = await repos.admin.findModelById(modelId);
      if (!existing) {
        throw new DomainError('NOT_FOUND', '未找到模型端点');
      }

      const body = req.body ?? {};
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

      sendOk(req, res, probe);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/admin/agent-routes', requireAuth, requirePlatformRole('SYS_ADMIN'), async (req, res) => {
    try {
      const rows = await repos.admin.listAgentRoutes();
      sendOk(req, res, rows);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.put('/admin/agent-routes/:agentType', requireAuth, requirePlatformRole('SYS_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const agentType = String(req.params.agentType);
      const existing = await repos.admin.findAgentRoute(agentType);
      if (!existing) {
        throw new DomainError('NOT_FOUND', `未找到智能体场景 ${agentType}`);
      }
      const { primaryModelId, fallbackModelId } = req.body ?? {};
      const expectedCap = agentType === 'VISION_PARSER' ? 'VISION' : agentType === 'CAP_EMBEDDING' ? 'EMBEDDING' : 'CHAT';

      const validateModel = async (id: string | null | undefined) => {
        if (!id) return;
        const m = await repos.admin.findModelById(id);
        if (!m) throw new DomainError('NOT_FOUND', `模型端点 ${id} 不存在`);
        if (m.capabilityType !== expectedCap) {
          throw new DomainError('VALIDATION_ERROR', `场景 ${agentType} 需要 ${expectedCap} 模型，当前选定模型为 ${m.capabilityType}`);
        }
      };

      await validateModel(primaryModelId);
      await validateModel(fallbackModelId);

      await repos.runInTx(async (tx) => {
        await tx.admin.updateAgentRoute(agentType, primaryModelId ?? null, fallbackModelId ?? null, actor.id);
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'AGENT_ROUTE_CHANGED',
          targetType: 'AI_AGENT_ROUTE',
          targetId: agentType,
          diffSnapshot: { primaryModelId: primaryModelId ?? null, fallbackModelId: fallbackModelId ?? null },
          clientIp: req.ip,
        });
      });

      sendOk(req, res, { agentType, primaryModelId: primaryModelId ?? null, fallbackModelId: fallbackModelId ?? null });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  return router;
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
    if (/score|avg|final|pass|comment/i.test(k)) {
      out[k] = '[MASKED_FOR_SYS_ADMIN]';
    } else {
      out[k] = maskScoresRecursively(v);
    }
  }
  return out;
}
