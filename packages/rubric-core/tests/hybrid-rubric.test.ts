import { describe, expect, test } from 'bun:test';
import {
  HybridRubricSchema,
  ObjectiveDataIncompleteError,
  ObjectiveValueError,
  buildHybridSubmissionValidator,
  computeObjectiveValue,
  evaluateExecutionVerdict,
  evaluateObjectiveItem,
  normalizeExpertScore,
  simulateRubricVerdict,
  sumExpertScore,
  templateToFormula,
  type ExpertScoreDTO,
  type HybridRubricItemDTO,
  type HybridRubricSchemaDTO,
} from '../src/index.ts';

const coverage = templateToFormula(
  'RULE_TIERS',
  {
    inputName: '覆盖率',
    unit: '%',
    tiers: [
      { operator: '>=', value: 90, score: 10 },
      { operator: '>=', value: 80, score: 6 },
    ],
  },
  10,
);

/** 主观计分 70 + 客观计分 10 + 主观加分 5 + 客观加分 5；主观通过、客观通过、意见各一 */
const schema: HybridRubricSchemaDTO = {
  schemaVersion: '3.0',
  scoreStep: 0.5,
  requireOverallComment: true,
  verdictRule: { passScore: 60, customSummaryNote: '总分 >= 60 且全部通过项通过' },
  defaultRetryPolicy: { allowRetry: true, maxAttempts: 3, attemptScoreCaps: [200, 70, 70] },
  dimensions: [
    {
      dimensionId: 'dim_tech',
      title: '技术方案',
      items: [
        {
          itemId: 'arch',
          title: '架构设计',
          sopAnchor: 'arch',
          scoring: { method: 'EXPERT_SCORE', maxScore: 40 },
        },
        {
          itemId: 'plan',
          title: '实施计划',
          sopAnchor: 'plan',
          scoring: { method: 'EXPERT_SCORE', maxScore: 30 },
        },
        {
          itemId: 'innovation',
          title: '创新加分',
          sopAnchor: 'innovation',
          bonus: true,
          scoring: { method: 'EXPERT_SCORE', maxScore: 5 },
        },
      ],
    },
    {
      dimensionId: 'dim_quality',
      title: '质量',
      items: [
        {
          itemId: 'coverage',
          title: '测试覆盖率',
          sopAnchor: 'coverage',
          scoring: {
            method: 'OBJECTIVE',
            kind: 'SCORE',
            maxScore: 10,
            inputs: coverage.inputs,
            formula: coverage.formula,
            template: {
              kind: 'RULE_TIERS',
              params: {
                inputName: '覆盖率',
                unit: '%',
                tiers: [
                  { operator: '>=', value: 90, score: 10 },
                  { operator: '>=', value: 80, score: 6 },
                ],
              },
            },
          },
        },
        {
          itemId: 'patents',
          title: '专利加分',
          sopAnchor: 'patents',
          bonus: true,
          scoring: {
            method: 'OBJECTIVE',
            kind: 'SCORE',
            maxScore: 5,
            inputs: [{ name: '专利数', type: 'NUMBER', unit: '项' }],
            formula: 'MIN(专利数 * 2.5, 满分)',
          },
        },
        {
          itemId: 'security',
          title: '安全合规',
          sopAnchor: 'security',
          scoring: { method: 'EXPERT_PASS', voteRule: 'UNANIMOUS' },
        },
        {
          itemId: 'p99',
          title: '性能达标',
          sopAnchor: 'p99',
          scoring: {
            method: 'OBJECTIVE',
            kind: 'PASS_FAIL',
            inputs: [{ name: 'P99耗时', type: 'NUMBER', unit: 'ms' }],
            formula: 'P99耗时 <= 200',
          },
        },
        {
          itemId: 'advice',
          title: '改进建议',
          sopAnchor: 'advice',
          scoring: { method: 'EXPERT_COMMENT' },
        },
      ],
    },
  ],
};

const items = new Map(schema.dimensions.flatMap((d) => d.items).map((i) => [i.itemId, i]));
const item = (id: string) => items.get(id) as HybridRubricItemDTO;

function expert(arch: number, plan: number, bonus: number, security = true): ExpertScoreDTO {
  return {
    items: [
      { itemId: 'arch', score: arch, comment: arch < 32 ? '架构偏弱' : '' },
      { itemId: 'plan', score: plan, comment: plan < 24 ? '计划偏粗' : '' },
      { itemId: 'innovation', score: bonus, comment: bonus < 4 ? '一般' : '' },
      { itemId: 'security', passed: security, comment: security ? '' : '存在高危漏洞' },
      { itemId: 'advice', comment: '补充压测报告' },
    ],
    overallComment: '同意',
  };
}

