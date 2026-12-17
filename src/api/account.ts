// 登录、退出、当前登录者、修改密码与字典（部门、行业）。
import type * as uc from '../../packages/application/src/account.ts';
import type * as auth from '../../packages/application/src/auth.ts';
import {
  type Body,
  type CallOptions,
  type QueryParams,
  type UseCaseResult,
  getJson,
  seg,
  sendJson,
  withQuery,
} from './http.ts';

/**
 * 登录响应在路由里拼装（apps/api/src/routes-auth-admin.ts）：用例给的令牌改名 sessionToken，
 * 其余原样；改那里时同步改这里。
 */
export type LoginResult = Omit<UseCaseResult<typeof auth.login>, 'rawToken'> & {
  sessionToken: string;
};
export type Me = UseCaseResult<typeof uc.getCurrentUser>;
export type DictItem = UseCaseResult<typeof uc.listDictItems>[number];
export type DictType = 'DEPT' | 'INDUSTRY';

export const login = (body: Body<'login'>, opts?: CallOptions) =>
  sendJson<LoginResult>('POST', '/auth/login', body, opts);

export const logout = (opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof auth.logout>>('POST', '/auth/logout', undefined, opts);

export const getMe = (opts?: CallOptions) => getJson<Me>('/auth/me', opts);

export const changePassword = (body: Body<'changePassword'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof uc.changePassword>>('POST', '/auth/change-password', body, opts);

/** 字典项（DEPT 部门、INDUSTRY 行业）；默认只取启用的。 */
export const listDictItems = (
  dictType: DictType,
  query: QueryParams<'includeInactive'> = {},
  opts?: CallOptions,
) => getJson<DictItem[]>(withQuery(`/dicts/${seg(dictType)}`, query), opts);
