// 模板与目录：任务模板、元任务模板、评审模型、材料名录与材料集。
import type * as materialCatalog from '../../packages/application/src/material-catalog.ts';
import type * as metaTaskTemplates from '../../packages/application/src/meta-task-templates.ts';
import type * as reviewModels from '../../packages/application/src/review-models.ts';
import type * as taskTemplates from '../../packages/application/src/task-templates.ts';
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

export type ReviewModelList = UseCaseResult<typeof reviewModels.listReviewModels>;
export type ReviewModel = ReviewModelList['reviewModels'][number];

export type TaskTemplateList = UseCaseResult<typeof taskTemplates.listTaskTemplates>;
export type TaskTemplate = TaskTemplateList['taskTemplates'][number];

// ---- 任务模板 ----
export const listTaskTemplates = (opts?: CallOptions) =>
  getJson<TaskTemplateList>('/task-templates', opts);

export const createTaskTemplate = (body: Body<'createTaskTemplate'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof taskTemplates.createTaskTemplate>>(
    'POST',
    '/task-templates',
    body,
    opts,
  );

export const updateTaskTemplate = (
  templateCode: string,
  body: Body<'updateTaskTemplate'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof taskTemplates.updateTaskTemplate>>(
    'PATCH',
    `/task-templates/${seg(templateCode)}`,
    body,
    opts,
  );

export type MetaTaskTemplateList = UseCaseResult<typeof metaTaskTemplates.listMetaTaskTemplates>;
export type CommonFlowList = UseCaseResult<typeof metaTaskTemplates.listCommonFlows>;
export type CommonFlow = CommonFlowList['commonFlows'][number];
export type MetaTaskTemplate = MetaTaskTemplateList['metaTaskTemplates'][number];

// ---- 元任务模板 ----
export const listMetaTaskTemplates = (opts?: CallOptions) =>
  getJson<MetaTaskTemplateList>('/meta-task-templates', opts);

export const createMetaTaskTemplate = (body: Body<'createMetaTaskTemplate'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof metaTaskTemplates.createMetaTaskTemplate>>(
    'POST',
    '/meta-task-templates',
    body,
    opts,
  );

export const updateMetaTaskTemplate = (
  metaTaskCode: string,
  body: Body<'updateMetaTaskTemplate'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof metaTaskTemplates.updateMetaTaskTemplate>>(
    'PATCH',
    `/meta-task-templates/${seg(metaTaskCode)}`,
    body,
    opts,
  );

// ---- 通用流程（评审） ----
export const listCommonFlows = (opts?: CallOptions) =>
  getJson<CommonFlowList>('/common-flows', opts);

export const updateCommonFlow = (
  taskKind: string,
  body: Body<'updateCommonFlow'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof metaTaskTemplates.updateCommonFlow>>(
    'PUT',
    `/common-flows/${seg(taskKind)}`,
    body,
    opts,
  );

// ---- 评审模型 ----
export const listReviewModels = (query: QueryParams<'includeInactive'> = {}, opts?: CallOptions) =>
  getJson<ReviewModelList>(withQuery('/review-models', query), opts);

export const createReviewModel = (body: Body<'createReviewModel'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof reviewModels.createReviewModel>>(
    'POST',
    '/review-models',
    body,
    opts,
  );

export const updateReviewModel = (
  reviewModelId: string,
  body: Body<'updateReviewModel'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof reviewModels.updateReviewModel>>(
    'PATCH',
    `/review-models/${seg(reviewModelId)}`,
    body,
    opts,
  );

export type MaterialKindList = UseCaseResult<typeof materialCatalog.listMaterialKinds>;
export type MaterialKind = MaterialKindList['materialKinds'][number];
export type MaterialSetList = UseCaseResult<typeof materialCatalog.listMaterialSets>;
export type MaterialSet = MaterialSetList['materialSets'][number];

// ---- 材料名录 ----
export const listMaterialKinds = (opts?: CallOptions) =>
  getJson<MaterialKindList>('/material-kinds', opts);

export const createMaterialKind = (body: Body<'createMaterialKind'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof materialCatalog.createMaterialKind>>(
    'POST',
    '/material-kinds',
    body,
    opts,
  );

export const updateMaterialKind = (
  materialKindCode: string,
  body: Body<'updateMaterialKind'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof materialCatalog.updateMaterialKind>>(
    'PATCH',
    `/material-kinds/${seg(materialKindCode)}`,
    body,
    opts,
  );

// ---- 材料集 ----
export const listMaterialSets = (opts?: CallOptions) =>
  getJson<MaterialSetList>('/material-sets', opts);

export const createMaterialSet = (body: Body<'createMaterialSet'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof materialCatalog.createMaterialSet>>(
    'POST',
    '/material-sets',
    body,
    opts,
  );

export const updateMaterialSet = (
  materialSetCode: string,
  body: Body<'updateMaterialSet'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof materialCatalog.updateMaterialSet>>(
    'PATCH',
    `/material-sets/${seg(materialSetCode)}`,
    body,
    opts,
  );