function objective(cov: number, patents: number, p99: number) {
  return [
    computeObjectiveValue(item('coverage'), { itemId: 'coverage', inputs: { 覆盖率: cov } }),
    computeObjectiveValue(item('patents'), { itemId: 'patents', inputs: { 专利数: patents } }),
    computeObjectiveValue(item('p99'), { itemId: 'p99', inputs: { P99耗时: p99 } }),
  ];
}

describe('评分体系 3.0 结构校验', () => {
  test('合法体系通过，维度满分不含加分项，保留范本', () => {
    const res = HybridRubricSchema.safeParse(schema);
    expect(res.errors).toEqual([]);
    expect(res.valid).toBe(true);
    expect(res.data?.dimensions[0].maxScore).toBe(70);
    expect(res.data?.dimensions[1].maxScore).toBe(10);
    const cov = res.data?.dimensions[1].items[0].scoring;
    expect(cov?.method === 'OBJECTIVE' && cov.template?.kind).toBe('RULE_TIERS');
  });

  test('拒绝旧版本、及格线超过总满分、非计分项设加分、公式错误', () => {
    expect(HybridRubricSchema.safeParse({ ...schema, schemaVersion: '2.0' }).valid).toBe(false);

    const tooHigh = HybridRubricSchema.safeParse({ ...schema, verdictRule: { passScore: 81 } });
    expect(tooHigh.errors.join()).toContain('不能超过总满分 (80)');

    const bad = structuredClone(schema);
    bad.dimensions[1].items[2].bonus = true;
    expect(HybridRubricSchema.safeParse(bad).errors.join()).toContain('不能设为加分项');

    const badFormula = structuredClone(schema);
    (badFormula.dimensions[1].items[3].scoring as { formula: string }).formula = 'P99耗时 + 1';
    expect(HybridRubricSchema.safeParse(badFormula).errors.join()).toContain('公式有误');

    const unknownVar = structuredClone(schema);
    (unknownVar.dimensions[1].items[1].scoring as { formula: string }).formula =
      'MIN(论文数, 满分)';
    expect(HybridRubricSchema.safeParse(unknownVar).errors.join()).toContain('论文数');
  });

  test('有计分项必须设及格线；只有通过项时不得设及格线', () => {
    const noPass = HybridRubricSchema.safeParse({ ...schema, verdictRule: {} });
    expect(noPass.errors.join()).toContain('及格线');

    const gateOnly = {
      ...schema,
      verdictRule: {},
      dimensions: [
        {
          dimensionId: 'g',
          title: '门槛',
          items: [item('security'), item('p99'), item('advice')],
        },
      ],
    };
    expect(HybridRubricSchema.safeParse(gateOnly).valid).toBe(true);
    expect(
      HybridRubricSchema.safeParse({ ...gateOnly, verdictRule: { passScore: 1 } }).errors.join(),
    ).toContain('没有计分项');
  });

  test('手工改过的公式清除范本并给出提示', () => {
    const edited = structuredClone(schema);
    (edited.dimensions[1].items[0].scoring as { formula: string }).formula =
      'IF(覆盖率 >= 85, 10, 0)';
    const res = HybridRubricSchema.safeParse(edited);
    expect(res.valid).toBe(true);
    const s = res.data?.dimensions[1].items[0].scoring;
    expect(s?.method === 'OBJECTIVE' && s.template).toBeUndefined();
    expect(res.warnings.join()).toContain('已手工修改');
  });

  test('客观项录入值：数量、名称唯一与保留字', () => {
    const many = structuredClone(schema);
    (many.dimensions[1].items[1].scoring as { inputs: unknown[] }).inputs = Array.from(
      { length: 6 },
      (_, i) => ({ name: `v${i}`, type: 'NUMBER' }),
    );
    expect(HybridRubricSchema.safeParse(many).errors.join()).toContain('1~5 个录入值');

    const reserved = structuredClone(schema);
    (reserved.dimensions[1].items[1].scoring as { inputs: unknown[] }).inputs = [
      { name: 'MIN', type: 'NUMBER' },
    ];
    expect(HybridRubricSchema.safeParse(reserved).valid).toBe(false);
  });
});

