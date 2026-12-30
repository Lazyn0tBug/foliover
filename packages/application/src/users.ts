import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import { PASSWORD_MIN_LENGTH } from '../../domain/src/common/password.ts';
import type { UserRecord, UserStatus } from '../../domain/src/common/types.ts';
import type { UseCaseContext, ReqBody, QueryInput } from './context.ts';
import {
  actorRoleOf,
  assertNoRoleConflict,
  isAdminAccount,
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
  const result = await repos.users.listUsers({
    keyword: q.keyword,
    deptCode: q.deptCode,
    industryCode: q.industryCode,
    accountKind: q.accountKind,
    role: q.role,
    isExpert: q.isExpert,
    status: q.status,
    page: q.page,
    pageSize: q.pageSize,
  });
  return {
    items: result.items,
    total: result.total,
    page: q.page,
    pageSize: q.pageSize,
  };
}

/** 职级只记录不参与规则：去掉首尾空白，空串视为未填。 */
function normalizeJobGrade(value: string | null | undefined): string | null {
  const v = value?.trim();
  return v ? v : null;
}

async function findTarget(ctx: UseCaseContext, userId: string): Promise<UserRecord> {
  const target = await ctx.repos.users.findUserById(userId);
  if (!target) {
    throw new DomainError('NOT_FOUND', '未找到指定的人员或账号');
  }
  return target;
}

/** 人员（不是管理账号）才有业务角色与人员信息 */
async function findPerson(ctx: UseCaseContext, userId: string): Promise<UserRecord> {
  const target = await findTarget(ctx, userId);
  if (isAdminAccount(target)) {
    throw new DomainError('VALIDATION_ERROR', '管理账号不在人员库中，由系统管理员在管理账号中维护');
  }
  return target;
}

function rolesSnapshot(u: Pick<UserRecord, 'isLeader' | 'isBizAdmin' | 'isExpert'>) {
  return { isLeader: u.isLeader, isBizAdmin: u.isBizAdmin, isExpert: u.isExpert };
}

async function assertUsernameFree(ctx: UseCaseContext, username: string): Promise<void> {
  const existing = await ctx.repos.users.findUserIdByUsername(username);
  if (existing) {
    throw new DomainError('VALIDATION_ERROR', `账号「${username}」已存在`);
  }
}

/** 业务管理员新增人员，同时开账号；可同时设领导或专家角色，业务管理员角色由系统管理员授权。 */
export async function createUser(ctx: UseCaseContext, input: { body: ReqBody<'createUser'> }) {
  const { repos, services, actor, traceId, clientIp } = ctx;
  const {
    username,
    displayName,
    empNo,
    deptCode,
    industryCode,
    jobGrade,
    isLeader,
    isExpert,
    initPassword,
  } = input.body;
  if (!username || !displayName || !deptCode || !industryCode || !initPassword) {
    throw new DomainError('VALIDATION_ERROR', '账号、姓名、部门、行业与初始密码均为必填');
  }
  if (String(initPassword).length < PASSWORD_MIN_LENGTH) {
    throw new DomainError('VALIDATION_ERROR', `初始密码至少 ${PASSWORD_MIN_LENGTH} 位`);
  }
  await assertUsernameFree(ctx, String(username).trim());
  const roles = { isLeader: Boolean(isLeader), isBizAdmin: false, isExpert: Boolean(isExpert) };
  assertNoRoleConflict({ accountKind: 'PERSON', ...roles });

  const userId = crypto.randomUUID();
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
      accountKind: 'PERSON',
      ...roles,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'USER_CREATED',
      targetType: 'SYS_USER',
      targetId: userId,
      diffSnapshot: {
        username,
        displayName,
        deptCode,
        industryCode,
        jobGrade: normalizeJobGrade(jobGrade),
        ...roles,
      },
      clientIp: clientIp,
    });
  });

  const created = await repos.users.findUserById(userId);
  return created!;
}

/** 业务管理员修改人员的信息与领导、专家角色。 */
export async function updateUser(
  ctx: UseCaseContext,
  input: { userId: string; body: ReqBody<'updateUser'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const targetId = String(input.userId);
  const target = await findPerson(ctx, targetId);

  const { displayName, deptCode, industryCode, jobGrade, isLeader, isExpert } = input.body;
  const nextJobGrade =
    jobGrade === undefined ? (target.jobGrade ?? null) : normalizeJobGrade(jobGrade);
  const next = {
    isLeader: typeof isLeader === 'boolean' ? isLeader : target.isLeader,
    isBizAdmin: target.isBizAdmin,
    isExpert: typeof isExpert === 'boolean' ? isExpert : target.isExpert,
  };
  assertNoRoleConflict({ accountKind: 'PERSON', ...next });
  if (next.isLeader && !target.isLeader) {
    const projectIds = await repos.projects.listMemberProjectIds(targetId);
    if (projectIds.length > 0) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `人员「${target.displayName}」已是项目人员，领导不兼任项目人员`,
      );
    }
  }

  await repos.runInTx(async (tx) => {
    await tx.users.updateUser(targetId, {
      displayName: displayName ?? target.displayName,
      deptCode: deptCode ?? target.deptCode,
      industryCode: industryCode ?? target.industryCode,
      jobGrade: nextJobGrade,
      status: target.status,
      ...next,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'USER_UPDATED',
      targetType: 'SYS_USER',
      targetId,
      diffSnapshot: {
        before: {
          deptCode: target.deptCode,
          industryCode: target.industryCode,
          jobGrade: target.jobGrade ?? null,
          ...rolesSnapshot(target),
        },
        after: {
          deptCode: deptCode ?? target.deptCode,
          industryCode: industryCode ?? target.industryCode,
          jobGrade: nextJobGrade,
          ...next,
        },
      },
      clientIp: clientIp,
    });
  });

  const updated = await repos.users.findUserById(targetId);
  return updated!;
}

