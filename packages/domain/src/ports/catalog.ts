import type { ReviewKind } from '../activities/review/types.ts';
import type { ProjectBatch, SkeletonStageDefinition } from '../skeleton/types.ts';

// 研发阶段目录、项目批次与评审种类的仓储接口。

export interface StageCatalogRepository {
  listStageDefinitions(includeInactive: boolean): Promise<SkeletonStageDefinition[]>;
  listUsedStageCodes(): Promise<string[]>;
  replaceStageDefinitions(params: {
    stages: Array<Omit<SkeletonStageDefinition, 'revision'>>;
    nextRevision: number;
    actorId: string;
  }): Promise<void>;
}

/** v6：项目批次（项目属性的可选值表）。 */
export interface ProjectBatchRepository {
  listBatches(): Promise<Array<ProjectBatch & { projectCount: number }>>;
  findBatchById(batchId: string): Promise<ProjectBatch | undefined>;
  findBatchByCode(batchCode: string): Promise<ProjectBatch | undefined>;
  createBatch(input: {
    id: string;
    batchCode: string;
    name: string;
    description?: string | null;
    sortOrder: number;
  }): Promise<void>;
  updateBatch(
    batchId: string,
    patch: {
      name?: string;
      description?: string | null;
      sortOrder?: number;
    },
  ): Promise<void>;
  /** 只删除没有项目使用的批次，调用方先检查。 */
  deleteBatch(batchId: string): Promise<void>;
  /** 批量设置项目的批次；batchId 为 null 表示清除。 */
  setProjectsBatch(projectIds: string[], batchId: string | null): Promise<void>;
}

/** v6：评审种类词表。种类只停用不删除。 */
export interface ReviewKindRepository {
  listReviewKinds(includeInactive: boolean): Promise<ReviewKind[]>;
  findReviewKind(kindCode: string): Promise<ReviewKind | undefined>;
  /** 整表替换：先全部置为停用，再按提交内容写入（新增或更新）。 */
  replaceReviewKinds(params: {
    kinds: Array<Omit<ReviewKind, 'revision'>>;
    nextRevision: number;
    actorId: string;
  }): Promise<void>;
}
