import type { HybridRubricSchemaDTO } from '../../../rubric-core/src/hybrid-types.ts';
import type {
  RubricBaseline,
  RubricBaselineSummary,
  RubricModel,
  RubricSourceType,
} from '../activities/review/types.ts';

// 评分模型与基线的仓储接口。

/** 新建基线时的内容。 */
export interface RubricBaselineContent {
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
  sourceType: RubricSourceType;
  sourceMetaJson: Record<string, unknown>;
}

/**
 * 评分模型一行一个（编码、名称、绑定的评审）；内容在基线里：
 * 每个评分模型一份初始基线，每个评审一份评审基线。
 * 修改基线以修订号为准（updateBaselineContent 比对后加一），确认记下当时的修订号。
 */
export interface RubricRepository {
  /** 全部评分模型，按编码排序；keyword 过滤名称或编码 */
  listRubricModels(filter: { keyword?: string }): Promise<RubricModel[]>;
  findRubricModel(rubricId: string): Promise<RubricModel | undefined>;
  /** 锁住评分模型行（PG FOR UPDATE；SQLite 写事务本身串行） */
  findRubricModelForUpdate(rubricId: string): Promise<RubricModel | undefined>;
  findBaselineById(baselineId: string): Promise<RubricBaseline | undefined>;
  findInitialBaseline(rubricId: string): Promise<RubricBaseline | undefined>;
  findReviewBaseline(reviewId: string): Promise<RubricBaseline | undefined>;
  /** 多个评审的评审基线概要（评审列表、评审详情用） */
  listReviewBaselineSummaries(reviewIds: readonly string[]): Promise<RubricBaselineSummary[]>;
  /** 一组评分模型的全部基线概要（目录用） */
  listBaselineSummariesByRubricIds(rubricIds: readonly string[]): Promise<RubricBaselineSummary[]>;
  /** 可选用的基线：全部初始基线与已冻结的评审基线（不含临时基线） */
  listSelectableBaselines(): Promise<RubricBaselineSummary[]>;
  createRubricModel(input: {
    id: string;
    code: string;
    name: string;
    boundReviewId?: string | null;
    createdBy: string;
  }): Promise<void>;
  renameRubricModel(rubricId: string, name: string): Promise<void>;
  setBoundReview(rubricId: string, reviewId: string | null): Promise<void>;
  /** 解除绑定在某评审上的评分模型，返回被解除的评分模型 ID */
  unbindReview(reviewId: string): Promise<string[]>;
  /** 绑定在某评审上的评分模型 */
  findModelBoundToReview(reviewId: string): Promise<RubricModel | undefined>;
  createBaseline(
    input: RubricBaselineContent & {
      id: string;
      rubricId: string;
      kind: RubricBaseline['kind'];
      reviewId: string | null;
      copiedFromBaselineId: string | null;
      createdBy: string;
    },
  ): Promise<void>;
  /**
   * 修改基线内容：修订号须等于 expectedRevision（否则 409 VERSION_CONFLICT），成功后加一并返回新修订号。
   * 已冻结的基线不能改（409 REVIEW_RUBRIC_LOCKED）。
   * rubricId 给出时同时改为指向该评分模型（改选、导入时用）。
   */
  updateBaselineContent(
    baselineId: string,
    expectedRevision: number,
    patch: RubricBaselineContent & { rubricId?: string; copiedFromBaselineId?: string | null },
  ): Promise<number>;
  /** 记下确认：修订号须等于当前修订号（否则 409 VERSION_CONFLICT） */
  confirmBaseline(baselineId: string, revision: number, confirmedBy: string): Promise<void>;
  /** 冻结评审基线（已冻结的不变），返回是否本次冻结 */
  freezeBaseline(baselineId: string): Promise<boolean>;
  /** 评分模型的评审基线数 */
  countReviewBaselines(rubricId: string): Promise<number>;
  /** 引用某基线的评审项规则与执行节点数 */
  countBaselineReferences(baselineId: string): Promise<number>;
  /** 删除评分模型（初始基线级联删除） */
  deleteRubricModel(rubricId: string): Promise<void>;
}
