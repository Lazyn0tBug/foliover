import { describe, expect, test } from 'bun:test';
import {
  nextReviewModelCode,
  normalizeReviewModel,
  scoreCapOfRound,
} from '../src/review/review-models.ts';

const acceptance = {
  name: '验收评审模型',
  nature: 'DECISIVE',
  reviewMode: 'FORMAL_MEETING',
  maxRounds: 2,
  scoreCaps: [null, 80],
  allowRevoke: false,
  confirmBasis: 'SIGNED_MATERIAL',
};

describe('评审模型的校验', () => {
  test('新建：各项规整，专家人数与说明可不填，次序缺省为 1，默认启用', () => {
    const m = normalizeReviewModel({ ...acceptance, name: ' 验收评审模型 ', description: '  ' });
    expect(m).toEqual({
      name: '验收评审模型',
      nature: 'DECISIVE',
      reviewMode: 'FORMAL_MEETING',
      requiredExperts: null,
      maxRounds: 2,
      scoreCaps: [null, 80],
      allowRevoke: false,
      confirmBasis: 'SIGNED_MATERIAL',
      description: null,
      isActive: true,
      sortOrder: 1,
    });
  });

  test('最多次数至少为 1；建议性评审为 1', () => {
    expect(() => normalizeReviewModel({ ...acceptance, maxRounds: 0 })).toThrow('最多次数');
    expect(() =>
      normalizeReviewModel({ ...acceptance, nature: 'ADVISORY', maxRounds: 2, scoreCaps: [] }),
    ).toThrow('建议性评审的最多次数为 1');
    expect(
      normalizeReviewModel({ ...acceptance, nature: 'ADVISORY', maxRounds: 1, scoreCaps: [] })
        .maxRounds,
    ).toBe(1);
  });

  test('各次分数上限的个数不超过最多次数，每个为空或大于 0；末尾的满分不保存', () => {
    expect(() => normalizeReviewModel({ ...acceptance, scoreCaps: [null, 80, 70] })).toThrow(
      '超过了最多次数',
    );
    expect(() => normalizeReviewModel({ ...acceptance, scoreCaps: [null, 0] })).toThrow('大于 0');
    expect(normalizeReviewModel({ ...acceptance, scoreCaps: [80, null] }).scoreCaps).toEqual([80]);
  });

  test('专家人数为空或 1~50 的整数；枚举取已有的值', () => {
    expect(normalizeReviewModel({ ...acceptance, requiredExperts: 5 }).requiredExperts).toBe(5);
    expect(() => normalizeReviewModel({ ...acceptance, requiredExperts: 0 })).toThrow('专家人数');
    expect(() => normalizeReviewModel({ ...acceptance, reviewMode: 'ONLINE' })).toThrow('组织方式');
  });

  test('修改：只覆盖提交了的项，再按整体校验', () => {
    const base = normalizeReviewModel(acceptance);
    expect(normalizeReviewModel({ name: '改名' }, base)).toEqual({ ...base, name: '改名' });
    // 改成建议性而次数仍为 2，整体不通过
    expect(() => normalizeReviewModel({ nature: 'ADVISORY' }, base)).toThrow('建议性');
    expect(normalizeReviewModel({ isActive: false }, base).isActive).toBe(false);
  });
});

describe('编码与分数上限', () => {
  test('新编码取已有 RM_ 序号的最大值加一，预设编码不计', () => {
    expect(nextReviewModelCode(['ACCEPTANCE_REVIEW'])).toBe('RM_001');
    expect(nextReviewModelCode(['ACCEPTANCE_REVIEW', 'RM_001', 'RM_007'])).toBe('RM_008');
  });

  test('没有给出的次数为满分', () => {
    const m = { scoreCaps: [null, 80] };
    expect(scoreCapOfRound(m, 1)).toBeNull();
    expect(scoreCapOfRound(m, 2)).toBe(80);
    expect(scoreCapOfRound(m, 3)).toBeNull();
  });
});
