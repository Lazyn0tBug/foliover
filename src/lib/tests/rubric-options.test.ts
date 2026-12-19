import { describe, expect, test } from 'bun:test';
import {
  groupSelectableBaselines,
  rubricBaselineLabel,
  sortSelectableBaselines,
  withCurrentBaseline,
  type RubricBaselineOption,
} from '../rubric-options.ts';

const opt = (p: Partial<RubricBaselineOption>): RubricBaselineOption => ({
  baselineId: 'b1',
  rubricId: 'r1',
  code: 'RB-1',
  name: '立项评审模型',
  kind: 'INITIAL',
  revision: 1,
  confirmed: true,
  confirmedAt: '2026-12-18T00:00:00Z',
  reviewId: null,
  reviewCode: null,
  reviewTitle: null,
  reviewKindCode: null,
  frozen: false,
  frozenAt: null,
  updatedAt: '2026-12-18T00:00:00Z',
  ...p,
});

describe('rubricBaselineLabel', () => {
  test('初始基线标出是否已确认', () => {
    expect(rubricBaselineLabel({ name: '模型A', kind: 'INITIAL', confirmed: true })).toBe(
      '模型A（初始基线 · 已确认）',
    );
    expect(rubricBaselineLabel({ name: '模型B', kind: 'INITIAL', confirmed: false })).toBe(
      '模型B（初始基线 · 未确认）',
    );
    expect(rubricBaselineLabel({ name: '模型C', kind: 'INITIAL' })).toBe('模型C（初始基线）');
  });

  test('已冻结的评审基线附评审编码与标题，临时基线标「临时基线」', () => {
    expect(
      rubricBaselineLabel({
        name: '模型A',
        kind: 'REVIEW',
        frozen: true,
        reviewCode: 'RV-2026-001',
        reviewTitle: '第一批立项评审',
      }),
    ).toBe('模型A（RV-2026-001 第一批立项评审）');

    expect(
      rubricBaselineLabel({
        name: '模型A',
        kind: 'REVIEW',
        frozen: false,
      }),
    ).toBe('模型A（临时基线）');

    expect(
      rubricBaselineLabel({
        name: '模型A',
        kind: 'REVIEW',
        frozen: false,
        reviewCode: 'RV-2026-002',
        reviewTitle: '筹备中评审',
      }),
    ).toBe('模型A（RV-2026-002 筹备中评审 · 临时基线）');

    expect(rubricBaselineLabel({ name: '模型A', kind: 'REVIEW', frozen: true })).toBe(
      '模型A（评审基线）',
    );
  });
});

describe('sortSelectableBaselines 与 groupSelectableBaselines', () => {
  const initialConfirmed = opt({ baselineId: 'init-1', name: '初始已确认', confirmed: true });
  const initialUnconfirmed = opt({ baselineId: 'init-2', name: '初始未确认', confirmed: false });
  const frozenSameKind = opt({
    baselineId: 'rev-same',
    name: '同种类模型',
    kind: 'REVIEW',
    frozen: true,
    reviewCode: 'RV-1',
    reviewTitle: '立项评审1',
    reviewKindCode: 'INITIATION',
  });
  const frozenOtherKind = opt({
    baselineId: 'rev-other',
    name: '他种类模型',
    kind: 'REVIEW',
    frozen: true,
    reviewCode: 'RV-2',
    reviewTitle: '设计评审1',
    reviewKindCode: 'DESIGN',
  });
  const temporaryReview = opt({
    baselineId: 'rev-temp',
    name: '临时模型',
    kind: 'REVIEW',
    frozen: false,
    reviewCode: 'RV-3',
    reviewTitle: '筹备评审',
    reviewKindCode: 'INITIATION',
  });

  const all = [
    initialConfirmed,
    temporaryReview,
    frozenOtherKind,
    initialUnconfirmed,
    frozenSameKind,
  ];

  test('不列临时基线；同种类已开评评审基线最前，其次其他已开评评审基线，最后初始基线', () => {
    expect(sortSelectableBaselines(all, 'INITIATION').map((b) => b.baselineId)).toEqual([
      'rev-same',
      'rev-other',
      'init-1',
      'init-2',
    ]);
  });

  test('按来源分组：同种类单列，无临时基线', () => {
    const groups = groupSelectableBaselines(all, 'INITIATION');
    expect(groups.map((g) => [g.label, g.items.map((i) => i.baselineId)])).toEqual([
      ['同种类已开评评审的基线', ['rev-same']],
      ['其他已开评评审的基线', ['rev-other']],
      ['评分模型初始基线', ['init-1', 'init-2']],
    ]);
  });

  test('没有同种类评审基线时合并为「已开评评审的基线」', () => {
    const groups = groupSelectableBaselines(all, 'FINAL_ACCEPTANCE');
    expect(groups.map((g) => [g.label, g.items.map((i) => i.baselineId)])).toEqual([
      ['已开评评审的基线', ['rev-other', 'rev-same']],
      ['评分模型初始基线', ['init-1', 'init-2']],
    ]);
  });
});

describe('withCurrentBaseline', () => {
  test('补上当前所用的临时基线并保留临时标识', () => {
    const base = [{ baselineId: 'init-1', name: '模型A', kind: 'INITIAL' as const }];
    const list = withCurrentBaseline(base, 'temp-1', {
      baselineId: 'temp-1',
      name: '评审临时模型',
      kind: 'REVIEW',
      frozen: false,
    });
    expect(list.map((b) => rubricBaselineLabel(b))).toEqual([
      '评审临时模型（临时基线）',
      '模型A（初始基线）',
    ]);
  });
});
