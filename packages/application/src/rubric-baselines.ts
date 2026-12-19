/**
 * 评分模型基线的共用部分：编码生成、基线视图、复制基线到评审、确认同步。
 * 评审里的操作在 review-rubric.ts，评分模型页的操作在 rubrics.ts。
 */
import crypto from 'node:crypto';
import {
  isBaselineConfirmed,
  listFormulaErrors,
  retryPolicyOfRubric,
} from '../../domain/src/activities/review/rubric-model.ts';
import type { Review, RubricBaseline } from '../../domain/src/activities/review/types.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import { recomputeExecutionObjective } from './objective.ts';

/** 新评分模型的编码：前缀 + 时间 + 随机四位，与人工编码不会重复。 */
export function newRubricCode(prefix: 'RUBRIC' | 'RUBRIC_XL'): string {
  return `${prefix}_${Date.now().toString(36).toUpperCase()}${crypto
    .randomUUID()
    .slice(0, 4)
    .toUpperCase()}`;
}

/** 基线的确认情况：current 表示确认的就是当前修订号的内容。 */
export function confirmationOf(baseline: RubricBaseline) {
  return {
    confirmedBy: baseline.confirmedBy,
    confirmedAt: baseline.confirmedAt,
    confirmedRevision: baseline.confirmedRevision,
    current: isBaselineConfirmed(baseline),
  };
}

/** 一份基线的完整视图（GET /rubric-baselines/{id}、评分模型详情与评审的基线共用）。 */
export function baselineView(baseline: RubricBaseline) {
  return {
    baselineId: baseline.id,
    rubricId: baseline.rubricId,
    code: baseline.code,
    name: baseline.name,
    kind: baseline.kind,
    reviewId: baseline.reviewId,
    frozen: !!baseline.frozenAt,
    frozenAt: baseline.frozenAt,
    revision: baseline.revision,
    schemaJson: baseline.schemaJson,
    sopMarkdown: baseline.sopMarkdown,
    sourceType: baseline.sourceType,
    sourceMetaJson: baseline.sourceMetaJson,
    copiedFromBaselineId: baseline.copiedFromBaselineId,
    confirmation: confirmationOf(baseline),
    formulaErrors: listFormulaErrors(baseline.schemaJson),
    updatedAt: baseline.updatedAt,
  };
}

export type BaselineView = ReturnType<typeof baselineView>;

export async function loadBaseline(
  repos: Pick<RepositoryBundle, 'rubrics'>,
  baselineId: string,
): Promise<RubricBaseline> {
  const baseline = await repos.rubrics.findBaselineById(baselineId);
  if (!baseline) throw new DomainError('NOT_FOUND', '未找到评分模型基线');
  return baseline;
}

/**
 * 把一份基线的内容复制为评审的临时基线：评审还没有基线时新建，已有则覆盖（修订号加一，确认随之失效）。
 * 调用方已锁住评审并检查评审仍在筹备中。返回评审基线。
 */
export async function copyIntoReviewBaseline(
  tx: RepositoryBundle,
  review: Pick<Review, 'id'>,
  source: RubricBaseline,
  actorId: string,
  sourceType: RubricBaseline['sourceType'] = 'CLONE',
): Promise<RubricBaseline> {
  const content = {
    schemaJson: structuredClone(source.schemaJson),
    sopMarkdown: source.sopMarkdown,
    sourceType,
    // 保留来源的说明（如 Excel 导入的 AI 推断），再记下复制来源
    sourceMetaJson: {
      ...source.sourceMetaJson,
      copiedFromBaselineId: source.id,
      copiedFromKind: source.kind,
    },
  };
  const existing = await tx.rubrics.findReviewBaseline(review.id);
  if (existing) {
    await tx.rubrics.updateBaselineContent(existing.id, existing.revision, {
      ...content,
      rubricId: source.rubricId,
      copiedFromBaselineId: source.id,
    });
    return (await tx.rubrics.findBaselineById(existing.id))!;
  }
  const id = crypto.randomUUID();
  await tx.rubrics.createBaseline({
    ...content,
    id,
    rubricId: source.rubricId,
    kind: 'REVIEW',
    reviewId: review.id,
    copiedFromBaselineId: source.id,
    createdBy: actorId,
  });
  return (await tx.rubrics.findBaselineById(id))!;
}

/**
 * 把评审基线同步到各评审项：评审项规则（基线与再评规则）改用它，
 * 筹备中的执行节点换快照并重算客观数据。返回同步的执行节点数与被清除的客观数据。
 */
export async function syncReviewRubricToItems(
  tx: RepositoryBundle,
  review: Pick<Review, 'id'>,
  baseline: RubricBaseline | undefined,
): Promise<{
  syncedExecutionCount: number;
  clearedObjectiveItemIds: Array<{ executionId: string; itemIds: string[] }>;
}> {
  const cleared: Array<{ executionId: string; itemIds: string[] }> = [];
  let synced = 0;
  const retryPolicy = retryPolicyOfRubric(baseline);
  for (const item of await tx.activities.listActivitiesByReview(review.id)) {
    await tx.executions.upsertReviewSpec({
      activityId: item.id,
      rubricBaselineId: baseline?.id ?? null,
      retryPolicy,
    });
    for (const exec of await tx.executions.listExecutionsByActivity(item.id)) {
      if (exec.isRevoked || exec.lifecycleStatus !== 'PREPARING') continue;
      await tx.executions.updatePreparingExecution(exec.id, {
        rubricBaselineId: baseline?.id ?? null,
        rubricSnapshot: baseline?.schemaJson,
        sopSnapshot: baseline?.sopMarkdown,
      });
      synced += 1;
      if (baseline) {
        const itemIds = await recomputeExecutionObjective(tx, exec.id, baseline.schemaJson);
        if (itemIds.length > 0) cleared.push({ executionId: exec.id, itemIds });
      }
    }
  }
  return { syncedExecutionCount: synced, clearedObjectiveItemIds: cleared };
}
