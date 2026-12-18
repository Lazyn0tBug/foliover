import { listSelectableBaselines, type SelectableBaseline } from '../api/rubrics.ts';

/** 可选用的一份基线：评分模型的初始基线，或已冻结的评审基线 */
export type RubricBaselineOption = SelectableBaseline;

/** 读出可选用的基线（不含临时基线）；给出评审种类时同种类的评审基线排在前面 */
export async function loadSelectableBaselines(kindCode?: string): Promise<RubricBaselineOption[]> {
  return (await listSelectableBaselines(kindCode ? { kindCode } : {})).items;
}

/** 基线的显示名：评分模型名称，评审基线再附评审编码与标题，初始基线标「初始」 */
export function rubricBaselineLabel(b: {
  name: string;
  kind: 'INITIAL' | 'REVIEW';
  reviewCode?: string | null;
  reviewTitle?: string | null;
}): string {
  if (b.kind === 'INITIAL') return `${b.name}（初始基线）`;
  return `${b.name}（${[b.reviewCode, b.reviewTitle].filter(Boolean).join(' ')}）`;
}

/** 下拉框里的一项：只要显示名与基线编号 */
export type RubricBaselineChoice = Pick<RubricBaselineOption, 'baselineId' | 'name' | 'kind'> & {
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
