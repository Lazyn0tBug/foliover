import type { UserRecord } from '../../packages/domain/src/common/types.ts';
import {
  can,
  isAdminAccount,
  type RoleFacts,
} from '../../packages/domain/src/common/permissions.ts';

export { can, isScoreBlind } from '../../packages/domain/src/common/permissions.ts';

/**
 * 登录者：`/auth/me` 返回的账号信息里，前端用到的字段。
 * 页面一律经 `useCurrentUser()`（session.tsx）取得，不再由 App 层层往下传。
 */
export type CurrentUser = Pick<
  UserRecord,
  | 'id'
  | 'username'
  | 'displayName'
  | 'deptCode'
  | 'industryCode'
  | 'accountKind'
  | 'isLeader'
  | 'isBizAdmin'
  | 'isExpert'
  | 'mustChangePwd'
>;

/*
 * 页面按「能做什么」判断，不按「是什么角色」判断：
 * - 管理类按钮与入口用 can(user, 能力)，能力与角色的对应只在 packages/domain/src/common/permissions.ts；
 * - 要不要遮盖分数与专家意见用 isScoreBlind(user)。
 * 这只决定界面显示哪些入口与按钮；真正的权限由服务端按同一份能力表校验。
 */

/** 能进评分模型页：业务管理员，或被登记为专家的用户（看模型说明） */
export function canOpenRubrics(user: RoleFacts): boolean {
  return can(user, 'RUBRIC_MANAGE') || user.isExpert;
}

/** 系统运维账号（无业务待办与项目评审视角，默认落到系统管理） */
export function isSystemOpsAccount(user: RoleFacts): boolean {
  return isAdminAccount(user);
}

/** 只读决策视角（领导角色且非业务管理员：顶栏显示「只读」，默认落到决策中心） */
export function isReadOnlyViewer(user: RoleFacts): boolean {
  return user.isLeader && !user.isBizAdmin;
}

/** 登录后与点击品牌 Logo 的默认入口 */
export function homePathFor(user: RoleFacts): string {
  if (isSystemOpsAccount(user)) return '/admin';
  if (isReadOnlyViewer(user)) return '/dashboard';
  return '/';
}
