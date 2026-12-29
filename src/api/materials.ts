// 项目材料：资料的列表、提供（文件或链接）、清理与下载。
import type * as uc from '../../packages/application/src/materials.ts';
import {
  getJson,
  seg,
  sendForm,
  sendJson,
  type Body,
  type CallOptions,
  type UseCaseResult,
} from './http.ts';

export type ProjectMaterials = UseCaseResult<typeof uc.listProjectMaterials>;
export type MaterialGroup = ProjectMaterials['groups'][number];
export type MaterialCopy = MaterialGroup['copies'][number];
export type MaterialVersion = MaterialCopy['latest'];

export const listProjectMaterials = (projectId: string, opts?: CallOptions) =>
  getJson<ProjectMaterials>(`/projects/${seg(projectId)}/materials`, opts);

/** 提供资料：表单字段 materialKindCode、form、title、url、note、seriesId，文件放在 file。 */
export const provideMaterial = (projectId: string, form: FormData) =>
  sendForm<ProjectMaterials>(`/projects/${seg(projectId)}/materials`, form);

export const removeMaterial = (
  projectId: string,
  materialId: string,
  body: Body<'removeMaterial'>,
  opts?: CallOptions,
) =>
  sendJson<ProjectMaterials>(
    'POST',
    `/projects/${seg(projectId)}/materials/${seg(materialId)}/remove`,
    body,
    opts,
  );

/** 下载路径（/api/v1 之后），交给 DownloadButton */
export const materialFilePath = (projectId: string, materialId: string) =>
  `/projects/${seg(projectId)}/materials/${seg(materialId)}/file`;
