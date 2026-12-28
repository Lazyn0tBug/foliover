// 目录类数据：五个环节、评审种类、项目集。
import type * as projectSets from '../../packages/application/src/project-sets.ts';
import type * as kinds from '../../packages/application/src/review-kinds.ts';
import type * as stages from '../../packages/application/src/stages.ts';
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

export type StageList = UseCaseResult<typeof stages.listStages>;
export type Stage = StageList['stages'][number];
/** 选择环节的下拉框只用到这几项（环节列表与项目详情里的环节都满足）。 */
export type StageOption = Pick<Stage, 'stageCode' | 'name' | 'sortOrder'>;
export type ReviewKindList = UseCaseResult<typeof kinds.listReviewKinds>;
export type ReviewKind = ReviewKindList['kinds'][number];
export type ProjectSetList = UseCaseResult<typeof projectSets.listProjectSets>;
export type ProjectSet = ProjectSetList['projectSets'][number];

// ---- 五个环节（固定） ----
export const listStages = (opts?: CallOptions) => getJson<StageList>('/stages', opts);

// ---- 评审种类 ----
export const listReviewKinds = (query: QueryParams<'includeInactive'> = {}, opts?: CallOptions) =>
  getJson<ReviewKindList>(withQuery('/review-kinds', query), opts);

export const replaceReviewKinds = (body: Body<'replaceReviewKinds'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof kinds.replaceReviewKinds>>('PUT', '/review-kinds', body, opts);

// ---- 项目集 ----
export const listProjectSets = (opts?: CallOptions) =>
  getJson<ProjectSetList>('/project-sets', opts);

export const createProjectSet = (body: Body<'createProjectSet'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof projectSets.createProjectSet>>('POST', '/project-sets', body, opts);

export const updateProjectSet = (
  projectSetId: string,
  body: Body<'updateProjectSet'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof projectSets.updateProjectSet>>(
    'PATCH',
    `/project-sets/${seg(projectSetId)}`,
    body,
    opts,
  );

export const deleteProjectSet = (projectSetId: string, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof projectSets.deleteProjectSet>>(
    'DELETE',
    `/project-sets/${seg(projectSetId)}`,
    undefined,
    opts,
  );

/** 把一批项目设到某个项目集（或清空项目集）。 */
export const setProjectsProjectSet = (body: Body<'setProjectsProjectSet'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof projectSets.setProjectsProjectSet>>(
    'PUT',
    '/projects/project-set',
    body,
    opts,
  );
