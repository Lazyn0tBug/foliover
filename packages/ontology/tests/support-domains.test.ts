import { describe, expect, test } from 'bun:test';
import {
  acceptanceTestResult,
  checkAction,
  checkPeopleInvariants,
  checkReviewInvariants,
  checkVersionsAppendOnly,
  documentBaselineAt,
  duplicateMonths,
  findDerivationCycle,
  missingMaterials,
  nextRoundCap,
  reviewItemStatus,
  roundsExhausted,
  startNextRound,
  terminateInitiation,
  terminateResearch,
  type RetryRule,
  type RoundDecisionContext,
  type RoundFact,
} from '../src/index.ts';

const done = (
  id: string,
  parent: string | null,
  outcome: 'PASSED' | 'FAILED',
  isRevoked = false,
): RoundFact => ({
  id,
  parentRoundId: parent,
  lifecycle: 'COMPLETED',
  outcome,
  isRevoked,
});

const DESIGN: RetryRule = {
  maxRounds: 3,
  caps: [null, 85, 85],
  onExhausted: 'RESEARCH_TERMINATED',
};
const ACCEPTANCE: RetryRule = {
  maxRounds: 2,
  caps: [null, 80],
  onExhausted: 'RESEARCH_TERMINATED',
};
const INITIATION: RetryRule = { maxRounds: null, caps: [], onExhausted: 'NONE' };

describe('评审项的状态与再评规则', () => {
  test('按有效链的最后一轮推出状态；判定的结局优先', () => {
    expect(reviewItemStatus([], null)).toBe('PENDING');
    expect(
      reviewItemStatus(
        [{ ...done('R1', null, 'FAILED'), lifecycle: 'SCORING', outcome: null }],
        null,
      ),
    ).toBe('IN_REVIEW');
    expect(reviewItemStatus([done('R1', null, 'FAILED')], null)).toBe('FAILED_ROUND');
    expect(reviewItemStatus([done('R1', null, 'FAILED'), done('R2', 'R1', 'PASSED')], null)).toBe(
      'PASSED',
    );
    expect(reviewItemStatus([done('R1', null, 'FAILED')], 'INITIATION_TERMINATED')).toBe(
      'INITIATION_TERMINATED',
    );
  });

  test('系统设计评审第二、三次上限 85；初验终验第二次上限 80；立项不设上限', () => {
    expect(nextRoundCap(DESIGN, [])).toEqual({ seq: 1, cap: null });
    expect(nextRoundCap(DESIGN, [done('R1', null, 'FAILED')])).toEqual({ seq: 2, cap: 85 });
    expect(nextRoundCap(ACCEPTANCE, [done('R1', null, 'FAILED')])).toEqual({ seq: 2, cap: 80 });
    expect(
      nextRoundCap(INITIATION, [done('R1', null, 'FAILED'), done('R2', 'R1', 'FAILED')]),
    ).toEqual({ seq: 3, cap: null });
  });

  test('撤回的轮次不计次数；次数用尽且最后一轮未通过才算用尽', () => {
    const two = [done('R1', null, 'FAILED'), done('R2', 'R1', 'FAILED')];
    expect(roundsExhausted(ACCEPTANCE, two)).toBe(true);
    expect(roundsExhausted(DESIGN, two)).toBe(false);
    expect(
      roundsExhausted(ACCEPTANCE, [done('R1', null, 'FAILED'), done('R2a', 'R1', 'FAILED', true)]),
    ).toBe(false);
    expect(roundsExhausted(INITIATION, [...two, done('R3', 'R2', 'FAILED')])).toBe(false);
  });

  test('再评、判定终止立项与判定研发中止按评审类型拦截', () => {
    const ctx = (
      rule: RetryRule,
      rounds: RoundFact[],
      isInitiationReview = false,
    ): RoundDecisionContext => ({
      isInitiationReview,
      rule,
      rounds,
      terminated: false,
      reasonGiven: true,
    });
    const two = [done('R1', null, 'FAILED'), done('R2', 'R1', 'FAILED')];
    expect(checkAction(startNextRound, ctx(ACCEPTANCE, two)).blocked.map((b) => b.id)).toEqual([
      'notExhausted',
    ]);
    expect(checkAction(startNextRound, ctx(DESIGN, two)).allowed).toBe(true);
    expect(checkAction(terminateResearch, ctx(ACCEPTANCE, two)).allowed).toBe(true);
    expect(checkAction(terminateResearch, ctx(DESIGN, two)).blocked.map((b) => b.id)).toEqual([
      'exhausted',
    ]);
    expect(checkAction(terminateResearch, ctx(INITIATION, two, true)).allowed).toBe(false);
    expect(checkAction(terminateInitiation, ctx(INITIATION, two, true)).allowed).toBe(true);
    expect(checkAction(terminateInitiation, ctx(DESIGN, two)).blocked.map((b) => b.id)).toEqual([
      'initiationReview',
    ]);
  });

  test('评审的不变量：每轮一份打分、一条有效链、上限与规则一致、验收评审不撤回', () => {
    const rounds = [
      { ...done('R1', null, 'FAILED'), reviewItemId: 'I1', scoreCap: null },
      { ...done('R2', 'R1', 'FAILED'), reviewItemId: 'I1', scoreCap: 80 },
    ];
    expect(
      checkReviewInvariants({ rule: ACCEPTANCE, allowRevoke: false, rounds, scores: [] }),
    ).toEqual([]);
    const bad = checkReviewInvariants({
      rule: ACCEPTANCE,
      allowRevoke: false,
      rounds: [
        { ...done('R1', null, 'FAILED'), reviewItemId: 'I1', scoreCap: null },
        { ...done('R2', 'R1', 'FAILED'), reviewItemId: 'I1', scoreCap: 85 },
        { ...done('R2b', 'R1', 'FAILED'), reviewItemId: 'I1', scoreCap: 80 },
        { ...done('R2c', 'R1', 'FAILED', true), reviewItemId: 'I1', scoreCap: 80 },
      ],
      scores: [
        { roundId: 'R1', expertId: 'e1' },
        { roundId: 'R1', expertId: 'e1' },
      ],
    }).map((v) => v.rule);
    expect(new Set(bad)).toEqual(
      new Set(['scoreUnique', 'oneActiveNext', 'roundsWithinRule', 'acceptanceNotRevoked']),
    );
  });
});

