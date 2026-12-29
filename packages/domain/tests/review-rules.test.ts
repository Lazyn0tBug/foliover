import { describe, expect, test } from 'bun:test';
import type { ReviewModel } from '../src/review/review-models.ts';
import {
  STANDALONE_ITEM_RULE,
  assertReviewModelChangeable,
  assertReviewModelReady,
  canReviewAgain,
  effectiveReviewRule,
  isAdvisory,
  outcomeOfRound,
  parseReviewRule,
  ruleFromModel,
  scoreCapOfRound,
} from '../src/review/review-rules.ts';

const model: ReviewModel = {
  id: 'rm1',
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
  createdAt: '2026-12-29T00:00:00Z',
  updatedAt: '2026-12-29T00:00:00Z',
};

describe('评审规则', () => {
  test('规则取评审模型的内容；开评后用记下的那一份', () => {
    const rule = ruleFromModel(model);
    expect(rule).toEqual({
      reviewModelId: 'rm1',
      reviewModelName: '验收评审模型',
      nature: 'DECISIVE',
      reviewMode: 'FORMAL_MEETING',
      maxRounds: 2,
      scoreCaps: [null, 80],
      confirmBasis: 'SIGNED_MATERIAL',
    });
    expect(effectiveReviewRule({ reviewRule: null }, model)).toEqual(rule);
    const frozen = { ...rule, maxRounds: 3 };
    expect(effectiveReviewRule({ reviewRule: frozen }, { ...model, maxRounds: 5 })).toBe(frozen);
    expect(effectiveReviewRule({ reviewRule: null }, undefined)).toBeNull();
  });

  test('分数上限：没有给出的次数为满分', () => {
    const rule = ruleFromModel(model);
    expect(scoreCapOfRound(rule, 1)).toBeNull();
    expect(scoreCapOfRound(rule, 2)).toBe(80);
    expect(scoreCapOfRound(rule, 3)).toBeNull();
  });

  test('结果：没有通过时还有次数即可再评，次数用尽即不可再评', () => {
    const rule = ruleFromModel(model);
    expect(canReviewAgain(rule, 1)).toBe(true);
    expect(canReviewAgain(rule, 2)).toBe(false);
    expect(outcomeOfRound(rule, true, 2)).toBe('PASSED');
    expect(outcomeOfRound(rule, false, 1)).toBe('FAILED_RETRYABLE');
    expect(outcomeOfRound(rule, false, 2)).toBe('FAILED_FINAL');
    expect(outcomeOfRound(STANDALONE_ITEM_RULE, false, 1)).toBe('FAILED_FINAL');
  });

  test('开评前须选用启用中的评审模型；开评后不能改选', () => {
    expect(() =>
      assertReviewModelReady({ reviewRule: null, reviewModelId: null }, undefined),
    ).toThrow('还没有选用评审模型');
    expect(() =>
      assertReviewModelReady(
        { reviewRule: null, reviewModelId: 'rm1' },
        { ...model, isActive: false },
      ),
    ).toThrow('已停用');
    const frozen = ruleFromModel(model);
    expect(assertReviewModelReady({ reviewRule: frozen, reviewModelId: 'rm1' }, undefined)).toBe(
      frozen,
    );
    expect(() => assertReviewModelChangeable({ reviewRule: frozen })).toThrow('不能再改选');
    expect(() => assertReviewModelChangeable({ reviewRule: null })).not.toThrow();
  });

  test('读取记下的规则：格式不对的按没有记下处理', () => {
    expect(parseReviewRule(ruleFromModel(model))).toEqual(ruleFromModel(model));
    expect(parseReviewRule(null)).toBeNull();
    expect(parseReviewRule({ nature: 'X', maxRounds: 1 })).toBeNull();
    expect(
      parseReviewRule({ ...ruleFromModel(model), scoreCaps: [90, 'x', 0] })?.scoreCaps,
    ).toEqual([90, null, null]);
    // 记下的旧规则里有能否撤回，读取时不再保留
    expect('allowRevoke' in parseReviewRule({ ...ruleFromModel(model), allowRevoke: false })!).toBe(
      false,
    );
  });

  test('建议性评审：不限次数、不设上限，没有通过总能再评', () => {
    const advisory = ruleFromModel({
      ...model,
      nature: 'ADVISORY',
      maxRounds: null,
      scoreCaps: [],
    });
    expect(isAdvisory(advisory)).toBe(true);
    expect(canReviewAgain(advisory, 50)).toBe(true);
    expect(outcomeOfRound(advisory, false, 7)).toBe('FAILED_RETRYABLE');
    expect(outcomeOfRound(advisory, true, 7)).toBe('PASSED');
    expect(scoreCapOfRound(advisory, 3)).toBeNull();
    // 记下的建议性规则即使写着次数与上限，也按不限次数、不设上限读取
    expect(parseReviewRule({ ...advisory, maxRounds: 1, scoreCaps: [90] })).toMatchObject({
      maxRounds: null,
      scoreCaps: [],
    });
  });
});
