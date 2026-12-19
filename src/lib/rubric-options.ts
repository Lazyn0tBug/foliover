import { listSelectableBaselines, type SelectableBaseline } from '../api/rubrics.ts';

/** 可选用的一份基线：评分模型的初始基线，或已冻结的评审基线 */
export type RubricBaselineOption = SelectableBaseline;

/** 读出可选用的基线（不含临时基线）；给出评审种类时同种类的评审基线排在前面 */
export async function loadSelectableBaselines(kindCode?: string): Promise<RubricBaselineOption[]> {
  return (await listSelectableBaselines(kindCode ? { kindCode } : {})).items;
}

/**
 * 基线的显示名：
 * - 初始基线注明「初始基线」以及是否已确认；
 * - 已冻结的评审基线附评审编码与标题；
 * - 临时基线（未冻结的评审基线，仅在显示当前所用时出现）注明「临时基线」。
 */
export function rubricBaselineLabel(b: {
  name: string;
  kind: 'INITIAL' | 'REVIEW';
  confirmed?: boolean;
  frozen?: boolean;
  reviewCode?: string | null;
  reviewTitle?: string | null;
}): string {
  if (b.kind === 'INITIAL') {
    if (typeof b.confirmed === 'boolean') {
      return `${b.name}（初始基线 · ${b.confirmed ? '已确认' : '未确认'}）`;
    }
    return `${b.name}（初始基线）`;
  }
  const reviewRef = [b.reviewCode, b.reviewTitle].filter(Boolean).join(' ');
  if (b.frozen === false) {
    return reviewRef ? `${b.name}（${reviewRef} · 临时基线）` : `${b.name}（临时基线）`;
  }
  return reviewRef ? `${b.name}（${reviewRef}）` : `${b.name}（评审基线）`;
}

/**
 * 过滤并排序可选用的基线：不列临时基线（未冻结的评审基线）；
 * 给出评审种类时同种类的已开评评审基线排在最前，其余已开评评审基线次之，初始基线排在最后。
 */
export function sortSelectableBaselines(
  options: readonly RubricBaselineOption[],
  kindCode?: string,
): RubricBaselineOption[] {
  const selectable = options.filter((b) => b.kind === 'INITIAL' || b.frozen);
  const rank = (b: RubricBaselineOption) =>
    b.kind === 'REVIEW' ? (kindCode && b.reviewKindCode === kindCode ? 0 : 1) : 2;
  return selectable
    .map((b, i) => ({ b, i }))
    .sort((x, y) => rank(x.b) - rank(y.b) || x.i - y.i)
    .map(({ b }) => b);
}

/** 下拉框里的分组（供新建评审与改选评分模型使用） */
export type BaselineOptionGroup = {
  label: string;
  items: RubricBaselineOption[];
};

/**
 * 把可选用的基线按来源分组：不列临时基线；
 * 同种类已开评评审的基线在前，其次其他已开评评审的基线，最后评分模型初始基线（标是否已确认）。
 */
export function groupSelectableBaselines(
  options: readonly RubricBaselineOption[],
  kindCode?: string,
): BaselineOptionGroup[] {
  const ordered = sortSelectableBaselines(options, kindCode);
  const sameKind = kindCode
    ? ordered.filter((b) => b.kind === 'REVIEW' && b.reviewKindCode === kindCode)
    : [];
  const otherReview = ordered.filter(
    (b) => b.kind === 'REVIEW' && (!kindCode || b.reviewKindCode !== kindCode),
  );
  const initial = ordered.filter((b) => b.kind === 'INITIAL');

  const groups: BaselineOptionGroup[] = [];
  if (sameKind.length > 0) {
    groups.push({ label: '同种类已开评评审的基线', items: sameKind });
  }
  if (otherReview.length > 0) {
    groups.push({
      label: sameKind.length > 0 ? '其他已开评评审的基线' : '已开评评审的基线',
      items: otherReview,
    });
  }
  if (initial.length > 0) {
    groups.push({ label: '评分模型初始基线', items: initial });
  }
  return groups;
}

/** 下拉框里的一项：只要显示名与基线编号 */
export type RubricBaselineChoice = Pick<RubricBaselineOption, 'baselineId' | 'name' | 'kind'> & {
  confirmed?: boolean;
  frozen?: boolean;
  reviewCode?: string | null;
  reviewTitle?: string | null;
};

/**
 * 可选用的基线，再补上当前所用、但不在可选范围内的基线（例如评审项用的临时基线），免得下拉框显示空白。
 * current 只有编号、读不到名称时显示为「当前基线」。
 */
export function withCurrentBaseline(
  options: readonly RubricBaselineChoice[],
  currentId: string | null | undefined,
  current?: RubricBaselineChoice | null,
): RubricBaselineChoice[] {
  if (!currentId || options.some((o) => o.baselineId === currentId)) return [...options];
  const extra: RubricBaselineChoice =
    current && current.baselineId === currentId
      ? current
      : { baselineId: currentId, name: '当前基线', kind: 'REVIEW' };
  return [extra, ...options];
}
