import { describe, expect, test } from 'bun:test';
import { ApiError } from '../../../../lib/api.ts';
import {
  baselineKindLabel,
  canConfirm,
  confirmationStatus,
  confirmItems,
  formulaErrorSummary,
  isTemporaryBaseline,
  isVersionConflict,
  toggleTick,
  workshopConflictMessage,
  type BaselineContent,
} from '../baseline.ts';

const baseline = (p: Partial<BaselineContent> = {}) =>
  ({
    baselineId: 'b1',
    kind: 'REVIEW',
    frozen: false,
    confirmation: { current: false },
    formulaErrors: [],
    schemaJson: { dimensions: [{ title: '维度一', items: [{ itemId: 'a' }, { itemId: 'b' }] }] },
    ...p,
  }) as unknown as BaselineContent;

const confirmed = { confirmation: { current: true } } as unknown as Partial<BaselineContent>;
const oneError = {
  formulaErrors: [{ title: '覆盖率', message: '未知函数' }],
} as unknown as Partial<BaselineContent>;

describe('isVersionConflict', () => {
  test('只认修订号冲突的错误码', () => {
    expect(isVersionConflict(new ApiError('VERSION_CONFLICT', 'x', 409))).toBe(true);
    expect(isVersionConflict(new ApiError('REVIEW_RUBRIC_LOCKED', 'x', 409))).toBe(false);
    expect(isVersionConflict(new Error('VERSION_CONFLICT'))).toBe(false);
  });
  test('编辑台冲突提示说明回到哪里', () => {
    expect(workshopConflictMessage('返回评审页')).toContain('请返回评审页查看最新内容');
  });
});

describe('基线种类与确认状态', () => {
  test('初始基线、临时基线、冻结的评审基线', () => {
    expect(baselineKindLabel(baseline({ kind: 'INITIAL' })).label).toBe('初始基线');
    expect(baselineKindLabel(baseline()).label).toBe('临时基线');
    expect(baselineKindLabel(baseline({ frozen: true })).label).toBe('评审基线（已冻结）');
    expect(isTemporaryBaseline(baseline({ kind: 'INITIAL' }))).toBe(false);
    expect(isTemporaryBaseline(baseline())).toBe(true);
    expect(isTemporaryBaseline(baseline({ frozen: true }))).toBe(false);
  });
  test('冻结的评审基线显示已开评，其余看确认是否有效', () => {
    expect(confirmationStatus(baseline()).label).toBe('未确认');
    expect(confirmationStatus(baseline(confirmed)).label).toBe('已确认');
    expect(confirmationStatus(baseline({ frozen: true })).label).toBe('已开评');
    expect(confirmationStatus(baseline({ kind: 'INITIAL', ...confirmed })).label).toBe('已确认');
  });
  test('能确认：可修改、公式无误、当前修订号未确认', () => {
    expect(canConfirm(baseline(), true)).toBe(true);
    expect(canConfirm(baseline(), false)).toBe(false);
    expect(canConfirm(baseline(confirmed), true)).toBe(false);
    expect(canConfirm(baseline(oneError), true)).toBe(false);
  });
  test('公式错误一行说明', () => {
    expect(formulaErrorSummary(baseline())).toBeNull();
    expect(formulaErrorSummary(baseline(oneError))).toBe(
      '有 1 个公式有错误，改正后才能确认：「覆盖率」未知函数',
    );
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
