/**
 * 人员批量导入（业务管理员）：从 .xlsx 解析出的每一行开一个人员账号。由 users.ts 转出。
 */
import crypto from 'node:crypto';
import { PASSWORD_MIN_LENGTH } from '../../domain/src/common/password.ts';
import { actorRoleOf, roleConflictOf } from '../../domain/src/common/permissions.ts';
import type { ImportUserRow } from '../../domain/src/ports/services.ts';
import type { UseCaseContext } from './context.ts';
import { assertXlsxUpload, type UploadedFile } from './uploads.ts';

export type { ImportUserRow };

/** 从上传的人员导入表（.xlsx）批量导入人员。 */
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
 * 逐行导入人员，每行一个事务；缺必填项、初始口令太短、角色冲突或账号已存在的行记入 failedRows，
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
    const roles = {
      isLeader: Boolean(r.isLeader),
      isBizAdmin: false,
      isExpert: Boolean(r.isExpert),
    };
    const conflict = roleConflictOf({ accountKind: 'PERSON', ...roles });
    if (conflict) {
      failedRows.push({ rowNo: r.rowNo, username: r.username, reason: conflict });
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
          accountKind: 'PERSON',
          ...roles,
        });
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actorRoleOf(actor),
          action: 'USER_CREATED',
          targetType: 'SYS_USER',
          targetId: uid,
          diffSnapshot: {
            source: 'BULK_IMPORT',
            username: r.username,
            ...roles,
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
