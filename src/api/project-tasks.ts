import type * as projectTasks from '../../packages/application/src/tasks.ts';
import { getJson, seg, sendJson, type Body, type CallOptions, type UseCaseResult } from './http.ts';

// 项目集的任务树：任务、元任务与材料清单。
export type ProjectSetTaskTree = UseCaseResult<typeof projectTasks.listProjectSetTasks>;
export type ProjectSetTask = ProjectSetTaskTree['tasks'][number];
export type ProjectSetMetaTask = ProjectSetTaskTree['metaTasks'][number];
export type ProjectSetMaterialList = ProjectSetTaskTree['materialLists'][number];

export const listProjectSetTasks = (projectSetId: string, opts?: CallOptions) =>
  getJson<ProjectSetTaskTree>(`/project-sets/${seg(projectSetId)}/tasks`, opts);

export const addProjectSetTask = (
  projectSetId: string,
  body: Body<'addProjectSetTask'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof projectTasks.addTask>>(
    'POST',
    `/project-sets/${seg(projectSetId)}/tasks`,
    body,
    opts,
  );

export const updateProjectSetTask = (
  projectSetId: string,
  taskId: string,
  body: Body<'updateProjectSetTask'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof projectTasks.updateTask>>(
    'PATCH',
    `/project-sets/${seg(projectSetId)}/tasks/${seg(taskId)}`,
    body,
    opts,
  );

export const discardProjectSetTask = (
  projectSetId: string,
  taskId: string,
  body: Body<'discardProjectSetTask'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof projectTasks.discardTask>>(
    'POST',
    `/project-sets/${seg(projectSetId)}/tasks/${seg(taskId)}/discard`,
    body,
    opts,
  );
