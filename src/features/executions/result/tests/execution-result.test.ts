import { describe, expect, test } from 'bun:test';
import type {
  ItemScoreDTO,
  OverallItemScoreDTO,
} from '../../../../../packages/rubric-core/src/index.ts';
import {
  expertCell,
  failedPassTitles,
  finalScoreNote,
  overallCell,
  resultPageMode,
  submissionSummary,
  sumScores,
  type ProgressExpert,
} from '../execution-result.ts';

const ov = (p: Partial<OverallItemScoreDTO>): OverallItemScoreDTO => ({
  itemId: 'i1',
  comment: '',
  source: 'SUBJECTIVE',
  itemType: 'SCORE',
  ...p,
});
const entry = (p: Partial<ItemScoreDTO>): ItemScoreDTO => ({ itemId: 'i1', comment: '', ...p });
const expert = (p: Partial<ProgressExpert>) =>
  ({ assignStatus: 'ASSIGNED', submitted: false, userId: 'u', ...p }) as ProgressExpert;

describe('resultPageMode', () => {
  test('打分中：能编排看进度，不能编排禁止查看', () => {
    const exec = { isRevoked: false, lifecycleStatus: 'SCORING' as const };
    expect(resultPageMode(exec, true)).toBe('progress');
    expect(resultPageMode(exec, false)).toBe('forbidden');
  });
  test('打分中已撤回（中止）的节点看结果，不受编排权限限制', () => {
    expect(resultPageMode({ isRevoked: true, lifecycleStatus: 'SCORING' }, false)).toBe('result');
  });
  test('筹备中不读数据，已出分读结果', () => {
    expect(resultPageMode({ isRevoked: false, lifecycleStatus: 'PREPARING' }, true)).toBe(
      'preparing',
    );
    expect(resultPageMode({ isRevoked: false, lifecycleStatus: 'COMPLETED' }, false)).toBe(
      'result',
    );
  });
});

describe('submissionSummary', () => {
  test('被更换的指派不计入', () => {
    const s = submissionSummary([
      expert({ userId: 'a', submitted: true }),
      expert({ userId: 'b', assignStatus: 'REPLACED', submitted: false }),
      expert({ userId: 'c', submitted: true }),
    ]);
    expect(s).toEqual({
      activeCount: 2,
      submittedCount: 2,
      allSubmitted: true,
      activeUserIds: ['a', 'c'],
    });
  });
  test('有人未提交或没有有效指派时不算全部提交', () => {
    expect(submissionSummary([expert({ submitted: true }), expert({})]).allSubmitted).toBe(false);
    expect(submissionSummary([]).allSubmitted).toBe(false);
  });
});

describe('overallCell', () => {
  test('缺项与不适用', () => {
    expect(overallCell(undefined)).toBe('—');
    expect(overallCell(ov({ notApplicable: true, score: 3 }))).toBe('不适用（按 3 分计）');
    expect(overallCell(ov({ notApplicable: true }))).toBe('不适用（按 0 分计）');
    expect(overallCell(ov({ notApplicable: true, itemType: 'PASS_FAIL' }))).toBe('不适用');
  });
  test('计分项带满分，通过项带票数', () => {
    expect(overallCell(ov({ score: 8, maxScore: 10 }))).toBe('8 / 10');
    expect(overallCell(ov({}))).toBe('—');
    expect(
      overallCell(ov({ itemType: 'PASS_FAIL', passed: false, votes: { passed: 1, total: 3 } })),
    ).toBe('不通过（1/3 票通过）');
    expect(overallCell(ov({ itemType: 'PASS_FAIL', passed: true }))).toBe('通过');
    expect(overallCell(ov({ itemType: 'TEXT' }))).toBe('');
  });
});

describe('expertCell', () => {
  test('按种类显示', () => {
    expect(expertCell('SCORE', undefined)).toBe('—');
    expect(expertCell('SCORE', entry({ score: 0 }))).toBe('0');
    expect(expertCell('SCORE', entry({}))).toBe('—');
    expect(expertCell('PASS_FAIL', entry({ passed: true }))).toBe('通过');
    expect(expertCell('PASS_FAIL', entry({}))).toBe('不通过');
    expect(expertCell('TEXT', entry({ comment: 'x' }))).toBe('');
  });
});

describe('sumScores', () => {
  test('只加有分数的项，保留两位小数', () => {
    expect(sumScores([entry({ score: 1.111 }), entry({ score: 2.222 }), entry({})])).toBe(3.33);
  });
  test('一项都没打时显示「—」', () => {
    expect(sumScores(undefined)).toBe('—');
    expect(sumScores([entry({ passed: true })])).toBe('—');
  });
});

describe('failedPassTitles', () => {
  test('按评分模型顺序列出未通过的通过项', () => {
    const rubric = {
      dimensions: [
        {
          items: [
            { itemId: 'a', title: '甲' },
            { itemId: 'b', title: '乙' },
          ],
        },
        { items: [{ itemId: 'c', title: '丙' }] },
      ],
    } as unknown as Parameters<typeof failedPassTitles>[0];
    expect(failedPassTitles(rubric, ['c', 'a'])).toEqual(['甲', '丙']);
    expect(failedPassTitles(rubric, [])).toEqual([]);
  });
});

describe('finalScoreNote', () => {
  test('截断、有满分、都没有', () => {
    expect(finalScoreNote({ capped: true, totalScore: 105, scoreCap: 90, maxScoreSum: 100 })).toBe(
      '（总分 105，按本轮上限 90 截断）',
    );
    expect(
      finalScoreNote({ capped: false, totalScore: 80, scoreCap: null, maxScoreSum: 100 }),
    ).toBe('（总满分 100）');
    expect(
      finalScoreNote({ capped: false, totalScore: null, scoreCap: null, maxScoreSum: null }),
    ).toBe('');
  });
});
