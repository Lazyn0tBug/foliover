import { describe, expect, test } from 'bun:test';
import {
  draftOf,
  draftToBody,
  emptyDraft,
  roundsSummary,
  withMaxRounds,
  withNature,
} from '../review-model-form.ts';

const acceptance = {
  id: 'm1',
  code: 'ACCEPTANCE_REVIEW',
  name: '验收评审模型',
  nature: 'DECISIVE',
  reviewMode: 'FORMAL_MEETING',
  maxRounds: 2,
  scoreCaps: [null, 80],
  confirmBasis: 'SIGNED_MATERIAL',
  description: null,
  isActive: true,
  sortOrder: 1,
  createdAt: '',
  updatedAt: '',
} as const;

describe('评审模型表单', () => {
  test('读出的模型转成表单，每次一个分数上限格子，满分为空白', () => {
    const d = draftOf({ ...acceptance, scoreCaps: [...acceptance.scoreCaps] });
    expect(d.maxRounds).toBe('2');
    expect(d.scoreCaps).toEqual(['', '80']);
    expect('requiredExperts' in d).toBe(false);
  });

  test('改最多次数时分数上限格子随之增减；建议性评审提交时不带次数与上限', () => {
    const d = withMaxRounds({ ...emptyDraft(), scoreCaps: ['', '80'] }, '3');
    expect(d.scoreCaps).toEqual(['', '80', '']);
    expect(withMaxRounds(d, '1').scoreCaps).toEqual(['']);
    const advisory = withNature(d, 'ADVISORY');
    // 表单里保留，改回决定性时仍在
    expect(withNature(advisory, 'DECISIVE').maxRounds).toBe('3');
    expect(draftToBody({ ...advisory, name: '建议性' })).toMatchObject({
      nature: 'ADVISORY',
      maxRounds: null,
      scoreCaps: [],
    });
  });

  test('提交时空白转成不填，数字转成数', () => {
    const body = draftToBody({
      ...emptyDraft(),
      name: ' 文档评审 ',
      maxRounds: '3',
      scoreCaps: ['', '85', '85'],
      description: '  ',
    });
    expect(body).toMatchObject({
      name: '文档评审',
      maxRounds: 3,
      scoreCaps: [null, 85, 85],
      description: null,
    });
  });

  test('次数与分数上限的说明', () => {
    expect(roundsSummary({ maxRounds: 2, scoreCaps: [null, 80] })).toBe(
      '最多 2 次；第 2 次最高 80 分',
    );
    expect(roundsSummary({ maxRounds: 1, scoreCaps: [] })).toBe('一次');
    expect(roundsSummary({ maxRounds: null, scoreCaps: [] })).toBe('不限次数，不设上限');
  });
});
