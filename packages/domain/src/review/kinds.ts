import { DomainError } from '../common/errors.ts';
import { isStageCode } from '../research/stages.ts';
import { sortTemplateTree, stageOfTemplate, type TaskTemplate } from '../tasks/task-templates.ts';
import type { ReviewKind } from './types.ts';

/**
 * 评审种类即评审类的任务模板：新建评审时选一个，评审的环节由模板所在的环节推出。
 * 按任务树的顺序列出；不在任何环节之下的评审模板不能用于评审，不列出。
 */
export function reviewKindsFromTemplates(templates: readonly TaskTemplate[]): ReviewKind[] {
  const byCode = new Map(templates.map((t) => [t.code, t]));
  const out: ReviewKind[] = [];
  for (const t of sortTemplateTree(templates)) {
    if (t.taskKind !== 'REVIEW') continue;
    const stageCode = stageOfTemplate(byCode, t.code);
    if (!stageCode || !isStageCode(stageCode)) continue;
    out.push({
      kindCode: t.code,
      name: t.name,
      stageCode,
      allowLateJoin: t.allowLateJoin,
      sortOrder: out.length + 1,
      isActive: t.isActive,
      defaultReviewModelId: t.defaultReviewModelId,
      defaultRubricId: t.defaultRubricId,
    });
  }
  return out;
}

/** 新建评审时使用：种类必须存在且启用。停用的种类不能再用于新评审，已有评审不受影响。 */
export function assertReviewKindUsable(kind: ReviewKind | undefined): ReviewKind {
  if (!kind) {
    throw new DomainError('VALIDATION_ERROR', '指定的评审种类不存在');
  }
  if (!kind.isActive) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      `评审种类「${kind.name}」已停用，不能用于新评审`,
    );
  }
  return kind;
}