/** 系统管理员启用或停用账号（人员的账号与管理账号都可以）；停用时撤销其登录会话。 */
export async function setUserStatus(
  ctx: UseCaseContext,
  input: { userId: string; body: ReqBody<'setUserStatus'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const targetId = String(input.userId);
  const target = await findTarget(ctx, targetId);
  const status: UserStatus = input.body.status;
  if (targetId === actor.id && status === 'DISABLED') {
    throw new DomainError('FORBIDDEN_ROLE', '不能停用当前登录的账号');
  }
  if (status === target.status) return target;

  await repos.runInTx(async (tx) => {
    await tx.users.updateUser(targetId, {
      displayName: target.displayName,
      deptCode: target.deptCode,
      industryCode: target.industryCode,
      jobGrade: target.jobGrade ?? null,
      status,
      ...rolesSnapshot(target),
    });
    if (status === 'DISABLED') {
      await tx.auth.revokeActiveSessionsForUser(targetId);
    }
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: status === 'DISABLED' ? 'USER_DISABLED' : 'USER_ENABLED',
      targetType: 'SYS_USER',
      targetId,
      diffSnapshot: { username: target.username, before: target.status, after: status },
      clientIp: clientIp,
    });
  });

  const updated = await repos.users.findUserById(targetId);
  return updated!;
}

/** 系统管理员授权或取消人员的业务管理员角色；领导不兼任业务管理员。 */
export async function setBizAdmin(
  ctx: UseCaseContext,
  input: { userId: string; body: ReqBody<'setBizAdmin'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const targetId = String(input.userId);
  const target = await findPerson(ctx, targetId);
  const granted = input.body.granted;
  if (granted === target.isBizAdmin) return target;
  const next = { ...rolesSnapshot(target), isBizAdmin: granted };
  assertNoRoleConflict({ accountKind: 'PERSON', ...next });

  await repos.runInTx(async (tx) => {
    await tx.users.updateUser(targetId, {
      displayName: target.displayName,
      deptCode: target.deptCode,
      industryCode: target.industryCode,
      jobGrade: target.jobGrade ?? null,
      status: target.status,
      ...next,
    });
    // 能力随角色改变：撤销登录会话，下次登录按新角色生效
    await tx.auth.revokeActiveSessionsForUser(targetId);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: granted ? 'BIZ_ADMIN_GRANTED' : 'BIZ_ADMIN_REVOKED',
      targetType: 'SYS_USER',
      targetId,
      diffSnapshot: { username: target.username, before: rolesSnapshot(target), after: next },
      clientIp: clientIp,
    });
  });

  const updated = await repos.users.findUserById(targetId);
  return updated!;
}

/** 系统管理员新增管理账号：不在人员库中，没有业务角色。 */
export async function createAdminAccount(
  ctx: UseCaseContext,
  input: { body: ReqBody<'createAdminAccount'> },
) {
  const { repos, services, actor, traceId, clientIp } = ctx;
  const username = input.body.username.trim();
  const displayName = input.body.displayName.trim();
  if (input.body.initPassword.length < PASSWORD_MIN_LENGTH) {
    throw new DomainError('VALIDATION_ERROR', `初始密码至少 ${PASSWORD_MIN_LENGTH} 位`);
  }
  await assertUsernameFree(ctx, username);
  const userId = crypto.randomUUID();
  const pwdHash = await services.hashPassword(input.body.initPassword);

  await repos.runInTx(async (tx) => {
    await tx.users.createUser({
      id: userId,
      username,
      passwordHash: pwdHash,
      displayName,
      empNo: null,
      deptCode: '',
      industryCode: '',
      jobGrade: null,
      accountKind: 'ADMIN',
      isLeader: false,
      isBizAdmin: false,
      isExpert: false,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'ADMIN_ACCOUNT_CREATED',
      targetType: 'SYS_USER',
      targetId: userId,
      diffSnapshot: { username, displayName },
      clientIp: clientIp,
    });
  });

  const created = await repos.users.findUserById(userId);
  return created!;
}

/** 系统管理员修改管理账号的名称。 */
export async function updateAdminAccount(
  ctx: UseCaseContext,
  input: { userId: string; body: ReqBody<'updateAdminAccount'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const targetId = String(input.userId);
  const target = await findTarget(ctx, targetId);
  if (!isAdminAccount(target)) {
    throw new DomainError('VALIDATION_ERROR', '人员的账号由业务管理员在人员管理中维护');
  }
  const displayName = input.body.displayName.trim();

  await repos.runInTx(async (tx) => {
    await tx.users.updateUser(targetId, {
      displayName,
      deptCode: target.deptCode,
      industryCode: target.industryCode,
      jobGrade: target.jobGrade ?? null,
      status: target.status,
      ...rolesSnapshot(target),
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'ADMIN_ACCOUNT_UPDATED',
      targetType: 'SYS_USER',
      targetId,
      diffSnapshot: { username: target.username, before: target.displayName, after: displayName },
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
  const target = await findTarget(ctx, targetId);

  const pwdHash = await services.hashPassword(newPassword);
  await repos.runInTx(async (tx) => {
    await tx.users.resetUserPassword(targetId, pwdHash);
    await tx.auth.revokeActiveSessionsForUser(targetId);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'USER_PWD_RESET',
      targetType: 'SYS_USER',
      targetId,
      diffSnapshot: { username: target.username, sessionsRevoked: true },
      clientIp: clientIp,
    });
  });

  return { reset: true };
}

export { importUsers, importUsersFromExcel, type ImportUserRow } from './users-import.ts';
