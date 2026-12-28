import type { ReviewKind } from '../review/types.ts';
import type { ProjectSet } from '../research/types.ts';

// 项目集与评审种类的仓储接口。环节固定为五个，定义在 research/stages.ts，不经仓储读取。

/** 项目集。 */
export interface ProjectSetRepository {
  listProjectSets(): Promise<Array<ProjectSet & { projectCount: number }>>;
  findProjectSetById(projectSetId: string): Promise<ProjectSet | undefined>;
  findProjectSetByCode(code: string): Promise<ProjectSet | undefined>;
  createProjectSet(input: {
    id: string;
    code: string;
    name: string;
    description?: string | null;
    sortOrder: number;
  }): Promise<void>;
  updateProjectSet(
    projectSetId: string,
    patch: {
      name?: string;
      description?: string | null;
      sortOrder?: number;
    },
  ): Promise<void>;
  /** 只删除没有项目使用的项目集，调用方先检查。 */
  deleteProjectSet(projectSetId: string): Promise<void>;
  /** 批量把项目移到一个项目集。 */
  setProjectsProjectSet(projectIds: string[], projectSetId: string): Promise<void>;
}

/** 评审种类词表。种类只停用不删除。 */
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
