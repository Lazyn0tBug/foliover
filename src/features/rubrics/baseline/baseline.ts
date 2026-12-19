import { ApiError } from '../../../lib/api.ts';
import type { RubricBaselineDetail } from '../../../api/rubrics.ts';

/**
 * 一份基线（初始基线或评审基线）在页面上的共用规则，评审里与评分模型页共用：
 * 修订号冲突怎么认、确认状态、逐项检查的条目。不碰网络与界面，配单测。
 *
 * 不设修改锁：保存与确认都带上读到的修订号，期间有人保存过即被拒绝（409 VERSION_CONFLICT），
 * 重新载入后再改。
 */

/** 一份基线的完整内容（评审的评分模型与评分模型的初始基线同一结构） */
export type BaselineContent = RubricBaselineDetail;

/** 服务端拒绝操作是因为期间有人保存过（修订号不符） */
export const isVersionConflict = (err: unknown) =>
  err instanceof ApiError && err.code === 'VERSION_CONFLICT';

/** 修订号冲突后重新载入时的提示 */
export const VERSION_CONFLICT_MESSAGE =
  '评分模型在此期间已被他人保存，你的操作没有生效。已重新载入，请检查最新内容后再操作。';

/** 编辑台保存时遇到修订号冲突：编辑台里显示的提示（回到所在页面重新载入） */
export function workshopConflictMessage(backTo: string): string {
  return `评分模型在此期间已被他人保存，本次修改没有保存；请${backTo}查看最新内容`;
}

/** 是否是临时基线（评审开评前的评审基线，带「临时」标识） */
export function isTemporaryBaseline(b: Pick<BaselineContent, 'kind' | 'frozen'>): boolean {
  return b.kind === 'REVIEW' && !b.frozen;
}

/** 临时基线的「临时」标识样式（各处展示临时基线共用） */
export const TEMPORARY_BADGE_CLASS =
  'inline-flex items-center px-1.5 py-0.5 rounded border border-amber-300 bg-amber-50 text-[11px] font-medium text-amber-800';

/** 基线本身是哪一种：初始基线；评审基线开评前是临时基线，开评后冻结 */
export function baselineKindLabel(b: Pick<BaselineContent, 'kind' | 'frozen'>): {
  label: string;
  tone: string;
} {
  if (b.kind === 'INITIAL') return { label: '初始基线', tone: 'text-slate-600' };
  return b.frozen
    ? { label: '评审基线（已冻结）', tone: 'text-emerald-700' }
    : { label: '临时基线', tone: 'text-amber-700' };
}

/** 确认状态：冻结的评审基线显示「已开评」，其余看确认是否对当前修订号有效 */
export function confirmationStatus(b: Pick<BaselineContent, 'kind' | 'frozen' | 'confirmation'>) {
  if (b.kind === 'REVIEW' && b.frozen) return { label: '已开评', tone: 'text-emerald-700' };
  return b.confirmation.current
    ? { label: '已确认', tone: 'text-emerald-700' }
    : { label: '未确认', tone: 'text-amber-700' };
}

/** 能不能提交确认：可修改、公式没有错误、当前修订号还没确认过 */
export function canConfirm(
  b: Pick<BaselineContent, 'formulaErrors' | 'confirmation'>,
  editable: boolean,
): boolean {
  return editable && b.formulaErrors.length === 0 && !b.confirmation.current;
}

/** 公式错误的一行说明；没有错误时为 null */
export function formulaErrorSummary(b: Pick<BaselineContent, 'formulaErrors'>): string | null {
  if (b.formulaErrors.length === 0) return null;
  return `有 ${b.formulaErrors.length} 个公式有错误，改正后才能确认：${b.formulaErrors
    .map((f) => `「${f.title}」${f.message}`)
    .join('；')}`;
}

/** 逐项检查的条目（带维度名） */
export function confirmItems(b: Pick<BaselineContent, 'schemaJson'>) {
  return b.schemaJson.dimensions.flatMap((d) =>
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