describe('专家评分校验（只含主观项）', () => {
  const validator = buildHybridSubmissionValidator(schema);

  test('合法评分通过；客观项不能出现在专家评分里', () => {
    expect(validator.validateSubmit(expert(36, 27, 4)).issues).toEqual([]);
    const withObjective = expert(36, 27, 4);
    withObjective.items.push({ itemId: 'coverage', score: 10, comment: '' });
    expect(validator.validateSubmit(withObjective).valid).toBe(false);
  });

  test('必填、值域、步长、低分理由、不通过说明、意见与综合意见', () => {
    const e = expert(36, 27, 4);
    e.items = e.items.filter((x) => x.itemId !== 'plan');
    expect(validator.validateSubmit(e).issues.map((i) => i.field)).toContain('item.plan.score');

    const range = expert(41, 27, 4);
    expect(validator.validateSubmit(range).issues[0].message).toContain('0 ~ 40');

    const step = expert(36.3, 27, 4);
    expect(validator.validateSubmit(step).issues[0].message).toContain('步长');

    const low = expert(20, 27, 4);
    low.items[0].comment = '';
    expect(validator.validateSubmit(low).issues[0].message).toContain('扣分理由');

    const fail = expert(36, 27, 4, false);
    fail.items[3].comment = '';
    expect(validator.validateSubmit(fail).issues[0].message).toContain('不通过');

    const noAdvice = expert(36, 27, 4);
    noAdvice.items[4].comment = '  ';
    expect(validator.validateSubmit(noAdvice).issues[0].field).toBe('item.advice.comment');

    const noOverall = { ...expert(36, 27, 4), overallComment: '' };
    expect(validator.validateSubmit(noOverall).issues[0].field).toBe('overallComment');
  });

  test('规整：按体系顺序、只留主观项、去掉多余字段', () => {
    const raw = expert(36, 27, 4);
    raw.items.reverse();
    (raw.items[0] as unknown as Record<string, unknown>).extra = 1;
    const norm = normalizeExpertScore(schema, raw);
    expect(norm.items.map((i) => i.itemId)).toEqual([
      'arch',
      'plan',
      'innovation',
      'security',
      'advice',
    ]);
    expect(Object.keys(norm.items[4])).toEqual(['itemId', 'comment']);
    expect(sumExpertScore(schema, raw)).toBe(67);
  });
});

describe('客观项计算', () => {
  test('按公式算出分数或是否通过', () => {
    expect(evaluateObjectiveItem(item('coverage'), { 覆盖率: 85 })).toEqual({ score: 6 });
    expect(evaluateObjectiveItem(item('patents'), { 专利数: 1 })).toEqual({ score: 2.5 });
    expect(evaluateObjectiveItem(item('p99'), { P99耗时: 250 })).toEqual({ passed: false });
  });

  test('缺值、类型不对、多余录入值、主观项都报错', () => {
    expect(() => evaluateObjectiveItem(item('coverage'), {})).toThrow(ObjectiveValueError);
    expect(() => evaluateObjectiveItem(item('coverage'), { 覆盖率: '90' })).toThrow(
      ObjectiveValueError,
    );
    expect(() => evaluateObjectiveItem(item('coverage'), { 覆盖率: 90, 其他: 1 })).toThrow(
      ObjectiveValueError,
    );
    expect(() => evaluateObjectiveItem(item('arch'), {})).toThrow(ObjectiveValueError);
  });

  test('计分结果超出 0~满分或除以零时不让保存', () => {
    const bad: HybridRubricItemDTO = {
      ...item('patents'),
      scoring: {
        method: 'OBJECTIVE',
        kind: 'SCORE',
        maxScore: 5,
        inputs: [{ name: 'a', type: 'NUMBER' }],
        formula: 'a * 10',
      },
    };
    expect(() => evaluateObjectiveItem(bad, { a: 1 })).toThrow('超出 0 ~ 5');
    const div: HybridRubricItemDTO = {
      ...bad,
      scoring: { ...(bad.scoring as object), formula: '5 / a' } as HybridRubricItemDTO['scoring'],
    };
    expect(() => evaluateObjectiveItem(div, { a: 0 })).toThrow('除以零');
  });
});

