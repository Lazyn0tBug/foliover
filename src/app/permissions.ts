import type { UserRecord } from '../../packages/domain/src/common/types.ts';
import { can } from '../../packages/domain/src/common/permissions.ts';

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
  | 'isExpert'
  | 'platformRole'
  | 'mustChangePwd'
>;

export interface RoleFlags {
  /** 业务管理员：项目、评审、评分模型、目录与专家库的维护 */
  isBizAdmin: boolean;
  /** 系统管理员：账号、模型、参数与运维；看不到评分明细 */
  isSysAdmin: boolean;
}

/**
 * 平台角色的判断只写在这里，页面不再各自比较 `platformRole` 字符串。
 * 这只决定界面显示哪些入口与按钮；真正的权限由服务端按能力校验
 * （能力与角色的对应见 packages/domain/src/common/permissions.ts，新代码请直接用 can）。
 */
export function roleFlags(user: Pick<CurrentUser, 'platformRole'>): RoleFlags {
  return {
    isBizAdmin: user.platformRole === 'BIZ_ADMIN',
    isSysAdmin: user.platformRole === 'SYS_ADMIN',
  };
}

/** 能进评分模型页：业务管理员，或被登记为专家的用户（看模型说明） */
export function canOpenRubrics(user: Pick<CurrentUser, 'platformRole' | 'isExpert'>): boolean {
  return can(user, 'RUBRIC_MANAGE') || user.isExpert;
}
