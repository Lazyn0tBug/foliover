import { describe, expect, test } from 'bun:test';
import {
  nextReviewModelCode,
  normalizeMaxRoundsLimit,
  normalizeReviewModel,
} from '../src/review/review-models.ts';

const acceptance = {
  name: '验收评审模型',
  nature: 'DECISIVE',
  reviewMode: 'FORMAL_MEETING',
  maxRounds: 2,
  scoreCaps: [null, 80],
  confirmBasis: 'SIGNED_MATERIAL',
};

describe('评审模型的校验', () => {
  test('新建：各项规整，说明可不填，次序缺省为 1，默认启用；专家人数不在模型里', () => {
    const m = normalizeReviewModel({ ...acceptance, name: ' 验收评审模型 ', description: '  ' });
    expect(m).toEqual({
      name: '验收评审模型',
      nature: 'DECISIVE',
      reviewMode: 'FORMAL_MEETING',
      maxRounds: 2,
      scoreCaps: [null, 80],
      confirmBasis: 'SIGNED_MATERIAL',
      description: null,
      isActive: true,
      sortOrder: 1,
    });
  });

  test('决定性评审最多次数至少为 1；建议性评审不限次数、不设上限', () => {
    expect(() => normalizeReviewModel({ ...acceptance, maxRounds: 0 })).toThrow('最多次数');
    expect(() => normalizeReviewModel({ ...acceptance, maxRounds: null })).toThrow('最多次数');
    const advisory = normalizeReviewModel({
      ...acceptance,
      nature: 'ADVISORY',
      maxRounds: 2,
      scoreCaps: [null, 80],
    });
    expect([advisory.maxRounds, advisory.scoreCaps]).toEqual([null, []]);
    expect(
      normalizeReviewModel({ ...acceptance, nature: 'ADVISORY', maxRounds: null }).maxRounds,
    ).toBeNull();
  });

  test('各次分数上限的个数不超过最多次数，每个为空或大于 0；末尾的满分不保存', () => {
    expect(() => normalizeReviewModel({ ...acceptance, scoreCaps: [null, 80, 70] })).toThrow(
      '超过了最多次数',
    );
    expect(() => normalizeReviewModel({ ...acceptance, scoreCaps: [null, 0] })).toThrow('大于 0');
    expect(normalizeReviewModel({ ...acceptance, scoreCaps: [80, null] }).scoreCaps).toEqual([80]);
  });

  test('枚举取已有的值', () => {
    expect(() => normalizeReviewModel({ ...acceptance, reviewMode: 'ONLINE' })).toThrow('组织方式');
  });

  test('最多次数的上限是系统参数：只约束新建与改了次数的模型', () => {
    expect(() => normalizeReviewModel({ ...acceptance, maxRounds: 11 })).toThrow('1~10');
    expect(normalizeReviewModel({ ...acceptance, maxRounds: 11 }, undefined, 20).maxRounds).toBe(
      11,
    );
    const five = normalizeReviewModel({ ...acceptance, maxRounds: 5 });
    expect(normalizeReviewModel({ name: '改名' }, five, 3).maxRounds).toBe(5);
    expect(() => normalizeReviewModel({ maxRounds: 4 }, five, 3)).toThrow('1~3');
    expect(normalizeMaxRoundsLimit(3)).toBe(3);
    expect(normalizeMaxRoundsLimit('x')).toBe(10);
    expect(normalizeMaxRoundsLimit(0)).toBe(10);
  });

  test('修改：只覆盖提交了的项，再按整体校验', () => {
    const base = normalizeReviewModel(acceptance);
    expect(normalizeReviewModel({ name: '改名' }, base)).toEqual({ ...base, name: '改名' });
    // 改成建议性：次数与上限不再保存；再改回决定性须重新给出最多次数
    const advisory = normalizeReviewModel({ nature: 'ADVISORY' }, base);
    expect([advisory.maxRounds, advisory.scoreCaps]).toEqual([null, []]);
    expect(() => normalizeReviewModel({ nature: 'DECISIVE' }, advisory)).toThrow('最多次数');
    expect(normalizeReviewModel({ nature: 'DECISIVE', maxRounds: 3 }, advisory).maxRounds).toBe(3);
    expect(normalizeReviewModel({ isActive: false }, base).isActive).toBe(false);
  });
});

describe('编码', () => {
  test('新编码取已有 RM_ 序号的最大值加一，预设编码不计', () => {
    expect(nextReviewModelCode(['ACCEPTANCE_REVIEW'])).toBe('RM_001');
    expect(nextReviewModelCode(['ACCEPTANCE_REVIEW', 'RM_001', 'RM_007'])).toBe('RM_008');
  });
});
