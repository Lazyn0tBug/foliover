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
  type ExpertScoreDTO,
  type HybridRubricItemDTO,
  type HybridRubricSchemaDTO,
} from '../src/index.ts';

const coverage = { formula: 'IFS(完成率 >= 90, 10, 完成率 >= 80, 6, TRUE, 0)' };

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
          title: '测试用例完成',
          sopAnchor: 'coverage',
          scoring: {
            method: 'OBJECTIVE',
            kind: 'SCORE',
            maxScore: 10,
            unit: '个',
            formula: coverage.formula,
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
            unit: '项',
            allowNotApplicable: true,
            formula: 'MIN(已完成 * 2.5, 满分)',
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
          title: '交付物齐全',
          sopAnchor: 'p99',
          scoring: {
            method: 'OBJECTIVE',
            kind: 'PASS_FAIL',
            unit: '份',
            allowNotApplicable: true,
            formula: '已完成 >= 应完成',
            template: { kind: 'COUNT_PASS', params: {} },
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

/** cov：100 个测试用例中完成的个数；patents：已完成专利数（应完成 2）；delivered：交付物是否齐全 */
function objective(cov: number, patents: number, delivered: boolean) {
  return [
    computeObjectiveValue(item('coverage'), { itemId: 'coverage', target: 100, actual: cov }),
    computeObjectiveValue(item('patents'), { itemId: 'patents', target: 2, actual: patents }),
    computeObjectiveValue(item('p99'), { itemId: 'p99', target: 3, actual: delivered ? 3 : 2 }),
  ].map((v) => v!);
}

describe('评分体系 3.0 结构校验', () => {
  test('合法体系通过，维度满分不含加分项', () => {
    const res = HybridRubricSchema.safeParse(schema);
    expect(res.errors).toEqual([]);
    expect(res.formulaErrors).toEqual([]);
    expect(res.valid).toBe(true);
    expect(res.data?.dimensions[0].maxScore).toBe(70);
    expect(res.data?.dimensions[1].maxScore).toBe(10);
  });

  test('拒绝旧版本、及格线超过总满分、非计分项设加分、公式错误', () => {
    expect(HybridRubricSchema.safeParse({ ...schema, schemaVersion: '2.0' }).valid).toBe(false);

    const tooHigh = HybridRubricSchema.safeParse({ ...schema, verdictRule: { passScore: 81 } });
    expect(tooHigh.errors.join()).toContain('不能超过总满分 (80)');

    const bad = structuredClone(schema);
    bad.dimensions[1].items[2].bonus = true;
    expect(HybridRubricSchema.safeParse(bad).errors.join()).toContain('不能设为加分项');

    const badFormula = structuredClone(schema);
    (badFormula.dimensions[1].items[3].scoring as { formula: string }).formula = '已完成 + 1';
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

  test('v7.3：保存时允许有错误的公式，错误带评估项与位置；缺省仍校验失败', () => {
    const bad = structuredClone(schema);
    (bad.dimensions[1].items[3].scoring as { formula: string }).formula = '=已完成 >= 论文数';
    const strict = HybridRubricSchema.safeParse(bad);
    expect(strict.valid).toBe(false);
    expect(strict.formulaErrors).toHaveLength(1);
    const loose = HybridRubricSchema.safeParse(bad, { allowFormulaErrors: true });
    expect(loose.valid).toBe(true);
    expect(loose.errors).toEqual([]);
    expect(loose.formulaErrors[0]).toMatchObject({ itemId: bad.dimensions[1].items[3].itemId });
    expect(loose.formulaErrors[0].position).toBe(8);
    const kept = loose.data?.dimensions[1].items[3].scoring;
    expect(kept?.method === 'OBJECTIVE' && kept.formula).toBe('=已完成 >= 论文数');
  });

  test('客观项只能引用个数变量；通过项不能用满分', () => {
    const passWithMax = structuredClone(schema);
    (passWithMax.dimensions[1].items[3].scoring as { formula: string }).formula = '已完成 >= 满分';
    expect(HybridRubricSchema.safeParse(passWithMax).errors.join()).toContain('「满分」不能用');

    const constant = structuredClone(schema);
    (constant.dimensions[1].items[1].scoring as { formula: string }).formula = '满分';
    const res = HybridRubricSchema.safeParse(constant);
    expect(res.valid).toBe(true);
    expect(res.warnings.join()).toContain('结果与录入无关');
  });

  test('单位、可不适用与不适用时得分', () => {
    const longUnit = structuredClone(schema);
    (longUnit.dimensions[1].items[0].scoring as { unit: string }).unit = '一二三四五六七八九十一';
    expect(HybridRubricSchema.safeParse(longUnit).errors.join()).toContain('单位不能超过');

    const naOnNotAllowed = structuredClone(schema);
    (
      naOnNotAllowed.dimensions[1].items[0].scoring as { notApplicableScore: number }
    ).notApplicableScore = 5;
    expect(HybridRubricSchema.safeParse(naOnNotAllowed).errors.join()).toContain(
      '只有可不适用的计分项',
    );

    const naTooHigh = structuredClone(schema);
    Object.assign(naTooHigh.dimensions[1].items[0].scoring, {
      allowNotApplicable: true,
      notApplicableScore: 11,
    });
    expect(HybridRubricSchema.safeParse(naTooHigh).errors.join()).toContain('0 ~ 10');

    const naOk = structuredClone(schema);
    Object.assign(naOk.dimensions[1].items[0].scoring, {
      allowNotApplicable: true,
      notApplicableScore: 4,
    });
    const s = HybridRubricSchema.safeParse(naOk).data?.dimensions[1].items[0].scoring;
    expect(s?.method === 'OBJECTIVE' && s.notApplicableScore).toBe(4);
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

describe('客观项计算（应完成、已完成、「/」）', () => {
  test('按公式算出分数或是否通过，完成率为百分数', () => {
    expect(evaluateObjectiveItem(item('coverage'), { target: 100, actual: 85 })).toEqual({
      score: 6,
    });
    expect(evaluateObjectiveItem(item('coverage'), { target: 10, actual: 12 })).toEqual({
      score: 10,
    });
    expect(evaluateObjectiveItem(item('patents'), { target: 2, actual: 1 })).toEqual({
      score: 2.5,
    });
    expect(evaluateObjectiveItem(item('p99'), { target: 3, actual: 2 })).toEqual({
      passed: false,
    });
  });

  test('「/」：计分项按不适用时得分（缺省满分，加分项为 0），通过项不参与', () => {
    const na = structuredClone(item('coverage'));
    Object.assign(na.scoring, { allowNotApplicable: true });
    expect(evaluateObjectiveItem(na, { notApplicable: true })).toEqual({
      notApplicable: true,
      score: 10,
    });
    Object.assign(na.scoring, { notApplicableScore: 3 });
    expect(evaluateObjectiveItem(na, { notApplicable: true })).toEqual({
      notApplicable: true,
      score: 3,
    });
    expect(evaluateObjectiveItem(item('patents'), { notApplicable: true })).toEqual({
      notApplicable: true,
      score: 0,
    });
    expect(evaluateObjectiveItem(item('p99'), { notApplicable: true })).toEqual({
      notApplicable: true,
    });
    expect(() => evaluateObjectiveItem(item('coverage'), { notApplicable: true })).toThrow(
      '不允许填「/」',
    );
  });

  test('缺个数、主观项报错', () => {
    expect(() => evaluateObjectiveItem(item('coverage'), { target: 5 })).toThrow(
      ObjectiveValueError,
    );
    expect(() => evaluateObjectiveItem(item('arch'), { target: 1, actual: 1 })).toThrow(
      ObjectiveValueError,
    );
  });

  test('规整录入：整数范围、「/」不带个数、半填照存、全空删除', () => {
    const c = (v: Record<string, unknown>) =>
      computeObjectiveValue(item('patents'), { itemId: 'patents', ...v });
    expect(c({ target: 2, actual: 3, comment: ' 见附件 ' })).toEqual({
      itemId: 'patents',
      notApplicable: false,
      target: 2,
      actual: 3,
      comment: '见附件',
      result: { score: 5 },
    });
    expect(c({ target: 2 })).toEqual({
      itemId: 'patents',
      notApplicable: false,
      target: 2,
      actual: null,
      comment: '',
    });
    expect(c({ target: null, actual: null })).toBeNull();
    expect(c({ comment: '待补' })?.result).toBeUndefined();
    expect(c({ notApplicable: true })?.result).toEqual({ notApplicable: true, score: 0 });
    expect(() => c({ target: 0, actual: 1 })).toThrow('1 ~ 1000000');
    expect(() => c({ target: 2, actual: 1.5 })).toThrow('整数');
    expect(() => c({ target: 2, actual: -1 })).toThrow(ObjectiveValueError);
    expect(() => c({ notApplicable: true, target: 1 })).toThrow('不能再填个数');
    expect(() => c({ comment: 'x'.repeat(1001) })).toThrow('1000');
    expect(() =>
      computeObjectiveValue(item('coverage'), { itemId: 'coverage', notApplicable: true }),
    ).toThrow('不允许');
  });

  test('计分结果超出 0~满分或除以零时不让保存', () => {
    const bad: HybridRubricItemDTO = {
      ...item('patents'),
      scoring: { method: 'OBJECTIVE', kind: 'SCORE', maxScore: 5, formula: '已完成 * 10' },
    };
    expect(() => evaluateObjectiveItem(bad, { target: 1, actual: 1 })).toThrow('超出 0 ~ 5');
    const div: HybridRubricItemDTO = {
      ...bad,
      scoring: {
        ...(bad.scoring as object),
        formula: '5 / 已完成',
      } as HybridRubricItemDTO['scoring'],
    };
    expect(() => evaluateObjectiveItem(div, { target: 1, actual: 0 })).toThrow('除以零');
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
      objectiveValues: objective(92, 1, true),
    });
    const byId = new Map(res.items.map((i) => [i.itemId, i]));
    expect(byId.get('arch')?.score).toBe(35.5);
    expect(byId.get('plan')?.score).toBe(26.75);
    expect(byId.get('innovation')?.score).toBe(4.5);
    expect(byId.get('coverage')?.score).toBe(10);
    expect(byId.get('coverage')?.counts).toEqual({ target: 100, actual: 92 });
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
      objectiveValues: objective(95, 4, true),
    });
    expect(res.totalScore).toBe(90);
    expect(res.finalScore).toBe(90);
    expect(res.totalScore! > res.maxScoreSum!).toBe(true);
  });

  test('任一通过项不通过即不通过（主观全票、客观比较）', () => {
    const subj = evaluateExecutionVerdict({
      ...base,
      expertScores: [expert(40, 30, 5), expert(40, 30, 5, false)],
      objectiveValues: objective(95, 0, true),
    });
    expect(subj.failedPassItemIds).toEqual(['security']);
    expect(subj.outcome).toBe('FAILED_RETRYABLE');

    const obj = evaluateExecutionVerdict({
      ...base,
      expertScores: [expert(40, 30, 5)],
      objectiveValues: objective(95, 0, false),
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
      objectiveValues: objective(95, 0, true),
    });
    expect(res.items.find((i) => i.itemId === 'security')?.passed).toBe(true);
  });

  test('轮次上限作用于含加分的总分；达到再评上限为终局不通过', () => {
    const capped = evaluateExecutionVerdict({
      ...base,
      depth: 2,
      expertScores: [expert(40, 30, 5)],
      objectiveValues: objective(95, 2, true),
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
      objectiveValues: objective(0, 0, true),
    });
    expect(final.outcome).toBe('FAILED_FINAL');
  });

  test('客观数据缺项时不能出分', () => {
    expect(() =>
      evaluateExecutionVerdict({
        ...base,
        expertScores: [expert(40, 30, 5)],
        objectiveValues: objective(95, 0, true).slice(0, 1),
      }),
    ).toThrow(ObjectiveDataIncompleteError);
    const halfFilled = objective(95, 0, true);
    halfFilled[2] = computeObjectiveValue(item('p99'), { itemId: 'p99', target: 3 })!;
    expect(() =>
      evaluateExecutionVerdict({
        ...base,
        expertScores: [expert(40, 30, 5)],
        objectiveValues: halfFilled,
      }),
    ).toThrow(ObjectiveDataIncompleteError);
  });

  test('填「/」：计分项按不适用时得分，通过项不参与判定，总满分不变', () => {
    const values = objective(95, 0, false).map((v) =>
      v.itemId === 'coverage'
        ? v
        : computeObjectiveValue(item(v.itemId), { itemId: v.itemId, notApplicable: true })!,
    );
    const res = evaluateExecutionVerdict({
      ...base,
      expertScores: [expert(40, 30, 5)],
      objectiveValues: values,
    });
    const byId = new Map(res.items.map((i) => [i.itemId, i]));
    expect(byId.get('patents')).toMatchObject({ notApplicable: true, score: 0 });
    expect(byId.get('patents')?.counts).toBeUndefined();
    expect(byId.get('p99')?.notApplicable).toBe(true);
    expect(byId.get('p99')?.passed).toBeUndefined();
    expect(res.failedPassItemIds).toEqual([]);
    expect(res.maxScoreSum).toBe(80);
    expect(res.outcome).toBe('PASSED');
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
