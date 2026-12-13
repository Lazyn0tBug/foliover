import { describe, expect, test } from 'bun:test';
import {
  HybridRubricSchema,
  buildHybridSubmissionValidator,
  calculateHybridSubmissionTotal,
  evaluateExecutionVerdict,
  simulateRubricVerdict,
  type HybridRubricSchemaDTO,
} from '../src/index.ts';

const hybridSchema: HybridRubricSchemaDTO = {
  schemaVersion: '2.0',
  scoreStep: 0.5,
  requireOverallComment: true,
  verdictRule: {
    evaluationMode: 'HYBRID',
    requireAllGateItemsPass: true,
    totalTargetScore: 100,
    passScore: 80,
    normalizeToTarget: true,
    customSummaryNote: '总分折算百分制 >= 80 且一票否决与阈值项全部达标',
  },
  defaultRetryPolicy: {
    allowRetry: true,
    maxAttempts: 2,
    attemptScoreCaps: [100, 85],
  },
  dimensions: [
    {
      dimensionId: 'dim_tech',
      title: '技术架构（原始满分 50，折算 100 分）',
      maxScore: 50,
      items: [
        {
          itemId: 'tech_arch',
          title: '架构合理性',
          itemType: 'SCORE',
          categoryTag: 'ARCH',
          sopAnchor: 'tech_arch',
          aggregationRule: 'MEAN',
          maxScore: 30,
          requireCommentBelowRatio: 0.8,
        },
        {
          itemId: 'tech_scale',
          title: '扩展性与可维护性',
          itemType: 'SCORE',
          categoryTag: 'ARCH',
          sopAnchor: 'tech_scale',
          aggregationRule: 'MEAN',
          maxScore: 20,
          requireCommentBelowRatio: 0.8,
        },
      ],
    },
    {
      dimensionId: 'dim_gates',
      title: '合规门禁与质量指标',
      items: [
        {
          itemId: 'sec_veto',
          title: '无高危安全漏洞',
          itemType: 'PASS_FAIL',
          sopAnchor: 'sec_veto',
          isVeto: true,
          isGate: true,
          requireCommentWhenFailed: true,
          aggregationRule: 'UNANIMOUS_PASS',
        },
        {
          itemId: 'unit_cov',
          title: '核心单元测试覆盖率',
          itemType: 'THRESHOLD',
          sopAnchor: 'unit_cov',
          isGate: true,
          aggregationRule: 'AVG_THEN_COMPARE',
          operator: '>=',
          targetValue: 80,
          unit: '%',
        },
        {
          itemId: 'risk_notes',
          title: '主要风险与改进建议',
          itemType: 'TEXT',
          sopAnchor: 'risk_notes',
          aggregationRule: 'COLLECT_COMMENTS',
          required: true,
        },
      ],
    },
  ],
};

