import type { ReviewModel, ReviewModelFields } from '../review/review-models.ts';

// 模板与目录的仓储接口（DOC-02 §8.1）：评审模型。
// 模板只影响之后新建的任务与评审，已建的项目集、评审各自持有复制的内容。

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
