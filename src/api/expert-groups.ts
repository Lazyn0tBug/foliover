// 专家组：列表、新增与修改（成员、名称、启用/停用）。
import type * as uc from '../../packages/application/src/expert-groups.ts';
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

export type ExpertGroupList = UseCaseResult<typeof uc.listExpertGroups>;
export type ExpertGroupRow = ExpertGroupList['expertGroups'][number];

export const listExpertGroups = (query: QueryParams<'includeInactive'> = {}, opts?: CallOptions) =>
  getJson<ExpertGroupList>(withQuery('/expert-groups', query), opts);

export const createExpertGroup = (body: Body<'createExpertGroup'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof uc.createExpertGroup>>('POST', '/expert-groups', body, opts);

export const updateExpertGroup = (
  groupId: string,
  body: Body<'updateExpertGroup'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof uc.updateExpertGroup>>(
    'PATCH',
    `/expert-groups/${seg(groupId)}`,
    body,
    opts,
  );