describe('汇总出分：总体评分', () => {
  const base = {
    schema,
    retryPolicy: schema.defaultRetryPolicy,
    depth: 1,
  };

  test('主观得分取平均、客观抄录结果、加分照加、总分直接相加', () => {
    const res = evaluateExecutionVerdict({
      ...base,
      expertScores: [expert(36, 27, 4), expert(35, 26.5, 5)],
      objectiveValues: objective(92, 1, 180),
    });
    const byId = new Map(res.items.map((i) => [i.itemId, i]));
    expect(byId.get('arch')?.score).toBe(35.5);
    expect(byId.get('plan')?.score).toBe(26.75);
    expect(byId.get('innovation')?.score).toBe(4.5);
    expect(byId.get('coverage')?.score).toBe(10);
    expect(byId.get('coverage')?.inputs).toEqual({ 覆盖率: 92 });
    expect(byId.get('security')?.votes).toEqual({ passed: 2, total: 2 });
    expect(res.subjectiveScore).toBe(62.25);
    expect(res.objectiveScore).toBe(10);
    expect(res.bonusScore).toBe(7);
    expect(res.totalScore).toBe(79.25);
    expect(res.maxScoreSum).toBe(80);
    expect(res.outcome).toBe('PASSED');
    expect(res.expertCount).toBe(2);
  });

  test('加分可使总分超过满分（附加题）', () => {
    const res = evaluateExecutionVerdict({
      ...base,
      expertScores: [expert(40, 30, 5)],
      objectiveValues: objective(95, 4, 100),
    });
    expect(res.totalScore).toBe(90);
    expect(res.finalScore).toBe(90);
    expect(res.totalScore! > res.maxScoreSum!).toBe(true);
  });

  test('任一通过项不通过即不通过（主观全票、客观比较）', () => {
    const subj = evaluateExecutionVerdict({
      ...base,
      expertScores: [expert(40, 30, 5), expert(40, 30, 5, false)],
      objectiveValues: objective(95, 0, 100),
    });
    expect(subj.failedPassItemIds).toEqual(['security']);
    expect(subj.outcome).toBe('FAILED_RETRYABLE');

    const obj = evaluateExecutionVerdict({
      ...base,
      expertScores: [expert(40, 30, 5)],
      objectiveValues: objective(95, 0, 300),
    });
    expect(obj.failedPassItemIds).toEqual(['p99']);
  });

  test('多数通过按比例', () => {
    const s = structuredClone(schema);
    s.dimensions[1].items[2].scoring = { method: 'EXPERT_PASS', voteRule: 'MAJORITY' };
    const res = evaluateExecutionVerdict({
      ...base,
      schema: s,
      expertScores: [expert(40, 30, 5), expert(40, 30, 5), expert(40, 30, 5, false)],
      objectiveValues: objective(95, 0, 100),
    });
    expect(res.items.find((i) => i.itemId === 'security')?.passed).toBe(true);
  });

  test('轮次上限作用于含加分的总分；达到再评上限为终局不通过', () => {
    const capped = evaluateExecutionVerdict({
      ...base,
      depth: 2,
      expertScores: [expert(40, 30, 5)],
      objectiveValues: objective(95, 2, 100),
    });
    expect(capped.totalScore).toBe(90);
    expect(capped.scoreCap).toBe(70);
    expect(capped.capped).toBe(true);
    expect(capped.finalScore).toBe(70);
    expect(capped.outcome).toBe('PASSED');

    const final = evaluateExecutionVerdict({
      ...base,
      depth: 3,
      expertScores: [expert(20, 15, 0)],
      objectiveValues: objective(0, 0, 100),
    });
    expect(final.outcome).toBe('FAILED_FINAL');
  });

  test('客观数据缺项时不能出分', () => {
    expect(() =>
      evaluateExecutionVerdict({
        ...base,
        expertScores: [expert(40, 30, 5)],
        objectiveValues: objective(95, 0, 100).slice(0, 1),
      }),
    ).toThrow(ObjectiveDataIncompleteError);
  });

  test('只有通过项的体系：总分为空，只看通过项', () => {
    const gateOnly: HybridRubricSchemaDTO = {
      ...schema,
      verdictRule: {},
      dimensions: [{ dimensionId: 'g', title: '门槛', items: [item('security'), item('advice')] }],
    };
    const res = evaluateExecutionVerdict({
      ...base,
      schema: gateOnly,
      expertScores: [expert(0, 0, 0)],
    });
    expect(res.totalScore).toBeNull();
    expect(res.finalScore).toBeNull();
    expect(res.outcome).toBe('PASSED');
  });
});

describe('试算', () => {
  test('自动样例覆盖满分通过、通过项不通过、总分不足、加分超满分、再评上限', () => {
    const sims = simulateRubricVerdict(schema);
    const labels = sims.map((s) => s.label);
    expect(labels[0]).toBe('全部满分且通过');
    expect(sims[0].verdict.outcome).toBe('PASSED');
    expect(sims[0].verdict.totalScore).toBe(90);
    expect(sims[1].verdict.failedPassItemIds.length).toBe(1);
    expect(sims.find((s) => s.label === '总分不足')?.verdict.outcome).toBe('FAILED_RETRYABLE');
    expect(labels).toContain('加分使总分超过满分');
    expect(sims.at(-1)?.verdict.outcome).toBe('FAILED_FINAL');
  });
});
