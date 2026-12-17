// 研发项目：列表、详情、立项与修改、成员，以及在项目下新建检查活动。
import type * as activities from '../../packages/application/src/activities.ts';
import type * as uc from '../../packages/application/src/projects.ts';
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

export type ProjectListItem = UseCaseResult<typeof uc.listProjects>[number];
export type ProjectDetail = UseCaseResult<typeof uc.getProject>;
/** 项目本身的字段（详情里的 project）。 */
export type ProjectRecord = ProjectDetail['project'];
export type VisibilityScope = ProjectRecord['visibilityScope'];
export type ProjectActivity = ProjectDetail['activities'][number];
export type ProjectMember = ProjectDetail['members'][number];

export const listProjects = (query: QueryParams<'listProjects'> = {}, opts?: CallOptions) =>
  getJson<ProjectListItem[]>(withQuery('/projects', query), opts);

export const getProject = (projectId: string, opts?: CallOptions) =>
  getJson<ProjectDetail>(`/projects/${seg(projectId)}`, opts);

export const createProject = (body: Body<'createProject'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof uc.createProject>>('POST', '/projects', body, opts);

export const updateProject = (projectId: string, body: Body<'updateProject'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof uc.updateProject>>(
    'PATCH',
    `/projects/${seg(projectId)}`,
    body,
    opts,
  );

export const setProjectMembers = (
  projectId: string,
  body: Body<'setProjectMembers'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof uc.setProjectMembers>>(
    'PUT',
    `/projects/${seg(projectId)}/members`,
    body,
    opts,
  );

export const createActivity = (
  projectId: string,
  body: Body<'createActivity'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof activities.createActivity>>(
    'POST',
    `/projects/${seg(projectId)}/activities`,
    body,
    opts,
  );
