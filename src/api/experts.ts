// 专家库：人员的专家资格。
import type * as uc from '../../packages/application/src/expert-pool.ts';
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

export type ExpertListItem = UseCaseResult<typeof uc.listExperts>[number];

export const listExperts = (query: QueryParams<'listExperts'> = {}, opts?: CallOptions) =>
  getJson<ExpertListItem[]>(withQuery('/experts', query), opts);

export const setExpertProfile = (userId: string, body: Body<'setExpert'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof uc.setExpertProfile>>('PUT', `/experts/${seg(userId)}`, body, opts);
