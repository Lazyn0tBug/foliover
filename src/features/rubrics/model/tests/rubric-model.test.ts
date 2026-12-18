import { describe, expect, test } from 'bun:test';
import type { RubricModel } from '../../../../api/rubrics.ts';
import {
  baselineRows,
  importedModelMessage,
  initialBaselineCopilotTarget,
  modelAccess,
  newModelEntry,
  rubricPageImportTarget,
} from '../rubric-model.ts';

const model = (p: Partial<RubricModel> = {}): RubricModel => ({
  id: 'm1',
  code: 'RB-1',
  name: '项目评审模型',
  updatedAt: '2026-12-18T00:00:00Z',
  initialBaseline: {
    baselineId: 'i1',
    revision: 3,
    confirmed: true,
    confirmedAt: '2026-12-18T01:00:00Z',
    updatedAt: '2026-12-18T00:30:00Z',
  },
  boundReview: null,
  reviewBaselines: [],
  ...p,
});

const reviewBaseline = (frozen: boolean) => ({
  baselineId: frozen ? 'r1' : 'r2',
  reviewId: 'rv',
  reviewCode: 'PS-001',
  title: '年度评审',
  frozen,
  frozenAt: frozen ? '2026-12-18T02:00:00Z' : null,
});

describe('baselineRows', () => {
  test('初始基线在前，其后是各评审基线', () => {
    const rows = baselineRows(
      model({ reviewBaselines: [reviewBaseline(true), reviewBaseline(false)] }),
    );
    expect(rows.map((r) => [r.kind, r.label, r.status.label])).toEqual([
      ['INITIAL', '初始基线 · 修订 3', '已确认'],
      ['REVIEW', '评审基线', '已冻结'],
      ['REVIEW', '评审基线', '临时基线'],
    ]);
    expect(rows[0]!.time).toBe('2026-12-18T01:00:00Z');
    expect(rows[1]!.review).toBe('PS-001 年度评审');
  });
  test('绑定评审时初始基线一行注明评审', () => {
    const rows = baselineRows(
      model({ boundReview: { reviewId: 'rv', reviewCode: 'PS-002', title: '专项评审' } }),
    );
    expect(rows[0]!.review).toBe('PS-002 专项评审');
  });
});

describe('modelAccess', () => {
  test('专家只看', () => {
    const a = modelAccess(model(), false);
    expect(a.editable).toBe(false);
    expect(a.readOnlyReason).toContain('只有业务管理员');
  });
  test('绑定在评审上：只读并注明评审，不能删', () => {
    const a = modelAccess(
      model({ boundReview: { reviewId: 'rv', reviewCode: 'PS-002', title: '专项评审' } }),
      true,
    );
    expect(a.editable).toBe(false);
    expect(a.readOnlyReason).toContain('PS-002 专项评审');
    expect(a.deleteBlockedReason).not.toBeNull();
  });
  test('有评审基线：可改不可删', () => {
    const a = modelAccess(model({ reviewBaselines: [reviewBaseline(true)] }), true);
    expect(a.editable).toBe(true);
    expect(a.readOnlyReason).toBeNull();
    expect(a.deleteBlockedReason).toContain('1 个评审');
  });
  test('未绑定、未被选用：可改可删', () => {
    expect(modelAccess(model(), true)).toEqual({
      editable: true,
      readOnlyReason: null,
      deleteBlockedReason: null,
    });
  });
});

describe('导入与新建', () => {
  test('导入提示', () => {
    expect(importedModelMessage({ formulaErrors: [] })).toBe(
      '已导入为新的评分模型，请逐项检查后确认初始基线。',
    );
    expect(importedModelMessage({ formulaErrors: [{}] })).toContain('有 1 个公式有错误');
  });
  test('长任务对象与服务端一致', () => {
    expect(rubricPageImportTarget('u1')).toBe('RUBRIC_NEW:u1');
    expect(initialBaselineCopilotTarget('m1')).toBe('RUBRIC:m1');
  });
  test('新建的评分模型拼成目录里的一项：未确认、未绑定、没有评审基线', () => {
    const entry = newModelEntry({
      rubricId: 'm9',
      baselineId: 'i9',
      code: 'RB-9',
      name: '新模型',
      revision: 1,
      updatedAt: '2026-12-19T00:00:00Z',
    });
    expect(entry.id).toBe('m9');
    expect(entry.initialBaseline).toMatchObject({ baselineId: 'i9', confirmed: false });
    expect(entry.boundReview).toBeNull();
    expect(entry.reviewBaselines).toEqual([]);
  });
});
