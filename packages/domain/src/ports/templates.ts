import type { MaterialKind, MaterialKindFields } from '../materials/material-kinds.ts';
import type { MaterialSet, MaterialSetFields } from '../materials/material-sets.ts';
import type { ReviewModel, ReviewModelFields } from '../review/review-models.ts';
import type {
  CommonFlow,
  CommonFlowKind,
  MetaTaskTemplate,
  MetaTaskTemplateFields,
  PresetMetaTask,
} from '../tasks/meta-task-templates.ts';
import type { TaskTemplate, TaskTemplateFields } from '../tasks/task-templates.ts';

// 模板与目录的仓储接口（DOC-02 §8.1）：任务模板、元任务模板、评审模型、材料名录与材料集。
// 模板只影响之后新建的任务与评审，已建的项目集、评审各自持有复制的内容。

/** 任务模板。以编码为标识，编码建立后不改；只停用、不删除。 */
export interface TaskTemplateRepository {
  /** 全部模板（含停用的），顺序不定；按树排列用 sortTemplateTree */
  listTaskTemplates(): Promise<TaskTemplate[]>;
  findTaskTemplate(code: string): Promise<TaskTemplate | undefined>;
  createTaskTemplate(input: { code: string; actorId: string } & TaskTemplateFields): Promise<void>;
  updateTaskTemplate(code: string, fields: TaskTemplateFields, actorId: string): Promise<void>;
}

/** 元任务模板。以编码为标识，编码建立后不改；只停用、不删除。 */
export interface MetaTaskTemplateRepository {
  /** 全部元任务模板（含停用的），按次序、编码排好 */
  listMetaTaskTemplates(): Promise<MetaTaskTemplate[]>;
  findMetaTaskTemplate(code: string): Promise<MetaTaskTemplate | undefined>;
  createMetaTaskTemplate(
    input: { code: string; actorId: string } & MetaTaskTemplateFields,
  ): Promise<void>;
  updateMetaTaskTemplate(
    code: string,
    fields: MetaTaskTemplateFields,
    actorId: string,
  ): Promise<void>;
}

/** 通用流程：一类任务共用的预设元任务（目前为评审），随迁移写入，只能修改。 */
export interface CommonFlowRepository {
  listCommonFlows(): Promise<CommonFlow[]>;
  saveCommonFlow(
    taskKind: CommonFlowKind,
    presetMetaTasks: PresetMetaTask[],
    actorId: string,
  ): Promise<void>;
}

/** 材料名录（共享目录）。以编码为标识，编码建立后不改；只停用、不删除。 */
export interface MaterialKindRepository {
  /** 全部材料（含停用的），按次序、编码排好 */
  listMaterialKinds(): Promise<MaterialKind[]>;
  findMaterialKind(code: string): Promise<MaterialKind | undefined>;
  createMaterialKind(input: { code: string; actorId: string } & MaterialKindFields): Promise<void>;
  updateMaterialKind(code: string, fields: MaterialKindFields, actorId: string): Promise<void>;
}

/** 材料集（模板）。以编码为标识，编码建立后不改；只停用、不删除；条目随材料集整份保存。 */
export interface MaterialSetRepository {
  /** 全部材料集（含停用的），按次序、编码排好，带条目 */
  listMaterialSets(): Promise<MaterialSet[]>;
  findMaterialSet(code: string): Promise<MaterialSet | undefined>;
  createMaterialSet(input: { code: string; actorId: string } & MaterialSetFields): Promise<void>;
  updateMaterialSet(code: string, fields: MaterialSetFields, actorId: string): Promise<void>;
}

/** 评审模型。只停用、不删除；编码由系统写入。 */
export interface ReviewModelRepository {
  listReviewModels(includeInactive: boolean): Promise<ReviewModel[]>;
  findReviewModelById(id: string): Promise<ReviewModel | undefined>;
  /** 全部编码，用于生成下一个编码 */
  listReviewModelCodes(): Promise<string[]>;
  createReviewModel(
    input: { id: string; code: string; actorId: string } & ReviewModelFields,
  ): Promise<void>;
  updateReviewModel(id: string, fields: ReviewModelFields, actorId: string): Promise<void>;
}
