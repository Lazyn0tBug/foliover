import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import { PASSWORD_MIN_LENGTH } from '../../domain/src/common/password.ts';
import type { PlatformRole } from '../../domain/src/common/types.ts';
import type { ImportUserRow } from '../../domain/src/ports/services.ts';
import type { UseCaseContext, ReqBody, QueryInput } from './context.ts';
import { assertXlsxUpload, type UploadedFile } from './uploads.ts';
import {
  isScoreBlind,
  parsePlatformRole,
  ROLE_DEFINITIONS,
} from '../../domain/src/common/permissions.ts';

/** 角色目录：展示的能力就是实际生效的能力（定义见 domain/common/permissions.ts）。 */
export async function listRoles(ctx: UseCaseContext) {
  const { repos } = ctx;
  const counts = await repos.users.countUsersByRole();

  return ROLE_DEFINITIONS.map((d) => ({
    role: d.role,
    label: d.label,
    description: d.description,
    scoreBlind: d.scoreBlind,
    userCount: counts[d.role],
    capabilities: [...d.capabilities],
  }));
}

export async function listUsers(ctx: UseCaseContext, input: { query: QueryInput<'listUsers'> }) {
  const { repos } = ctx;
  const q = input.query;
  const keyword = q.keyword;
  const deptCode = q.deptCode;
  const industryCode = q.industryCode;
  const platformRole = q.platformRole;
  const isExpert = q.isExpert;
  const status = q.status;
  const page = q.page;
  const pageSize = q.pageSize;

  const result = await repos.users.listUsers({
    keyword,
    deptCode,
    industryCode,
    platformRole: platformRole || undefined,
    isExpert,
    status,
    page,
    pageSize,
  });
  return {
    items: result.items,
    total: result.total,
    page,
    pageSize,
  };
}

/** 职级只记录不参与规则：去掉首尾空白，空串视为未填。 */
function normalizeJobGrade(value: string | null | undefined): string | null {
  const v = value?.trim();
  return v ? v : null;
}

export async function createUser(ctx: UseCaseContext, input: { body: ReqBody<'createUser'> }) {
  const { repos, services, actor, traceId, clientIp } = ctx;
  const {
    username,
    displayName,
    empNo,
    deptCode,
    industryCode,
    jobGrade,
    platformRole,
    isExpert,
    initPassword,
  } = input.body;
  if (!username || !displayName || !deptCode || !industryCode || !initPassword) {
    throw new DomainError('VALIDATION_ERROR', '账号、姓名、部门、行业与初始密码均为必填');
  }
  if (String(initPassword).length < PASSWORD_MIN_LENGTH) {
    throw new DomainError('VALIDATION_ERROR', `初始密码至少 ${PASSWORD_MIN_LENGTH} 位`);
  }
  const existing = await repos.users.findUserIdByUsername(String(username).trim());
  if (existing) {
    throw new DomainError('VALIDATION_ERROR', `账号「${username}」已存在`);
  }

  const userId = crypto.randomUUID();
  const role: PlatformRole = parsePlatformRole(platformRole);
  if (isScoreBlind({ platformRole: role }) && Boolean(isExpert)) {
    throw new DomainError('VALIDATION_ERROR', '系统管理员实行分数盲视隔离，不能设为评审专家');
  }
  const pwdHash = await services.hashPassword(String(initPassword));

  await repos.runInTx(async (tx) => {
    await tx.users.createUser({
      id: userId,
      username: String(username).trim(),
      passwordHash: pwdHash,
      displayName: String(displayName).trim(),
      empNo: empNo ? String(empNo).trim() : null,
      deptCode: String(deptCode).trim(),
      industryCode: String(industryCode).trim(),
      jobGrade: normalizeJobGrade(jobGrade),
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
        jobGrade: normalizeJobGrade(jobGrade),
        platformRole: role,
        isExpert: Boolean(isExpert),
      },
      clientIp: clientIp,
    });
  });

  const created = await repos.users.findUserById(userId);
  return created!;
}

export async function updateUser(
  ctx: UseCaseContext,
  input: { userId: string; body: ReqBody<'updateUser'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const targetId = String(input.userId);
  const target = await repos.users.findUserById(targetId);
  if (!target) {
    throw new DomainError('NOT_FOUND', '未找到指定用户');
  }

  const { displayName, deptCode, industryCode, jobGrade, platformRole, status, isExpert } =
    input.body;
  const nextJobGrade =
    jobGrade === undefined ? (target.jobGrade ?? null) : normalizeJobGrade(jobGrade);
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
  const nextIsExpert = typeof isExpert === 'boolean' ? isExpert : target.isExpert;
  if (isScoreBlind({ platformRole: nextRole }) && nextIsExpert) {
    throw new DomainError(
      'VALIDATION_ERROR',
      '系统管理员实行分数盲视隔离，不能具备专家资格（切换角色前请取消专家资格）',
    );
  }

  await repos.runInTx(async (tx) => {
    await tx.users.updateUser(targetId, {
      displayName: displayName ?? target.displayName,
      deptCode: deptCode ?? target.deptCode,
      industryCode: industryCode ?? target.industryCode,
      jobGrade: nextJobGrade,
      platformRole: nextRole,
      status: nextStatus,
      isExpert: nextIsExpert,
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
          jobGrade: target.jobGrade ?? null,
          platformRole: target.platformRole,
          status: target.status,
          isExpert: target.isExpert,
        },
        after: {
          deptCode: deptCode ?? target.deptCode,
          industryCode: industryCode ?? target.industryCode,
          jobGrade: nextJobGrade,
          platformRole: nextRole,
          status: nextStatus,
          isExpert: typeof isExpert === 'boolean' ? isExpert : target.isExpert,
        },
      },
      clientIp: clientIp,
    });
  });

  const updated = await repos.users.findUserById(targetId);
  return updated!;
}

