import { ApiError } from '../../../lib/api.ts';
import type { ReviewRubricView } from '../../../api/reviews.ts';

/**
 * 评审里评分模型面板的纯规则（不碰网络与界面，配单测）：
 * 修订号冲突怎么认、谁能改、状态与提示文字。
 *
 * 不设修改锁：保存与确认都带上读到的修订号，期间有人保存过即被拒绝（409 VERSION_CONFLICT），
 * 重新载入后再改。
 */

export type RubricContent = NonNullable<ReviewRubricView['baseline']>;

/** 服务端拒绝操作是因为期间有人保存过（修订号不符） */
export const isVersionConflict = (err: unknown) =>
  err instanceof ApiError && err.code === 'VERSION_CONFLICT';

/** 修订号冲突后重新载入时的提示 */
export const VERSION_CONFLICT_MESSAGE =
  '评分模型在此期间已被他人保存，你的操作没有生效。已重新载入，请检查最新内容后再操作。';

/** 能不能改：未开评（基线未冻结）且评审未关闭。 */
export function panelAccess(view: Pick<ReviewRubricView, 'locked'>, closed: boolean) {
  return { editable: !view.locked && !closed };
}

/** 选用与确认状态 */
export function rubricStatus(baseline: Pick<RubricContent, 'frozen' | 'confirmation'> | null) {
  if (!baseline) return { label: '未选用', tone: 'text-slate-500' };
  if (baseline.frozen) return { label: '已开评', tone: 'text-emerald-700' };
  return baseline.confirmation.current
    ? { label: '已确认', tone: 'text-emerald-700' }
    : { label: '未确认', tone: 'text-amber-700' };
}

/** 基线本身的状态：开评前是临时基线，开评后冻结 */
export function baselineStateLabel(baseline: Pick<RubricContent, 'frozen'>): string {
  return baseline.frozen ? '评审基线（已冻结）' : '临时基线';
}

/** 从 Excel 导入完成后的提示；applied 为 false 时说明没有替换本评审的基线 */
export function importedMessage(result: {
  applied: boolean;
  formulaErrors?: readonly unknown[];
}): string {
  if (!result.applied) {
    return '已导入为新的评分模型，但导入期间本评审的评分模型有人保存过或评审已开评，没有替换；需要时可改选这个新的评分模型。';
  }
  const count = result.formulaErrors?.length ?? 0;
  return `已导入为新的评分模型并复制为本评审的临时基线${
    count > 0 ? `，有 ${count} 个公式有错误，请修改` : ''
  }，请逐项检查后确认。`;
}

/** 逐项检查的条目（带维度名） */
export function confirmItems(rubric: Pick<RubricContent, 'schemaJson'>) {
  return rubric.schemaJson.dimensions.flatMap((d) =>
    d.items.map((it) => ({ dimension: d.title, item: it })),
  );
}

/** 勾选切换：返回新集合，不改原集合 */
export function toggleTick(prev: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(prev);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}
