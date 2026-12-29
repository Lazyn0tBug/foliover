import type * as projectTasks from '../../packages/application/src/tasks.ts';
import type * as progress from '../../packages/application/src/task-progress.ts';
import type * as todos from '../../packages/application/src/task-todos.ts';
import type * as lists from '../../packages/application/src/material-lists.ts';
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

// ---- 任务按项目拆分后的执行：元任务的调整与完成、任务项、我的待办 ----
export type TaskSummary = ProjectSetTaskTree['summaries'][string];
export type TaskItemRow = ProjectSetTaskTree['taskItems'][number];
export type MetaTaskProgressRow = ProjectSetTaskTree['progress'][number];
export type TaskTodoGroup = UseCaseResult<typeof todos.listMyTaskTodos>[number];
/** 已发布清单的齐缺：任务 → 项目 → 缺的必需材料 */
export type MaterialGaps = ProjectSetTaskTree['materialGaps'];
export type MissingMaterial = MaterialGaps[string][string][number];

const taskPath = (projectSetId: string, taskId: string) =>
  `/project-sets/${seg(projectSetId)}/tasks/${seg(taskId)}`;

export const addMetaTask = (
  projectSetId: string,
  taskId: string,
  body: Body<'addMetaTask'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof progress.addMetaTask>>(
    'POST',
    `${taskPath(projectSetId, taskId)}/meta-tasks`,
    body,
    opts,
  );

export const updateMetaTask = (
  projectSetId: string,
  taskId: string,
  metaTaskId: string,
  body: Body<'updateMetaTask'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof progress.updateMetaTask>>(
    'PATCH',
    `${taskPath(projectSetId, taskId)}/meta-tasks/${seg(metaTaskId)}`,
    body,
    opts,
  );

export const deleteMetaTask = (
  projectSetId: string,
  taskId: string,
  metaTaskId: string,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof progress.deleteMetaTask>>(
    'DELETE',
    `${taskPath(projectSetId, taskId)}/meta-tasks/${seg(metaTaskId)}`,
    undefined,
    opts,
  );

export const completeMetaTask = (
  projectSetId: string,
  taskId: string,
  metaTaskId: string,
  body: Body<'completeMetaTask'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof progress.completeMetaTask>>(
    'POST',
    `${taskPath(projectSetId, taskId)}/meta-tasks/${seg(metaTaskId)}/complete`,
    body,
    opts,
  );

export const undoMetaTask = (
  projectSetId: string,
  taskId: string,
  metaTaskId: string,
  body: Body<'undoMetaTask'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof progress.undoMetaTask>>(
    'POST',
    `${taskPath(projectSetId, taskId)}/meta-tasks/${seg(metaTaskId)}/undo`,
    body,
    opts,
  );

/** 任务项：标记完成、撤回、移出、放回 */
export const taskItemAction = (
  projectSetId: string,
  taskId: string,
  projectId: string,
  action: 'complete' | 'undo' | 'remove' | 'restore',
  body: { reason?: string } = {},
  opts?: CallOptions,
) =>
  sendJson<{ completed?: boolean; undone?: boolean; removed?: boolean; restored?: boolean }>(
    'POST',
    `${taskPath(projectSetId, taskId)}/projects/${seg(projectId)}/${action}`,
    body,
    opts,
  );

export const listMyTaskTodos = (opts?: CallOptions) =>
  getJson<TaskTodoGroup[]>('/todos/tasks', opts);

/** 整体保存材料清单的条目（业务管理员）；已发布的立即生效 */
export const updateMaterialList = (
  projectSetId: string,
  taskId: string,
  body: Body<'updateMaterialList'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof lists.updateMaterialList>>(
    'PUT',
    `${taskPath(projectSetId, taskId)}/material-list`,
    body,
    opts,
  );

/** 直接发布材料清单：只用于没有「发布材料清单」元任务的任务 */
export const publishMaterialList = (projectSetId: string, taskId: string, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof lists.publishMaterialList>>(
    'POST',
    `${taskPath(projectSetId, taskId)}/material-list/publish`,
    {},
    opts,
  );
