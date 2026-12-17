import type { HybridRubricSchemaDTO } from '../../../rubric-core/src/hybrid-types.ts';
import type {
  RubricRecord,
  RubricSourceType,
  RubricVersionSummary,
} from '../activities/review/types.ts';

// 评分模型版本的仓储接口。

/**
 * v7.3：评分模型一行一个版本，只有内容、版本号与是否完成。
 * 版本号在同一编码下由库内取「最大版本号 + 1」写入，(code, version) 唯一约束兜底。
 */
export interface RubricRepository {
  /** 全部版本（不含内容），按编码、版本号降序；keyword 过滤名称或编码 */
  listRubricVersions(filter: { keyword?: string; code?: string }): Promise<RubricVersionSummary[]>;
  findRubricById(rubricId: string): Promise<RubricRecord | undefined>;
  /** 编码下最新的完成版本 */
  findLatestCompletedRubric(code: string): Promise<RubricRecord | undefined>;
  /** 新建一个编辑中的版本，返回分到的版本号 */
  createRubricVersion(input: {
    id: string;
    code: string;
    name: string;
    sourceType: RubricSourceType;
    sourceMetaJson: Record<string, unknown>;
    schemaJson: HybridRubricSchemaDTO;
    sopMarkdown: string;
    createdBy: string;
  }): Promise<number>;
  /**
   * 原地修改编辑中的版本（已完成时 409 VERSION_CONFLICT）。
   * v7.4：不再用修订号；同一时间只有持有评审修改锁的人能改。
   */
  updateRubricContent(
    rubricId: string,
    patch: {
      name: string;
      schemaJson: HybridRubricSchemaDTO;
      sopMarkdown: string;
      sourceMetaJson?: Record<string, unknown>;
    },
  ): Promise<void>;
  /** 标为完成（已完成的不变），返回是否本次标记 */
  markRubricCompleted(rubricId: string): Promise<boolean>;
  /** 被评审、评审项规则或执行节点引用的次数 */
  countRubricUsage(rubricId: string): Promise<number>;
  deleteRubric(rubricId: string): Promise<void>;
}
