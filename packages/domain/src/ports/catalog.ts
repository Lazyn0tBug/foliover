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

/** 评审种类：评审类的任务模板，只读；维护在任务模板（ports/templates.ts）。 */
export interface ReviewKindRepository {
  listReviewKinds(includeInactive: boolean): Promise<ReviewKind[]>;
  findReviewKind(kindCode: string): Promise<ReviewKind | undefined>;
}
