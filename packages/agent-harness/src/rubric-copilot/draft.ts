import type { ScoringMethodType, HybridRubricSchemaDTO } from '../../../rubric-core/src/index.ts';
import type { HarnessContext } from '../contracts.ts';

/** AI 编译助手的草稿：评分模型、SOP 说明、逐项推断说明与提示；工具读写它，结果校验后返回。 */
export interface AiInferenceEntry {
  itemId: string;
  title: string;
  /** 推断出的计分方式（主观计分 / 主观通过 / 主观意见 / 客观） */
  inferredType: ScoringMethodType;
  inferredRule: string;
  reason: string;
}

export interface HybridCopilotDraftPayload {
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
  aiInferences: AiInferenceEntry[];
  warnings: string[];
}

export function getDraft(ctx: HarnessContext): HybridCopilotDraftPayload {
  return ctx.draftState as unknown as HybridCopilotDraftPayload;
}
