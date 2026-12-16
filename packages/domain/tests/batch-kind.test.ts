import { describe, expect, test } from 'bun:test';
import {
  assertBatchExists,
  assertReviewKindUsable,
  deriveProjectProgress,
  normalizeProjectBatchInput,
  validateOrderedStages,
  validateReviewKinds,
} from '../src/index.ts';

const ctx = {
  stageCodes: new Set(['INITIATION', 'DESIGN', 'OLD']),
  activeStageCodes: new Set(['INITIATION', 'DESIGN']),
  completedRubricCodes: new Set(['RUBRIC_A']),
};

describe('review kinds', () => {
  test('normalizes code, defaults retry policy and sort order', () => {
    const [k] = validateReviewKinds(
      [{ kindCode: 'init_review', name: ' 立项评审 ', stageCode: 'INITIATION' }],
      ctx,
    );
    expect(k.kindCode).toBe('INIT_REVIEW');
    expect(k.name).toBe('立项评审');
    expect(k.defaultRetryPolicy.maxAttempts).toBe(3);
    expect(k.sortOrder).toBe(1);
    expect(k.isActive).toBe(true);
    expect(k.allowLateJoin).toBe(false);
  });

  test('rejects duplicate codes, unknown stages and models without a completed version', () => {
    expect(() =>
      validateReviewKinds(
        [
          { kindCode: 'A_REVIEW', name: 'a', stageCode: 'INITIATION' },
          { kindCode: 'a_review', name: 'b', stageCode: 'DESIGN' },
        ],
        ctx,
      ),
    ).toThrow('重复');
    expect(() =>
      validateReviewKinds([{ kindCode: 'A_REVIEW', name: 'a', stageCode: 'NOPE' }], ctx),
    ).toThrow();
    expect(() =>
      validateReviewKinds(
        [
          {
            kindCode: 'A_REVIEW',
            name: 'a',
            stageCode: 'INITIATION',
            defaultRubricCode: 'RUBRIC_B',
          },
        ],
        ctx,
      ),
    ).toThrow();
  });

  test('an active kind needs an active stage; an inactive one may keep a retired stage', () => {
    expect(() =>
      validateReviewKinds([{ kindCode: 'A_REVIEW', name: 'a', stageCode: 'OLD' }], ctx),
    ).toThrow();
    const [k] = validateReviewKinds(
      [{ kindCode: 'A_REVIEW', name: 'a', stageCode: 'OLD', isActive: false }],
      ctx,
    );
    expect(k.isActive).toBe(false);
  });

  test('a deactivated kind cannot be used for a new review', () => {
    const kind = {
      kindCode: 'A_REVIEW',
      name: '甲评审',
      stageCode: 'INITIATION',
      defaultRubricCode: null,
      defaultRetryPolicy: { allowRetry: true, maxAttempts: 3, attemptScoreCaps: [] },
      allowLateJoin: false,
      sortOrder: 1,
      isActive: true,
      revision: 1,
    };
    expect(assertReviewKindUsable(kind).kindCode).toBe('A_REVIEW');
    expect(() => assertReviewKindUsable({ ...kind, isActive: false })).toThrow('已停用');
    expect(() => assertReviewKindUsable(undefined)).toThrow('不存在');
  });
});

describe('project batches', () => {
  test('create requires a valid code and a name', () => {
    expect(normalizeProjectBatchInput({ batchCode: 'b2026_01', name: '一批' }, 'create')).toEqual({
      batchCode: 'B2026_01',
      name: '一批',
    });
    expect(() => normalizeProjectBatchInput({ batchCode: 'x', name: '一批' }, 'create')).toThrow();
    expect(() => normalizeProjectBatchInput({ batchCode: 'B1', name: ' ' }, 'create')).toThrow();
  });

  test('update leaves unspecified fields alone and clears an empty description', () => {
    expect(normalizeProjectBatchInput({ description: '  ' }, 'update')).toEqual({
      description: null,
    });
    expect(() => normalizeProjectBatchInput({ sortOrder: 0 }, 'update')).toThrow();
  });

  test('a batch has no status; any existing batch accepts projects', () => {
    const batch = {
      id: 'b1',
      batchCode: 'B1',
      name: '一批',
      description: null,
      sortOrder: 1,
      createdAt: '',
      updatedAt: '',
    };
    expect(assertBatchExists(batch).id).toBe('b1');
    expect(() => assertBatchExists(undefined)).toThrow('不存在');
  });
});

describe('project progress follows the R&D stages', () => {
  const stages = [
    { stageCode: 'INITIATION', sortOrder: 1, projectStatusLabel: '开始' },
    { stageCode: 'DESIGN', sortOrder: 2, projectStatusLabel: null },
    { stageCode: 'PRE_ACCEPTANCE', sortOrder: 4, projectStatusLabel: '研发完成' },
    { stageCode: 'FINAL_ACCEPTANCE', sortOrder: 5, projectStatusLabel: '交付' },
  ];

  test('nothing passed yet reads as not started', () => {
    expect(deriveProjectProgress(stages, new Set())).toEqual({ stageCode: null, label: '未开始' });
  });

  test('the status changes only when that stage review passes', () => {
    expect(deriveProjectProgress(stages, new Set(['INITIATION'])).label).toBe('开始');
    // 设计阶段没有设定项目状态：通过后仍显示「开始」
    expect(deriveProjectProgress(stages, new Set(['INITIATION', 'DESIGN'])).label).toBe('开始');
    expect(
      deriveProjectProgress(stages, new Set(['INITIATION', 'DESIGN', 'PRE_ACCEPTANCE'])),
    ).toEqual({ stageCode: 'PRE_ACCEPTANCE', label: '研发完成' });
    expect(deriveProjectProgress(stages, new Set(['FINAL_ACCEPTANCE'])).label).toBe('交付');
  });

  test('stage catalog keeps an optional, trimmed status label of at most 20 characters', () => {
    const [a, b] = validateOrderedStages([
      {
        stageCode: 'INITIATION',
        name: '立项',
        sortOrder: 1,
        isActive: true,
        projectStatusLabel: ' 开始 ',
      },
      { stageCode: 'DESIGN', name: '设计', sortOrder: 2, isActive: true, projectStatusLabel: '  ' },
    ]);
    expect(a.projectStatusLabel).toBe('开始');
    expect(b.projectStatusLabel).toBeNull();
    expect(() =>
      validateOrderedStages([
        {
          stageCode: 'INITIATION',
          name: '立项',
          sortOrder: 1,
          isActive: true,
          projectStatusLabel: '一二三四五六七八九十一二三四五六七八九十一',
        },
      ]),
    ).toThrow('20');
  });
});
