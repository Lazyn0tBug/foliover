import crypto from 'node:crypto';
import fs from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
import { testModelEndpointConnectivity } from '../../../packages/agent-harness/src/model-router.ts';
import { type DbClient, withTransaction } from '../../../packages/db/src/schema.ts';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import { recordAuditLog } from '../../../packages/infrastructure/src/audit.ts';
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

export function createAuthAndAdminRouter(db: DbClient): Router {
  const router = Router();
  const requireAuth = authSessionMiddleware(db);
  const requireAuthAllowPwdChange = authSessionMiddleware(db, { allowMustChangePwd: true });

  // ==================== 3.1 Auth ====================
  router.post('/auth/login', async (req, res) => {
    try {
      const { username, password } = req.body ?? {};
      if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
        throw new DomainError('VALIDATION_ERROR', '请输入账号和密码');
      }

      const userRow = db
        .prepare(`SELECT * FROM sys_user WHERE username = ?`)
        .get(username.trim()) as Record<string, any> | undefined;

      if (!userRow) {
        throw new DomainError('UNAUTHORIZED', '账号或密码错误');
      }
      if (userRow.status !== 'ACTIVE') {
        throw new DomainError('UNAUTHORIZED', '该账号已被禁用，请联系系统管理员');
      }
      if (userRow.locked_until && new Date(userRow.locked_until).getTime() > Date.now()) {
        throw new DomainError('ACCOUNT_LOCKED', '连续输错密码次数过多，账号已临时锁定，请 15 分钟后再试');
      }

      const maxAttempts = getSysConfigValue<number>(db, 'auth.maxFailedAttempts', 5);
      const lockMinutes = getSysConfigValue<number>(db, 'auth.lockMinutes', 15);

      if (!(await verifyPassword(password, userRow.password_hash))) {
        const nextFailed = (userRow.failed_login_attempts ?? 0) + 1;
        if (nextFailed >= maxAttempts) {
          const lockedUntil = new Date(Date.now() + lockMinutes * 60 * 1000).toISOString();
          db.prepare(
            `UPDATE sys_user SET failed_login_attempts = ?, locked_until = ?, updated_at = datetime('now') WHERE id = ?`,
          ).run(nextFailed, lockedUntil, userRow.id);
          throw new DomainError('ACCOUNT_LOCKED', `连续登录失败 ${maxAttempts} 次，账号已锁定 ${lockMinutes} 分钟`);
        }
        db.prepare(
          `UPDATE sys_user SET failed_login_attempts = ?, updated_at = datetime('now') WHERE id = ?`,
        ).run(nextFailed, userRow.id);
        throw new DomainError('UNAUTHORIZED', `账号或密码错误（连续失败 ${nextFailed}/${maxAttempts} 次将锁定）`);
      }

      const upgradedHash = !String(userRow.password_hash).startsWith('$argon2id$')
        ? await hashPassword(password)
        : null;
      const { rawToken, tokenHash } = generateSessionToken();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const sessionId = crypto.randomUUID();

      withTransaction(db, () => {
        if (upgradedHash) {
          db.prepare(`UPDATE sys_user SET password_hash = ? WHERE id = ?`).run(upgradedHash, userRow.id);
        }
        db.prepare(
          `UPDATE sys_user SET failed_login_attempts = 0, locked_until = NULL, last_login_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
        ).run(userRow.id);
        db.prepare(
          `INSERT INTO sys_session (id, user_id, token_hash, ip_address, user_agent, expires_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(sessionId, userRow.id, tokenHash, req.ip ?? null, (req.header('user-agent') ?? '').slice(0, 250), expiresAt);
      });

      setSessionCookie(req, res, rawToken);
      sendOk(req, res, {
        sessionToken: rawToken,
        user: mapUserRow(userRow),
        mustChangePwd: Boolean(userRow.must_change_pwd),
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/auth/logout', requireAuthAllowPwdChange, (req, res) => {
    try {
      const authReq = req as AuthedRequest;
      if (authReq.sessionId) {
        db.prepare(`UPDATE sys_session SET revoked_at = datetime('now') WHERE id = ?`).run(authReq.sessionId);
      }
      clearSessionCookie(req, res);
      sendOk(req, res, { loggedOut: true });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/auth/me', requireAuthAllowPwdChange, (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const unread = db
        .prepare(`SELECT COUNT(*) AS cnt FROM sys_notification WHERE recipient_id = ? AND is_read = 0`)
        .get(user.id) as { cnt: number };
      sendOk(req, res, { user, unreadCount: unread.cnt });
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

      const row = db.prepare(`SELECT password_hash FROM sys_user WHERE id = ?`).get(user.id) as { password_hash: string };
      if (!(await verifyPassword(oldPassword, row.password_hash))) {
        throw new DomainError('UNAUTHORIZED', '原密码校验失败');
      }

      const nextHash = await hashPassword(newPassword);
      db.prepare(
        `UPDATE sys_user SET password_hash = ?, must_change_pwd = 0, updated_at = datetime('now') WHERE id = ?`,
      ).run(nextHash, user.id);

      sendOk(req, res, { changed: true });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  // ==================== 3.2 Dicts & Admin ====================
  router.get('/dicts/:dictType', requireAuth, (req, res) => {
    try {
      const dictType = String(req.params.dictType).toUpperCase();
      const includeInactive = req.query.includeInactive === 'true';
      const rows = db
        .prepare(
          `SELECT id, dict_type, dict_code, dict_label, sort_order, extra_json, is_active
           FROM sys_dict
           WHERE dict_type = ? ${includeInactive ? '' : 'AND is_active = 1'}
           ORDER BY sort_order ASC, dict_code ASC`,
        )
        .all(dictType) as Array<Record<string, any>>;
      sendOk(
        req,
        res,
        rows.map((r) => ({
          id: r.id,
          dictType: r.dict_type,
          code: r.dict_code,
          label: r.dict_label,
          sortOrder: r.sort_order,
          extra: JSON.parse(r.extra_json || '{}'),
          isActive: Boolean(r.is_active),
        })),
      );
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/admin/dicts', requireAuth, requirePlatformRole('SYS_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const { dictType, dictCode, dictLabel, sortOrder, extra, isActive } = req.body ?? {};
      if (!dictType || !dictCode || !dictLabel) {
        throw new DomainError('VALIDATION_ERROR', '字典类型、编码与名称不能为空');
      }
      const id = crypto.randomUUID();
      withTransaction(db, () => {
        db.prepare(
          `INSERT INTO sys_dict (id, dict_type, dict_code, dict_label, sort_order, extra_json, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (dict_type, dict_code) DO UPDATE SET
             dict_label = excluded.dict_label,
             sort_order = excluded.sort_order,
             extra_json = excluded.extra_json,
             is_active = excluded.is_active`,
        ).run(
          id,
          String(dictType).toUpperCase(),
          String(dictCode).trim(),
          String(dictLabel).trim(),
          Number(sortOrder ?? 0),
          JSON.stringify(extra ?? {}),
          isActive === false ? 0 : 1,
        );
        recordAuditLog(db, {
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

  router.get('/admin/users', requireAuth, requirePlatformRole('SYS_ADMIN', 'BIZ_ADMIN'), (req, res) => {
    try {
      const keyword = String(req.query.keyword ?? '').trim();
      const deptCode = String(req.query.deptCode ?? '').trim();
      const status = String(req.query.status ?? '').trim();
      const page = Math.max(1, Number(req.query.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 20)));

      const conditions: string[] = ['1=1'];
      const args: any[] = [];
      if (keyword) {
        conditions.push('(username LIKE ? OR display_name LIKE ? OR emp_no LIKE ?)');
        const pat = `%${keyword}%`;
        args.push(pat, pat, pat);
      }
      if (deptCode) {
        conditions.push('dept_code = ?');
        args.push(deptCode);
      }
      if (status) {
        conditions.push('status = ?');
        args.push(status);
      }

      const whereSql = conditions.join(' AND ');
      const countRow = db.prepare(`SELECT COUNT(*) AS total FROM sys_user WHERE ${whereSql}`).get(...args) as { total: number };
      const rows = db
        .prepare(`SELECT * FROM sys_user WHERE ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
        .all(...args, pageSize, (page - 1) * pageSize) as Array<Record<string, any>>;

      sendOk(req, res, {
        items: rows.map(mapUserRow),
        total: countRow.total,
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
      const existing = db.prepare(`SELECT id FROM sys_user WHERE username = ?`).get(String(username).trim());
      if (existing) {
        throw new DomainError('VALIDATION_ERROR', `账号「${username}」已存在`);
      }

      const userId = crypto.randomUUID();
      const role = platformRole === 'SYS_ADMIN' || platformRole === 'BIZ_ADMIN' ? platformRole : 'USER';
      const pwdHash = await hashPassword(String(initPassword));

      withTransaction(db, () => {
        db.prepare(
          `INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, is_expert, platform_role, status, must_change_pwd)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 1)`,
        ).run(
          userId,
          String(username).trim(),
          pwdHash,
          String(displayName).trim(),
          empNo ? String(empNo).trim() : null,
          String(deptCode).trim(),
          String(industryCode).trim(),
          isExpert ? 1 : 0,
          role,
        );
        recordAuditLog(db, {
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

      const created = db.prepare(`SELECT * FROM sys_user WHERE id = ?`).get(userId) as Record<string, any>;
      sendOk(req, res, mapUserRow(created));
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
        const dup = db.prepare(`SELECT id FROM sys_user WHERE username = ?`).get(r.username);
        if (dup) {
          failedRows.push({ rowNo: r.rowNo, username: r.username, reason: '账号已存在' });
          continue;
        }
        const uid = crypto.randomUUID();
        const pwdHash = await hashPassword(r.initPassword);
        withTransaction(db, () => {
          db.prepare(
            `INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, is_expert, platform_role, status, must_change_pwd)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 1)`,
          ).run(uid, r.username, pwdHash, r.displayName, r.empNo ?? null, r.deptCode, r.industryCode, r.isExpert ? 1 : 0, r.platformRole);
          recordAuditLog(db, {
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

  router.patch('/admin/users/:userId', requireAuth, requirePlatformRole('SYS_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const targetId = String(req.params.userId);
      const target = db.prepare(`SELECT * FROM sys_user WHERE id = ?`).get(targetId) as Record<string, any> | undefined;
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
      const nextRole = platformRole ?? target.platform_role;

      withTransaction(db, () => {
        db.prepare(
          `UPDATE sys_user
           SET display_name = ?, dept_code = ?, industry_code = ?, platform_role = ?, status = ?, is_expert = ?, updated_at = datetime('now')
           WHERE id = ?`,
        ).run(
          displayName ?? target.display_name,
          deptCode ?? target.dept_code,
          industryCode ?? target.industry_code,
          nextRole,
          nextStatus,
          typeof isExpert === 'boolean' ? (isExpert ? 1 : 0) : target.is_expert,
          targetId,
        );

        if (nextStatus === 'DISABLED') {
          db.prepare(`UPDATE sys_session SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`).run(targetId);
        }

        recordAuditLog(db, {
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: nextStatus === 'DISABLED' ? 'USER_DISABLED' : 'USER_UPDATED',
          targetType: 'SYS_USER',
          targetId,
          diffSnapshot: {
            before: { deptCode: target.dept_code, industryCode: target.industry_code, platformRole: target.platform_role, status: target.status },
            after: { deptCode: deptCode ?? target.dept_code, industryCode: industryCode ?? target.industry_code, platformRole: nextRole, status: nextStatus },
          },
          clientIp: req.ip,
        });
      });

      const updated = db.prepare(`SELECT * FROM sys_user WHERE id = ?`).get(targetId) as Record<string, any>;
      sendOk(req, res, mapUserRow(updated));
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
      const target = db.prepare(`SELECT id, username FROM sys_user WHERE id = ?`).get(targetId) as { id: string; username: string } | undefined;
      if (!target) {
        throw new DomainError('NOT_FOUND', '未找到目标用户');
      }

      const pwdHash = await hashPassword(newPassword);
      withTransaction(db, () => {
        db.prepare(
          `UPDATE sys_user
           SET password_hash = ?, must_change_pwd = 1, failed_login_attempts = 0, locked_until = NULL, updated_at = datetime('now')
           WHERE id = ?`,
        ).run(pwdHash, targetId);
        db.prepare(`UPDATE sys_session SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`).run(targetId);
        recordAuditLog(db, {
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

  router.get('/admin/configs', requireAuth, requirePlatformRole('SYS_ADMIN'), (req, res) => {
    try {
      const rows = db.prepare(`SELECT * FROM sys_config ORDER BY config_key ASC`).all() as Array<Record<string, any>>;
      sendOk(
        req,
        res,
        rows.map((r) => ({
          configKey: r.config_key,
          value: JSON.parse(r.config_value),
          description: r.description,
          updatedAt: r.updated_at,
        })),
      );
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.put('/admin/configs/:configKey', requireAuth, requirePlatformRole('SYS_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const configKey = String(req.params.configKey);
      const { value } = req.body ?? {};
      if (value === undefined) {
        throw new DomainError('VALIDATION_ERROR', '缺少配置值 value');
      }
      const prev = db.prepare(`SELECT config_value FROM sys_config WHERE config_key = ?`).get(configKey) as { config_value: string } | undefined;

      withTransaction(db, () => {
        db.prepare(
          `INSERT INTO sys_config (config_key, config_value, updated_by, updated_at)
           VALUES (?, ?, ?, datetime('now'))
           ON CONFLICT (config_key) DO UPDATE SET
             config_value = excluded.config_value,
             updated_by = excluded.updated_by,
             updated_at = datetime('now')`,
        ).run(configKey, JSON.stringify(value), actor.id);

        recordAuditLog(db, {
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'CONFIG_CHANGED',
          targetType: 'SYS_CONFIG',
          targetId: configKey,
          diffSnapshot: { before: prev ? JSON.parse(prev.config_value) : null, after: value },
          clientIp: req.ip,
        });
      });

      sendOk(req, res, { configKey, value });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/admin/audit-logs', requireAuth, requirePlatformRole('SYS_ADMIN', 'BIZ_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const action = String(req.query.action ?? '').trim();
      const targetType = String(req.query.targetType ?? '').trim();
      const targetId = String(req.query.targetId ?? '').trim();
      const page = Math.max(1, Number(req.query.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 20)));

      const conditions = ['1=1'];
      const args: any[] = [];
      if (action) {
        conditions.push('l.action = ?');
        args.push(action);
      }
      if (targetType) {
        conditions.push('l.target_type = ?');
        args.push(targetType);
      }
      if (targetId) {
        conditions.push('l.target_id = ?');
        args.push(targetId);
      }

      const whereSql = conditions.join(' AND ');
      const countRow = db.prepare(`SELECT COUNT(*) AS total FROM business_audit_log l WHERE ${whereSql}`).get(...args) as { total: number };
      const rows = db
        .prepare(
          `SELECT l.*, u.display_name AS actor_name
           FROM business_audit_log l
           LEFT JOIN sys_user u ON u.id = l.actor_id
           WHERE ${whereSql}
           ORDER BY l.id DESC LIMIT ? OFFSET ?`,
        )
        .all(...args, pageSize, (page - 1) * pageSize) as Array<Record<string, any>>;

      const items = rows.map((r) => {
        let diff = JSON.parse(r.diff_snapshot || '{}') as Record<string, unknown>;
        // Strictly mask any review score fields from SYS_ADMIN per DOC-03-API §3.2
        if (actor.platformRole === 'SYS_ADMIN' && (r.target_type.startsWith('REVIEW_') || r.action.startsWith('ROUND_'))) {
          diff = maskScoresRecursively(diff);
        }
        return {
          id: r.id,
          traceId: r.trace_id,
          actorId: r.actor_id,
          actorName: r.actor_name ?? '系统任务',
          actorRole: r.actor_role,
          action: r.action,
          targetType: r.target_type,
          targetId: r.target_id,
          reason: r.reason,
          diffSnapshot: diff,
          clientIp: r.client_ip,
          createdAt: r.created_at,
        };
      });

      sendOk(req, res, { items, total: countRow.total, page, pageSize });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/admin/health', requireAuth, requirePlatformRole('SYS_ADMIN'), (req, res) => {
    try {
      const start = Date.now();
      db.prepare('SELECT 1').get();
      const dbLatencyMs = Date.now() - start;

      const pendingJobs = (db.prepare(`SELECT COUNT(*) AS c FROM async_job WHERE status IN ('PENDING', 'RUNNING')`).get() as { c: number }).c;
      const failedJobs = (db.prepare(`SELECT COUNT(*) AS c FROM async_job WHERE status = 'FAILED'`).get() as { c: number }).c;

      const backupDir = `${getBackupRoot()}/db`;
      let lastBackupAt: string | null = null;
      if (fs.existsSync(backupDir)) {
        const files = fs.readdirSync(backupDir).filter((f) => f.endsWith('.sqlite')).sort().reverse();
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

      const modelEndpoints = db
        .prepare(`SELECT id, display_name, capability_type, is_active, last_tested_at, last_test_status, last_test_latency_ms FROM ai_model_config ORDER BY created_at DESC`)
        .all() as Array<Record<string, any>>;

      sendOk(req, res, {
        dbStatus: 'OK',
        dbLatencyMs,
        storageEngine: 'SQLite (WAL) · Local Content-Addressed Storage',
        diskFreePct,
        pendingJobs,
        failedJobs,
        lastBackupAt,
        modelEndpoints: modelEndpoints.map((m) => ({
          id: m.id,
          displayName: m.display_name,
          capabilityType: m.capability_type,
          isActive: Boolean(m.is_active),
          lastTestedAt: m.last_tested_at,
          lastTestStatus: m.last_test_status,
          lastTestLatencyMs: m.last_test_latency_ms,
        })),
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/admin/backups/trigger', requireAuth, requirePlatformRole('SYS_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const resInsert = db
        .prepare(`INSERT INTO async_job (job_type, payload_json, created_by) VALUES ('BACKUP_RUN', ?, ?)`)
        .run(JSON.stringify({ traceId }), actor.id);
      sendOk(req, res, { jobId: Number(resInsert.lastInsertRowid) }, 202);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  // ==================== 3.3 Models & Agent Routes ====================
  router.get('/admin/models', requireAuth, requirePlatformRole('SYS_ADMIN'), (req, res) => {
    try {
      const capabilityType = String(req.query.capabilityType ?? '').trim();
      const rows = db
        .prepare(
          `SELECT * FROM ai_model_config ${capabilityType ? 'WHERE capability_type = ?' : ''} ORDER BY created_at DESC`,
        )
        .all(...(capabilityType ? [capabilityType] : [])) as Array<Record<string, any>>;

      sendOk(req, res, rows.map(mapModelRow));
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/admin/models', requireAuth, requirePlatformRole('SYS_ADMIN'), (req, res) => {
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

      withTransaction(db, () => {
        db.prepare(
          `INSERT INTO ai_model_config
            (id, display_name, provider_type, capability_type, base_url, api_key_encrypted, api_key_mask, model_name, default_params_json, timeout_ms, created_by)
           VALUES (?, ?, 'OPENAI_COMPATIBLE', ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          String(displayName).trim(),
          cap,
          String(baseUrl).trim(),
          enc,
          mask,
          String(modelName).trim(),
          JSON.stringify(defaultParams ?? { temperature: 0.1, max_tokens: 8192 }),
          Number(timeoutMs ?? 60000),
          actor.id,
        );
        recordAuditLog(db, {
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

      const created = db.prepare(`SELECT * FROM ai_model_config WHERE id = ?`).get(id) as Record<string, any>;
      sendOk(req, res, mapModelRow(created));
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.patch('/admin/models/:modelId', requireAuth, requirePlatformRole('SYS_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const modelId = String(req.params.modelId);
      const existing = db.prepare(`SELECT * FROM ai_model_config WHERE id = ?`).get(modelId) as Record<string, any> | undefined;
      if (!existing) {
        throw new DomainError('NOT_FOUND', '未找到模型端点配置');
      }

      const { displayName, baseUrl, apiKey, modelName, defaultParams, timeoutMs, isActive } = req.body ?? {};
      const nextUrl = baseUrl ? String(baseUrl).trim() : existing.base_url;
      const nextEnc = apiKey ? (nextUrl.startsWith('mock://') ? 'mock' : encryptSecret(String(apiKey))) : existing.api_key_encrypted;
      const nextMask = apiKey ? maskApiKey(String(apiKey)) : existing.api_key_mask;

      withTransaction(db, () => {
        db.prepare(
          `UPDATE ai_model_config
           SET display_name = ?, base_url = ?, api_key_encrypted = ?, api_key_mask = ?, model_name = ?, default_params_json = ?, timeout_ms = ?, is_active = ?, updated_by = ?, updated_at = datetime('now')
           WHERE id = ?`,
        ).run(
          displayName ?? existing.display_name,
          nextUrl,
          nextEnc,
          nextMask,
          modelName ?? existing.model_name,
          defaultParams ? JSON.stringify(defaultParams) : existing.default_params_json,
          timeoutMs ?? existing.timeout_ms,
          typeof isActive === 'boolean' ? (isActive ? 1 : 0) : existing.is_active,
          actor.id,
          modelId,
        );
        recordAuditLog(db, {
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'MODEL_CONFIG_CHANGED',
          targetType: 'AI_MODEL_CONFIG',
          targetId: modelId,
          diffSnapshot: { displayName: displayName ?? existing.display_name, isActive: isActive ?? Boolean(existing.is_active) },
          clientIp: req.ip,
        });
      });

      const updated = db.prepare(`SELECT * FROM ai_model_config WHERE id = ?`).get(modelId) as Record<string, any>;
      sendOk(req, res, mapModelRow(updated));
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/admin/models/:modelId/test', requireAuth, requirePlatformRole('SYS_ADMIN'), async (req, res) => {
    try {
      const modelId = String(req.params.modelId);
      const existing = db.prepare(`SELECT * FROM ai_model_config WHERE id = ?`).get(modelId) as Record<string, any> | undefined;
      if (!existing) {
        throw new DomainError('NOT_FOUND', '未找到模型端点');
      }

      const body = req.body ?? {};
      const baseUrl = body.baseUrl ? String(body.baseUrl).trim() : existing.base_url;
      const apiKey = body.apiKey
        ? String(body.apiKey)
        : existing.base_url.startsWith('mock://')
          ? 'mock'
          : decryptSecret(existing.api_key_encrypted);
      const modelName = body.modelName ? String(body.modelName).trim() : existing.model_name;
      const capabilityType = body.capabilityType || existing.capability_type;

      const probe = await testModelEndpointConnectivity({
        baseUrl,
        apiKey,
        modelName,
        capabilityType,
        timeoutMs: existing.timeout_ms,
      });

      db.prepare(
        `UPDATE ai_model_config
         SET last_tested_at = datetime('now'), last_test_status = ?, last_test_latency_ms = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(probe.status, probe.latencyMs, modelId);

      sendOk(req, res, probe);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/admin/agent-routes', requireAuth, requirePlatformRole('SYS_ADMIN'), (req, res) => {
    try {
      const rows = db.prepare(`SELECT * FROM ai_agent_route ORDER BY agent_type ASC`).all() as Array<Record<string, any>>;
      sendOk(
        req,
        res,
        rows.map((r) => ({
          agentType: r.agent_type,
          description: r.description,
          primaryModelId: r.primary_model_id,
          fallbackModelId: r.fallback_model_id,
          updatedAt: r.updated_at,
        })),
      );
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.put('/admin/agent-routes/:agentType', requireAuth, requirePlatformRole('SYS_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const agentType = String(req.params.agentType);
      const existing = db.prepare(`SELECT * FROM ai_agent_route WHERE agent_type = ?`).get(agentType) as Record<string, any> | undefined;
      if (!existing) {
        throw new DomainError('NOT_FOUND', `未找到智能体场景 ${agentType}`);
      }
      const { primaryModelId, fallbackModelId } = req.body ?? {};
      const expectedCap = agentType === 'VISION_PARSER' ? 'VISION' : agentType === 'CAP_EMBEDDING' ? 'EMBEDDING' : 'CHAT';

      const validateModel = (id: string | null | undefined) => {
        if (!id) return;
        const m = db.prepare(`SELECT capability_type, is_active FROM ai_model_config WHERE id = ?`).get(id) as
          | { capability_type: string; is_active: number }
          | undefined;
        if (!m) throw new DomainError('NOT_FOUND', `模型端点 ${id} 不存在`);
        if (m.capability_type !== expectedCap) {
          throw new DomainError('VALIDATION_ERROR', `场景 ${agentType} 需要 ${expectedCap} 模型，当前选定模型为 ${m.capability_type}`);
        }
      };

      validateModel(primaryModelId);
      validateModel(fallbackModelId);

      withTransaction(db, () => {
        db.prepare(
          `UPDATE ai_agent_route
           SET primary_model_id = ?, fallback_model_id = ?, updated_by = ?, updated_at = datetime('now')
           WHERE agent_type = ?`,
        ).run(primaryModelId ?? null, fallbackModelId ?? null, actor.id, agentType);

        recordAuditLog(db, {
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

function mapUserRow(r: Record<string, any>) {
  return {
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    empNo: r.emp_no,
    deptCode: r.dept_code,
    industryCode: r.industry_code,
    isExpert: Boolean(r.is_expert),
    platformRole: r.platform_role,
    status: r.status,
    failedLoginAttempts: r.failed_login_attempts,
    lockedUntil: r.locked_until,
    mustChangePwd: Boolean(r.must_change_pwd),
    lastLoginAt: r.last_login_at,
    createdAt: r.created_at,
  };
}

function mapModelRow(m: Record<string, any>) {
  return {
    id: m.id,
    displayName: m.display_name,
    providerType: m.provider_type,
    capabilityType: m.capability_type,
    baseUrl: m.base_url,
    apiKeyMask: m.api_key_mask,
    modelName: m.model_name,
    defaultParams: JSON.parse(m.default_params_json || '{}'),
    timeoutMs: m.timeout_ms,
    isActive: Boolean(m.is_active),
    lastTestedAt: m.last_tested_at,
    lastTestStatus: m.last_test_status,
    lastTestLatencyMs: m.last_test_latency_ms,
    createdAt: m.created_at,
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
