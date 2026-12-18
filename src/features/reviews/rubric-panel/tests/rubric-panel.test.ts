import { describe, expect, test } from 'bun:test';
import { ApiError } from '../../../../lib/api.ts';
import {
  baselineStateLabel,
  confirmItems,
  importedMessage,
  isVersionConflict,
  panelAccess,
  rubricStatus,
  toggleTick,
  type RubricContent,
} from '../rubric-panel.ts';

const baseline = (p: Partial<RubricContent> = {}) =>
  ({
    baselineId: 'b1',
    frozen: false,
    confirmation: { current: false },
    schemaJson: { dimensions: [{ title: '维度一', items: [{ itemId: 'a' }, { itemId: 'b' }] }] },
    ...p,
  }) as unknown as RubricContent;

describe('isVersionConflict', () => {
  test('只认修订号冲突的错误码', () => {
    expect(isVersionConflict(new ApiError('VERSION_CONFLICT', 'x', 409))).toBe(true);
    expect(isVersionConflict(new ApiError('REVIEW_RUBRIC_LOCKED', 'x', 409))).toBe(false);
    expect(isVersionConflict(new Error('VERSION_CONFLICT'))).toBe(false);
  });
});

describe('panelAccess', () => {
  test('未开评且评审未关闭才可改', () => {
    expect(panelAccess({ locked: false }, false)).toEqual({ editable: true });
    expect(panelAccess({ locked: true }, false)).toEqual({ editable: false });
    expect(panelAccess({ locked: false }, true)).toEqual({ editable: false });
  });
});

describe('状态与提示文字', () => {
  test('选用、确认与开评状态', () => {
    expect(rubricStatus(null).label).toBe('未选用');
    expect(rubricStatus(baseline()).label).toBe('未确认');
    expect(rubricStatus(baseline({ confirmation: { current: true } } as never)).label).toBe(
      '已确认',
    );
    expect(rubricStatus(baseline({ frozen: true })).label).toBe('已开评');
  });
  test('基线状态', () => {
    expect(baselineStateLabel({ frozen: false })).toBe('临时基线');
    expect(baselineStateLabel({ frozen: true })).toBe('评审基线（已冻结）');
  });
  test('导入提示', () => {
    expect(importedMessage({ applied: true, formulaErrors: [] })).toBe(
      '已导入为新的评分模型并复制为本评审的临时基线，请逐项检查后确认。',
    );
    expect(importedMessage({ applied: true, formulaErrors: [{}, {}] })).toBe(
      '已导入为新的评分模型并复制为本评审的临时基线，有 2 个公式有错误，请修改，请逐项检查后确认。',
    );
    expect(importedMessage({ applied: false })).toContain('没有替换');
  });
});

describe('逐项检查', () => {
  test('条目带维度名', () => {
    expect(confirmItems(baseline()).map((x) => [x.dimension, x.item.itemId])).toEqual([
      ['维度一', 'a'],
      ['维度一', 'b'],
    ]);
  });
  test('勾选切换不改原集合', () => {
    const prev = new Set(['a']);
    expect([...toggleTick(prev, 'b')].sort()).toEqual(['a', 'b']);
    expect([...toggleTick(prev, 'a')]).toEqual([]);
    expect([...prev]).toEqual(['a']);
  });
});
