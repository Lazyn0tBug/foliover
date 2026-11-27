import { describe, expect, test } from 'bun:test';
import {
  RubricSchema,
  buildSubmissionValidator,
  calculateItemAverages,
  calculateRoundResult,
  calculateSubmissionTotal,
  parseSopAnchors,
  removeSopAnchor,
  resolveRoundScoreCap,
  simulateScoringRule,
  upsertSopAnchor,
  type ScoringRubricSchemaDTO,
} from '../src/index.ts';

const validRubric: ScoringRubricSchemaDTO = {
  schemaVersion: '1.0',
  maxTotalScore: 100,
  scoreStep: 0.5,
  requireOverallComment: true,
  scoringRule: {
    maxRounds: 3,
    roundScoreCaps: [100, 85, 85],
    passScore: 85,
  },
  dimensions: [
    {
      dimensionId: 'dim_arch',
      title: '系统架构',
      maxScore: 60,
      items: [
        {
          itemId: 'arch_01',
          title: '总体架构与高可用',
          categoryTag: 'ARCHITECTURE',
          maxScore: 30,
          requireCommentBelowRatio: 0.8,
          sopAnchor: 'arch_01',
        },
        {
          itemId: 'arch_02',
          title: '技术选型合规性',
          categoryTag: 'TECH_STACK',
          maxScore: 30,
          requireCommentBelowRatio: 0.8,
          sopAnchor: 'arch_02',
        },
      ],
    },
    {
      dimensionId: 'dim_sec',
      title: '安全合规',
      maxScore: 40,
      items: [
        {
          itemId: 'sec_01',
          title: '内网安全与鉴权',
          categoryTag: 'SECURITY',
          maxScore: 40,
          requireCommentBelowRatio: 0.8,
          sopAnchor: 'sec_01',
        },
      ],
    },
  ],
};

describe('@foliover/rubric-core', () => {
  test('RubricSchema validates a well-formed 100-point rubric', () => {
    const res = RubricSchema.safeParse(validRubric);
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  test('RubricSchema rejects non-100 dimension sum, duplicate itemId, and invalid scoringRule', () => {
    const broken = structuredClone(validRubric);
    broken.dimensions[1].maxScore = 35;
    broken.dimensions[1].items[0].itemId = 'arch_01'; // duplicate
    broken.scoringRule.roundScoreCaps = [100, 85]; // length mismatch
    const res = RubricSchema.safeParse(broken);
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBeGreaterThanOrEqual(3);
  });

  test('resolveRoundScoreCap & calculateRoundResult handle half-up rounding and capping', () => {
    expect(resolveRoundScoreCap(validRubric.scoringRule, 1)).toBe(100);
    expect(resolveRoundScoreCap(validRubric.scoringRule, 2)).toBe(85);
    expect(() => resolveRoundScoreCap(validRubric.scoringRule, 4)).toThrow();

    // (90 + 91 + 90) / 3 = 90.3333 -> 90.33, capped at 85 -> passed
    const r2 = calculateRoundResult([90, 91, 90], 85, 85);
    expect(r2.avgScore).toBe(90.33);
    expect(r2.finalScore).toBe(85);
    expect(r2.capped).toBe(true);
    expect(r2.passed).toBe(true);

    // Half-up check: (84.5 + 85.0 + 85.505 -> wait: 85 + 85 + 84.5) / 3 = 84.8333, (80 + 81) / 2 = 80.5, (10 + 10 + 10.015)
    // 100 / 3 = 33.33, 200 / 3 = 66.67, (85 + 85 + 85.015?): test (80.00 + 80.01) / 2 = 80.005 -> 80.01
    const halfUp = calculateRoundResult([80, 80.01], 100, 85);
    expect(halfUp.avgScore).toBe(80.01);
    expect(halfUp.passed).toBe(false);
  });

  test('simulateScoringRule produces canonical cases including TERMINATED', () => {
    const cases = simulateScoringRule(validRubric.scoringRule);
    expect(cases.length).toBe(5);
    expect(cases.some((c) => c.capped)).toBe(true);
    expect(cases.some((c) => c.taskResult === 'TERMINATED')).toBe(true);
  });

  test('buildSubmissionValidator enforces step and low-score comment rule', () => {
    const validator = buildSubmissionValidator(validRubric);
    const fail = validator.validateSubmit(
      {
        dimensions: [
          {
            dimensionId: 'dim_arch',
            items: [
              { itemId: 'arch_01', score: 20, comment: '' }, // 20 / 30 < 0.8 -> comment required
              { itemId: 'arch_02', score: 28, comment: '' },
            ],
          },
          {
            dimensionId: 'dim_sec',
            items: [{ itemId: 'sec_01', score: 36, comment: '' }],
          },
        ],
      },
      '总体可以',
    );
    expect(fail.valid).toBe(false);
    expect(fail.issues.some((i) => i.field === 'item.arch_01.comment')).toBe(true);

    const okScores = {
      dimensions: [
        {
          dimensionId: 'dim_arch',
          items: [
            { itemId: 'arch_01', score: 20, comment: '缺少多活容灾演练记录' },
            { itemId: 'arch_02', score: 28.5, comment: '' },
          ],
        },
        {
          dimensionId: 'dim_sec',
          items: [{ itemId: 'sec_01', score: 36.5, comment: '' }],
        },
      ],
    };
    expect(validator.validateSubmit(okScores, '建议补充容灾方案').valid).toBe(true);
    expect(calculateSubmissionTotal(validRubric, okScores)).toBe(85);

    const avgs = calculateItemAverages(validRubric, [okScores]);
    expect(avgs.itemAverages[0].avgScore).toBe(20);
    expect(avgs.dimensionAverages[0].avgScore).toBe(48.5);
  });

  test('parseSopAnchors / upsertSopAnchor / removeSopAnchor roundtrip', () => {
    const sop = `<!-- item:arch_01 -->\n### 架构\n- 优：清晰\n\n<!-- item:sec_01 -->\n### 安全\n- 优：合规`;
    const parsed = parseSopAnchors(sop);
    expect(parsed.arch_01).toContain('清晰');
    expect(parsed.sec_01).toContain('合规');

    const updated = upsertSopAnchor(sop, 'arch_01', '### 架构\n- 更新内容');
    expect(parseSopAnchors(updated).arch_01).toContain('更新内容');

    const removed = removeSopAnchor(updated, 'sec_01');
    expect(parseSopAnchors(removed).sec_01).toBeUndefined();
  });
});