describe('检查', () => {
  test('初验测试以最近一轮静态、动态都通过为全部通过', () => {
    const items = ['STATIC', 'DYNAMIC'];
    expect(acceptanceTestResult([], items)).toBe('FAILED');
    const first = { seq: 1, results: { STATIC: '通过', DYNAMIC: '未通过' } };
    expect(acceptanceTestResult([first], items)).toBe('FAILED');
    expect(
      acceptanceTestResult(
        [first, { seq: 2, results: { STATIC: '通过', DYNAMIC: '通过' } }],
        items,
      ),
    ).toBe('PASSED');
  });

  test('同一个月报检查每月至多一个轮次', () => {
    expect(
      duplicateMonths([
        { checkId: 'M', month: '2026-11' },
        { checkId: 'M', month: '2026-12' },
        { checkId: 'M', month: '2026-12' },
        { checkId: 'T', month: null },
      ]),
    ).toEqual(['2026-12']);
  });
});

describe('材料', () => {
  const versions = [
    { key: 'P1/设计', versionNo: 1, uploadedAt: '2026-10-01' },
    { key: 'P1/设计', versionNo: 2, uploadedAt: '2026-11-01' },
    { key: 'P1/月报', versionNo: 1, uploadedAt: '2026-11-15' },
  ];

  test('齐缺只列必需而未提交的条目；任意时刻的文档基线取当时最新的版本', () => {
    const entries = [
      { id: 'E1', name: '系统设计文档', required: true },
      { id: 'E2', name: '补充说明', required: false },
      { id: 'E3', name: '签字材料', required: true },
    ];
    expect(missingMaterials(entries, new Set(['E1']))).toEqual(['签字材料']);
    expect(documentBaselineAt(versions, '2026-10-15').map((v) => v.versionNo)).toEqual([1]);
    expect(
      documentBaselineAt(versions, '2026-12-01').map((v) => `${v.key}@${v.versionNo}`),
    ).toEqual(['P1/设计@2', 'P1/月报@1']);
  });

  test('版本只增：版本号没有随上传递增即报出', () => {
    expect(checkVersionsAppendOnly(versions)).toEqual([]);
    expect(
      checkVersionsAppendOnly([
        ...versions,
        { key: 'P1/设计', versionNo: 2, uploadedAt: '2026-12-01' },
      ]),
    ).toEqual(['P1/设计']);
  });
});

describe('人员与能力', () => {
  test('每个人员恰有一个账号，系统管理员没有专家身份', () => {
    expect(
      checkPeopleInvariants({
        persons: [
          { id: 'a', isExpert: true },
          { id: 'b', isExpert: false },
        ],
        accounts: [
          { id: 'A', personId: 'a', isSysAdmin: false },
          { id: 'B', personId: 'b', isSysAdmin: true },
        ],
      }),
    ).toEqual([]);
    expect(
      checkPeopleInvariants({
        persons: [
          { id: 'a', isExpert: true },
          { id: 'c', isExpert: false },
        ],
        accounts: [{ id: 'A', personId: 'a', isSysAdmin: true }],
      }),
    ).toEqual(['人员 c 有 0 个账号', '系统管理员账号 A 的人员有专家身份']);
  });

  test('能力的派生关系成环时找出环', () => {
    expect(
      findDerivationCycle([
        { from: 'C2', to: 'C1', type: 'DERIVED_FROM' },
        { from: 'C3', to: 'C1', type: 'DEPENDS_ON' },
      ]),
    ).toEqual([]);
    expect(
      findDerivationCycle([
        { from: 'C1', to: 'C2', type: 'DERIVED_FROM' },
        { from: 'C2', to: 'C3', type: 'DERIVED_FROM' },
        { from: 'C3', to: 'C1', type: 'DERIVED_FROM' },
      ]),
    ).toEqual(['C1', 'C2', 'C3', 'C1']);
  });
});
