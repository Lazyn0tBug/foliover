import { describe, expect, test } from 'bun:test';
import {
  acceptanceTestResult,
  checkAction,
  confirmReview,
  checkPeopleInvariants,
  checkReviewInvariants,
  checkVersionsAppendOnly,
  duplicateMonths,
  findDerivationCycle,
  nextRoundCap,
  reviewItemStatus,
  roundsExhausted,
  startNextRound,
  type ReviewRule,
  type RoundConfirmContext,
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

const DESIGN: ReviewRule = {
  nature: 'DECISIVE',
  maxRounds: 3,
  caps: [null, 85, 85],
  confirmBasis: 'SCORE_RESULT',
};
const ACCEPTANCE: ReviewRule = {
  nature: 'DECISIVE',
  maxRounds: 2,
  caps: [null, 80],
  confirmBasis: 'SIGNED_MATERIAL',
};
const ADVISORY: ReviewRule = {
  nature: 'ADVISORY',
  maxRounds: null,
  caps: [],
  confirmBasis: 'SCORE_RESULT',
};

describe('评审项的状态与评审规则', () => {
  test('按有效链的最后一轮推出状态；次数用尽在各环节相同', () => {
    expect(reviewItemStatus(ACCEPTANCE, [])).toBe('PENDING');
    expect(
      reviewItemStatus(ACCEPTANCE, [
        { ...done('R1', null, 'FAILED'), lifecycle: 'PREPARING', outcome: null },
      ]),
    ).toBe('IN_REVIEW');
    expect(
      reviewItemStatus(ACCEPTANCE, [
        { ...done('R1', null, 'FAILED'), lifecycle: 'SCORING', outcome: null },
      ]),
    ).toBe('IN_REVIEW');
    expect(reviewItemStatus(ACCEPTANCE, [done('R1', null, 'FAILED')])).toBe('FAILED_ROUND');
    const two = [done('R1', null, 'FAILED'), done('R2', 'R1', 'FAILED')];
    expect(reviewItemStatus(ACCEPTANCE, two)).toBe('ROUNDS_EXHAUSTED');
    expect(reviewItemStatus(DESIGN, two)).toBe('FAILED_ROUND');
    expect(
      reviewItemStatus(ACCEPTANCE, [done('R1', null, 'FAILED'), done('R2', 'R1', 'PASSED')]),
    ).toBe('PASSED');
    // 建议性评审：每次给出是否通过，不限次数，不会次数用尽
    const many = [
      done('R1', null, 'FAILED'),
      done('R2', 'R1', 'FAILED'),
      done('R3', 'R2', 'FAILED'),
    ];
    expect(reviewItemStatus(ADVISORY, many)).toBe('FAILED_ROUND');
    expect(roundsExhausted(ADVISORY, many)).toBe(false);
    expect(reviewItemStatus(ADVISORY, [done('R1', null, 'PASSED')])).toBe('PASSED');
  });

  test('系统设计评审第二、三次上限 85；验收评审第二次上限 80', () => {
    expect(nextRoundCap(DESIGN, [])).toEqual({ seq: 1, cap: null });
    expect(nextRoundCap(DESIGN, [done('R1', null, 'FAILED')])).toEqual({ seq: 2, cap: 85 });
    expect(nextRoundCap(ACCEPTANCE, [done('R1', null, 'FAILED')])).toEqual({ seq: 2, cap: 80 });
  });

  test('撤回的轮次不计次数；次数用尽且最后一轮未通过才算用尽', () => {
    const two = [done('R1', null, 'FAILED'), done('R2', 'R1', 'FAILED')];
    expect(roundsExhausted(ACCEPTANCE, two)).toBe(true);
    expect(roundsExhausted(DESIGN, two)).toBe(false);
    expect(
      roundsExhausted(ACCEPTANCE, [done('R1', null, 'FAILED'), done('R2a', 'R1', 'FAILED', true)]),
    ).toBe(false);
  });

  test('再评按次数拦截（建议性评审不限）；评审确认按轮次，签字材料按确认依据要求', () => {
    const ctx = (rule: ReviewRule, rounds: RoundFact[]): RoundDecisionContext => ({
      rule,
      rounds,
      scheduled: true,
    });
    const two = [done('R1', null, 'FAILED'), done('R2', 'R1', 'FAILED')];
    expect(checkAction(startNextRound, ctx(ACCEPTANCE, two)).blocked.map((b) => b.id)).toEqual([
      'notExhausted',
    ]);
    expect(checkAction(startNextRound, ctx(DESIGN, two)).allowed).toBe(true);
    expect(
      checkAction(startNextRound, ctx(ADVISORY, [done('R1', null, 'FAILED')])).blocked.map(
        (b) => b.id,
      ),
    ).toEqual([]);
    const confirm = (
      rule: ReviewRule,
      round: RoundFact,
      signedMaterialProvided = true,
    ): RoundConfirmContext => ({ rule, round, signedMaterialProvided });
    // 每一轮出分后都确认，未通过的也确认
    expect(
      checkAction(confirmReview, confirm(ACCEPTANCE, done('R1', null, 'FAILED'))).allowed,
    ).toBe(true);
    expect(
      checkAction(
        confirmReview,
        confirm(ACCEPTANCE, done('R1', null, 'PASSED'), false),
      ).blocked.map((b) => b.id),
    ).toEqual(['signedMaterial']);
    expect(
      checkAction(confirmReview, confirm(ACCEPTANCE, done('R1', null, 'PASSED', true))).blocked.map(
        (b) => b.id,
      ),
    ).toEqual(['roundScored']);
    const scoring: RoundFact = {
      ...done('R1', null, 'PASSED'),
      lifecycle: 'SCORING',
      outcome: null,
    };
    expect(checkAction(confirmReview, confirm(ADVISORY, scoring)).blocked.map((b) => b.id)).toEqual(
      ['roundScored'],
    );
    expect(
      checkAction(confirmReview, confirm(ADVISORY, done('R1', null, 'PASSED'), false)).allowed,
    ).toBe(true);
  });

  test('评审的不变量：每轮一份打分、一条有效链、次数与上限符合评审规则', () => {
    const r = (x: RoundFact, scoreCap: number | null) => ({
      ...x,
      reviewItemId: 'I1',
      scoreCap,
    });
    const rounds = [r(done('R1', null, 'FAILED'), null), r(done('R2', 'R1', 'FAILED'), 80)];
    expect(checkReviewInvariants({ rule: ACCEPTANCE, rounds, scores: [] })).toEqual([]);
    expect(
      checkReviewInvariants({
        rule: ACCEPTANCE,
        rounds: [r(done('R1', null, 'FAILED', true), null), r(done('R1b', null, 'FAILED'), null)],
        scores: [],
      }),
    ).toEqual([]);
    const bad = checkReviewInvariants({
      rule: ACCEPTANCE,
      rounds: [
        r(done('R1', null, 'FAILED'), null),
        r(done('R2', 'R1', 'FAILED'), 85),
        r(done('R2b', 'R1', 'FAILED'), 80),
        r(done('R2c', 'R1', 'FAILED', true), 80),
      ],
      scores: [
        { roundId: 'R1', expertId: 'e1' },
        { roundId: 'R1', expertId: 'e1' },
      ],
    }).map((v) => v.rule);
    expect(new Set(bad)).toEqual(new Set(['scoreUnique', 'oneActiveNext', 'roundsWithinRule']));
    // 建议性评审不限次数，也不设上限
    const advisoryRounds = [1, 2, 3, 4].map((n) =>
      r(done(`A${n}`, n === 1 ? null : `A${n - 1}`, 'FAILED'), null),
    );
    expect(checkReviewInvariants({ rule: ADVISORY, rounds: advisoryRounds, scores: [] })).toEqual(
      [],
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
  test('人员：账号一对一、领导不兼任、兼任冲突按范围处理', () => {
    const base = {
      persons: [
        { id: 'L', roles: ['LEADER'] as const },
        { id: 'A', roles: ['BIZ_ADMIN', 'EXPERT'] as const },
        { id: 'E', roles: ['EXPERT'] as const },
        { id: 'M', roles: [] as const },
      ],
      accounts: ['L', 'A', 'E', 'M'].map((id) => ({ id: `acc-${id}`, personId: id })),
      members: [
        { personId: 'M', projectId: 'P1', projectSetId: 'S1' },
        { personId: 'E', projectId: 'P9', projectSetId: 'S2' },
      ],
      reviews: [
        {
          id: 'R',
          projectSetId: 'S1',
          organizerId: 'A',
          assignments: [{ expertId: 'E', projectIds: ['P1'] }],
        },
      ],
    };
    expect(checkPeopleInvariants(base)).toEqual([]);
    expect(
      checkPeopleInvariants({
        ...base,
        persons: [...base.persons, { id: 'X', roles: ['LEADER', 'EXPERT'] as const }],
        members: [...base.members, { personId: 'E', projectId: 'P1', projectSetId: 'S1' }],
        reviews: [
          {
            id: 'R2',
            projectSetId: 'S1',
            organizerId: 'M',
            assignments: [{ expertId: 'M', projectIds: [] }],
          },
        ],
      }),
    ).toEqual([
      '人员 X 有 0 个账号',
      '领导 X 兼任了其他业务角色',
      '评审 R2 的组织人是本项目集的项目人员',
      '评审 R2 的组织人担任了专家',
    ]);
    expect(
      checkPeopleInvariants({
        ...base,
        members: [...base.members, { personId: 'E', projectId: 'P1', projectSetId: 'S1' }],
      }),
    ).toEqual(['专家 E 被分派了本人所在的项目 P1']);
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