describe('@foliover/rubric-core v5.3 heterogeneous engine', () => {
  test('HybridRubricSchema validates mixed SCORE/PASS_FAIL/THRESHOLD/TEXT schema and rejects invalid rules', () => {
    const ok = HybridRubricSchema.safeParse(hybridSchema);
    expect(ok.valid).toBe(true);
    expect(ok.errors).toEqual([]);

    const bad = structuredClone(hybridSchema);
    bad.dimensions[0].items[0].aggregationRule = 'UNANIMOUS_PASS'; // SCORE cannot use UNANIMOUS_PASS
    bad.dimensions[1].items[2].isVeto = true; // TEXT cannot be veto
    bad.dimensions[1].items[0].itemId = 'tech_arch'; // duplicate itemId
    bad.verdictRule.passScore = 120; // exceeds normalized totalTargetScore 100

    const res = HybridRubricSchema.safeParse(bad);
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBeGreaterThanOrEqual(4);
  });

  test('buildHybridSubmissionValidator enforces heterogeneous item inputs and failure reasons', () => {
    const validator = buildHybridSubmissionValidator(hybridSchema);

    const invalid = validator.validateSubmit(
      {
        items: [
          { itemId: 'tech_arch', scoreValue: 20, comment: '' }, // 20/30 < 0.8 requires comment
          { itemId: 'tech_scale', scoreValue: 18, comment: '' },
          { itemId: 'sec_veto', passedValue: false, comment: '' }, // failed PASS_FAIL requires comment
          { itemId: 'unit_cov', metricValue: 75, comment: '' }, // 75 < 80 requires comment
          { itemId: 'risk_notes', comment: '' }, // required TEXT
        ],
      },
      '',
    );
    expect(invalid.valid).toBe(false);
    expect(invalid.issues.map((i) => i.field)).toEqual([
      'item.tech_arch.comment',
      'item.sec_veto.comment',
      'item.unit_cov.comment',
      'item.risk_notes.comment',
      'overallComment',
    ]);

    const validRes = validator.validateSubmit(
      {
        items: [
          { itemId: 'tech_arch', scoreValue: 25, comment: '' },
          { itemId: 'tech_scale', scoreValue: 18, comment: '' },
          { itemId: 'sec_veto', passedValue: true, comment: '' },
          { itemId: 'unit_cov', metricValue: 85.5, comment: '' },
          { itemId: 'risk_notes', comment: '建议补充压测报告' },
        ],
      },
      '整体符合立项要求',
    );
    expect(validRes.valid).toBe(true);
    expect(
      calculateHybridSubmissionTotal(hybridSchema, {
        items: [
          { itemId: 'tech_arch', scoreValue: 25, comment: '' },
          { itemId: 'tech_scale', scoreValue: 18, comment: '' },
        ],
      }),
    ).toEqual({ rawScoreSum: 43, normalizedScore: 86 });
  });

  test('evaluateExecutionVerdict enforces one-vote veto even when score exceeds passScore', () => {
    const res = evaluateExecutionVerdict({
      schema: hybridSchema,
      retryPolicy: hybridSchema.defaultRetryPolicy,
      depth: 1,
      submissions: [
        {
          expertId: 'exp_1',
          responses: {
            items: [
              { itemId: 'tech_arch', scoreValue: 28, comment: '' },
              { itemId: 'tech_scale', scoreValue: 19, comment: '' },
              { itemId: 'sec_veto', passedValue: true, comment: '' },
              { itemId: 'unit_cov', metricValue: 82, comment: '' },
              { itemId: 'risk_notes', comment: '意见1' },
            ],
          },
        },
        {
          expertId: 'exp_2',
          responses: {
            items: [
              { itemId: 'tech_arch', scoreValue: 27, comment: '' },
              { itemId: 'tech_scale', scoreValue: 18, comment: '' },
              { itemId: 'sec_veto', passedValue: false, comment: '存在未授权接口风险' },
              { itemId: 'unit_cov', metricValue: 84, comment: '' },
              { itemId: 'risk_notes', comment: '意见2' },
            ],
          },
        },
      ],
    });

    // Avg raw = (47 + 45) / 2 = 46 -> normalized 92 >= 80, but veto failed!
    expect(res.normalizedScore).toBe(92);
    expect(res.scorePassed).toBe(true);
    expect(res.gatePassed).toBe(false);
    expect(res.passed).toBe(false);
    expect(res.failedGateItemIds).toEqual(['sec_veto']);
    expect(res.outcome).toBe('FAILED_RETRYABLE');
  });

  test('evaluateExecutionVerdict handles AVG_THEN_COMPARE, capping, and FAILED_FINAL at maxAttempts', () => {
    // At depth 2, scoreCap = 85; raw avg = (46 + 46)/2 = 46 -> normalized 92 -> capped at 85 >= 80
    // unit_cov avg = (76 + 84)/2 = 80 >= 80 -> PASS!
    const passAtDepth2 = evaluateExecutionVerdict({
      schema: hybridSchema,
      retryPolicy: hybridSchema.defaultRetryPolicy,
      depth: 2,
      submissions: [
        {
          expertId: 'exp_1',
          responses: {
            items: [
              { itemId: 'tech_arch', scoreValue: 28, comment: '' },
              { itemId: 'tech_scale', scoreValue: 18, comment: '' },
              { itemId: 'sec_veto', passedValue: true, comment: '' },
              { itemId: 'unit_cov', metricValue: 76, comment: '略低' },
              { itemId: 'risk_notes', comment: 'ok' },
            ],
          },
        },
        {
          expertId: 'exp_2',
          responses: {
            items: [
              { itemId: 'tech_arch', scoreValue: 28, comment: '' },
              { itemId: 'tech_scale', scoreValue: 18, comment: '' },
              { itemId: 'sec_veto', passedValue: true, comment: '' },
              { itemId: 'unit_cov', metricValue: 84, comment: '' },
              { itemId: 'risk_notes', comment: 'ok' },
            ],
          },
        },
      ],
    });

    expect(passAtDepth2.capped).toBe(true);
    expect(passAtDepth2.finalScore).toBe(85);
    expect(passAtDepth2.gatePassed).toBe(true);
    expect(passAtDepth2.outcome).toBe('PASSED');

    // Now fail unit_cov avg (76 + 80)/2 = 78 < 80 at depth 2 (= maxAttempts 2) -> FAILED_FINAL
    const failAtMax = evaluateExecutionVerdict({
      schema: hybridSchema,
      retryPolicy: hybridSchema.defaultRetryPolicy,
      depth: 2,
      submissions: [
        {
          expertId: 'exp_1',
          responses: {
            items: [
              { itemId: 'tech_arch', scoreValue: 28, comment: '' },
              { itemId: 'tech_scale', scoreValue: 18, comment: '' },
              { itemId: 'sec_veto', passedValue: true, comment: '' },
              { itemId: 'unit_cov', metricValue: 76, comment: '不达标' },
              { itemId: 'risk_notes', comment: '需补单测' },
            ],
          },
        },
        {
          expertId: 'exp_2',
          responses: {
            items: [
              { itemId: 'tech_arch', scoreValue: 28, comment: '' },
              { itemId: 'tech_scale', scoreValue: 18, comment: '' },
              { itemId: 'sec_veto', passedValue: true, comment: '' },
              { itemId: 'unit_cov', metricValue: 80, comment: '' },
              { itemId: 'risk_notes', comment: 'ok' },
            ],
          },
        },
      ],
    });
    expect(failAtMax.gatePassed).toBe(false);
    expect(failAtMax.outcome).toBe('FAILED_FINAL');
  });

  test('GATE_ONLY mode & MAJORITY_PASS aggregation with allowRetry=false -> FAILED_FINAL', () => {
    const gateOnly: HybridRubricSchemaDTO = {
      schemaVersion: '2.0',
      scoreStep: 1,
      requireOverallComment: false,
      verdictRule: {
        evaluationMode: 'GATE_ONLY',
        requireAllGateItemsPass: true,
      },
      defaultRetryPolicy: {
        allowRetry: false,
        maxAttempts: null,
      },
      dimensions: [
        {
          dimensionId: 'dim_gate',
          title: '准入检查清单',
          items: [
            {
              itemId: 'chk_majority',
              title: '业务方案可行性（多数通过）',
              itemType: 'PASS_FAIL',
              sopAnchor: 'chk_majority',
              isGate: true,
              aggregationRule: 'MAJORITY_PASS',
            },
            {
              itemId: 'chk_latency',
              title: 'P99 响应耗时（全票达标）',
              itemType: 'THRESHOLD',
              sopAnchor: 'chk_latency',
              isGate: true,
              aggregationRule: 'UNANIMOUS_PASS',
              operator: '<=',
              targetValue: 200,
              unit: 'ms',
            },
          ],
        },
      ],
    };

    expect(HybridRubricSchema.safeParse(gateOnly).valid).toBe(true);

    // 2/3 pass majority -> pass; all 3 <= 200ms -> pass
    const pass = evaluateExecutionVerdict({
      schema: gateOnly,
      retryPolicy: gateOnly.defaultRetryPolicy,
      depth: 1,
      submissions: [
        {
          responses: {
            items: [
              { itemId: 'chk_majority', passedValue: true, comment: '' },
              { itemId: 'chk_latency', metricValue: 120, comment: '' },
            ],
          },
        },
        {
          responses: {
            items: [
              { itemId: 'chk_majority', passedValue: true, comment: '' },
              { itemId: 'chk_latency', metricValue: 190, comment: '' },
            ],
          },
        },
        {
          responses: {
            items: [
              { itemId: 'chk_majority', passedValue: false, comment: '需优化' },
              { itemId: 'chk_latency', metricValue: 200, comment: '' },
            ],
          },
        },
      ],
    });
    expect(pass.outcome).toBe('PASSED');
    expect(pass.finalScore).toBeNull();

    // 1/2 pass majority -> 0.5 < 0.5001 -> fails, and allowRetry=false -> FAILED_FINAL
    const fail = evaluateExecutionVerdict({
      schema: gateOnly,
      retryPolicy: gateOnly.defaultRetryPolicy,
      depth: 1,
      submissions: [
        {
          responses: {
            items: [
              { itemId: 'chk_majority', passedValue: true, comment: '' },
              { itemId: 'chk_latency', metricValue: 120, comment: '' },
            ],
          },
        },
        {
          responses: {
            items: [
              { itemId: 'chk_majority', passedValue: false, comment: '不通过' },
              { itemId: 'chk_latency', metricValue: 150, comment: '' },
            ],
          },
        },
      ],
    });
    expect(fail.outcome).toBe('FAILED_FINAL');
  });

  test('simulateRubricVerdict generates deterministic preview cases', () => {
    const sims = simulateRubricVerdict(hybridSchema);
    expect(sims.length).toBe(4);
    expect(sims[0].verdict.outcome).toBe('PASSED');
    expect(sims[1].verdict.gatePassed).toBe(false);
    expect(sims[2].verdict.outcome).toBe('FAILED_RETRYABLE');
    expect(sims[3].verdict.outcome).toBe('FAILED_FINAL');
  });
});