export async function resetUserPassword(
  ctx: UseCaseContext,
  input: { userId: string; body: ReqBody<'resetPassword'> },
) {
  const { repos, services, actor, traceId, clientIp } = ctx;
  const targetId = String(input.userId);
  const { newPassword } = input.body;
  if (typeof newPassword !== 'string' || newPassword.length < PASSWORD_MIN_LENGTH) {
    throw new DomainError('VALIDATION_ERROR', `重置密码长度至少 ${PASSWORD_MIN_LENGTH} 位`);
  }
  const target = await repos.users.findUserById(targetId);
  if (!target) {
    throw new DomainError('NOT_FOUND', '未找到目标用户');
  }

  const pwdHash = await services.hashPassword(newPassword);
  await repos.runInTx(async (tx) => {
    await tx.users.resetUserPassword(targetId, pwdHash);
    await tx.auth.revokeActiveSessionsForUser(targetId);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'USER_PWD_RESET',
      targetType: 'SYS_USER',
      targetId,
      diffSnapshot: { username: target.username, sessionsRevoked: true },
      clientIp: clientIp,
    });
  });

  return { reset: true };
}

export type { ImportUserRow };

/** 从上传的人员导入表（.xlsx）批量导入用户。 */
export async function importUsersFromExcel(
  ctx: UseCaseContext,
  input: { file: UploadedFile | null },
) {
  const file = assertXlsxUpload(input.file, {
    missing: '请上传 .xlsx 文件',
    wrongType: '仅支持 .xlsx 格式的人员导入表',
  });
  const rows = await ctx.services.parseUserImportWorkbook(file.content);
  return importUsers(ctx, { rows });
}

/**
 * 逐行导入用户，每行一个事务；缺必填项、初始口令太短或账号已存在的行记入 failedRows，
 * 不影响其他行。初始口令的长度要求与单个新建相同（PASSWORD_MIN_LENGTH）；
 * 表里不填时由解析器补默认口令，默认口令满足这个长度。
 *
 * 口令哈希（Argon2id，每次约 0.2 秒）在事务外做，并按口令原文在本次导入内复用：
 * 导入表多数行用同一个默认初始口令，原来每行都算一次，几百人的表要跑一两分钟；
 * 现在相同的初始口令只算一次。复用的代价是这些账号的哈希相同（盐也相同），
 * 但它们的口令本来就相同、且管理员知道；账号建好后必须改口令（must_change_pwd），
 * 首次改口令时会生成新的盐与哈希。映射只活在这一次调用里，不跨导入保存。
 */
export async function importUsers(ctx: UseCaseContext, input: { rows: ImportUserRow[] }) {
  const { repos, services, actor, traceId, clientIp } = ctx;
  let imported = 0;
  const failedRows: Array<{ rowNo: number; username: string; reason: string }> = [];
  const hashByPassword = new Map<string, Promise<string>>();
  const hashFor = (plain: string): Promise<string> => {
    let pending = hashByPassword.get(plain);
    if (!pending) {
      pending = services.hashPassword(plain);
      hashByPassword.set(plain, pending);
    }
    return pending;
  };

  for (const r of input.rows) {
    if (!r.username || !r.displayName || !r.deptCode || !r.industryCode) {
      failedRows.push({
        rowNo: r.rowNo,
        username: r.username,
        reason: '账号、姓名、部门或行业缺失',
      });
      continue;
    }
    if (r.initPassword.length < PASSWORD_MIN_LENGTH) {
      failedRows.push({
        rowNo: r.rowNo,
        username: r.username,
        reason: `初始密码至少 ${PASSWORD_MIN_LENGTH} 位`,
      });
      continue;
    }
    if (isScoreBlind({ platformRole: r.platformRole }) && Boolean(r.isExpert)) {
      failedRows.push({
        rowNo: r.rowNo,
        username: r.username,
        reason: '系统管理员实行分数盲视隔离，不能设为评审专家',
      });
      continue;
    }
    const dup = await repos.users.findUserIdByUsername(r.username);
    if (dup) {
      failedRows.push({ rowNo: r.rowNo, username: r.username, reason: '账号已存在' });
      continue;
    }
    const uid = crypto.randomUUID();
    const pwdHash = await hashFor(r.initPassword);
    try {
      await repos.runInTx(async (tx) => {
        await tx.users.createUser({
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
          clientIp: clientIp,
        });
      });
    } catch (err) {
      if (await repos.users.findUserIdByUsername(r.username)) {
        failedRows.push({ rowNo: r.rowNo, username: r.username, reason: '账号已存在' });
        continue;
      }
      throw err;
    }
    imported++;
  }

  ctx.log.info('users.imported', {
    total: input.rows.length,
    imported,
    failed: failedRows.length,
    distinctPasswords: hashByPassword.size,
  });
  return { total: input.rows.length, imported, failedRows };
}
