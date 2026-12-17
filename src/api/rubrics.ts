// 评分模型目录：列表（含各版本）、详情、试算与删除。
import type * as uc from '../../packages/application/src/rubrics.ts';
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

export type RubricPage = UseCaseResult<typeof uc.listRubrics>;
export type RubricModel = RubricPage['items'][number];
export type RubricDetail = UseCaseResult<typeof uc.getRubric>;
export type RubricSimulation = UseCaseResult<typeof uc.simulateRubric>;

export const listRubrics = (query: QueryParams<'listRubrics'> = {}, opts?: CallOptions) =>
  getJson<RubricPage>(withQuery('/rubrics', query), opts);

export const getRubric = (rubricId: string, opts?: CallOptions) =>
  getJson<RubricDetail>(`/rubrics/${seg(rubricId)}`, opts);

export const simulateRubric = (
  rubricId: string,
  body: Body<'simulateRubric'>,
  opts?: CallOptions,
) => sendJson<RubricSimulation>('POST', `/rubrics/${seg(rubricId)}/simulate`, body, opts);

export const deleteRubric = (rubricId: string, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof uc.deleteRubric>>(
    'DELETE',
    `/rubrics/${seg(rubricId)}`,
    undefined,
    opts,
  );
