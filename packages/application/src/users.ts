import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { PlatformRole } from '../../domain/src/common/types.ts';
import type { ImportUserRow } from '../../domain/src/ports/services.ts';
import type { UseCaseContext, ReqBody, QueryInput } from './context.ts';
import { assertXlsxUpload, type UploadedFile } from './uploads.ts';

export async function listRoles(ctx: UseCaseContext) {
  const { repos } = ctx;
  const counts: Record<PlatformRole, number> = repos.admin.countUsersByRole
    ? await repos.admin.countUsersByRole()
    : { SYS_ADMIN: 0, BIZ_ADMIN: 0, USER: 0 };

  return [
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
        'SYSTEM_CONFIG',
        'BACKUP_TRIGGER',
        'AUDIT_VIEW_MASKED',
      ],
    },
    {
      role: 'BIZ_ADMIN',
      label: '业务管理员（PMO）',
      description:
        '负责有序阶段维护、评分模型工坊与 Excel AI 编译、项目立项、专家库维护及分支链表评审统筹。',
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
  ];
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
  const pwdHash = await services.hashPassword(String(initPassword));

  await repos.runInTx(async (tx) => {
    await tx.admin.createUser({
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

  const created = await repos.admin.findUserById(userId);
  return created!;
}

export async function updateUser(
  ctx: UseCaseContext,
  input: { userId: string; body: ReqBody<'updateUser'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const targetId = String(input.userId);
  const target = await repos.admin.findUserById(targetId);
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

  await repos.runInTx(async (tx) => {
    await tx.admin.updateUser(targetId, {
      displayName: displayName ?? target.displayName,
      deptCode: deptCode ?? target.deptCode,
      industryCode: industryCode ?? target.industryCode,
      jobGrade: nextJobGrade,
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

  const updated = await repos.admin.findUserById(targetId);
  return updated!;
}

export async function resetUserPassword(
  ctx: UseCaseContext,
  input: { userId: string; body: ReqBody<'resetPassword'> },
) {
  const { repos, services, actor, traceId, clientIp } = ctx;
  const targetId = String(input.userId);
  const { newPassword } = input.body;
  if (typeof newPassword !== 'string' || newPassword.length < 8) {
    throw new DomainError('VALIDATION_ERROR', '重置密码长度至少 8 位');
  }
  const target = await repos.admin.findUserById(targetId);
  if (!target) {
    throw new DomainError('NOT_FOUND', '未找到目标用户');
  }

  const pwdHash = await services.hashPassword(newPassword);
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

export async function importUsers(ctx: UseCaseContext, input: { rows: ImportUserRow[] }) {
  const { repos, services, actor, traceId, clientIp } = ctx;
  let imported = 0;
  const failedRows: Array<{ rowNo: number; username: string; reason: string }> = [];

  for (const r of input.rows) {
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
    const pwdHash = await services.hashPassword(r.initPassword);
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
        clientIp: clientIp,
      });
    });
    imported++;
  }

  return { total: input.rows.length, imported, failedRows };
}
