import { describe, expect, test } from 'bun:test';
import type {
  ExcelExtractedMatrix,
  ExcelExtractedRow,
} from '../../infrastructure/src/excel/rubric-types.ts';
import type { HybridRubricItemDTO } from '../../rubric-core/src/index.ts';
import { compileExcelHeuristically } from '../src/rubric-copilot/excel-heuristic.ts';

// 没有模型时，Excel 评分表靠这套规则编译成评分模型草稿；有模型时它也是 AI 的起点与失败兜底。
// 这里按表格的典型写法逐类核对归类、满分、公式、SOP 与提示。

const HEADERS = ['序号', '评审类别', '评审项', '评分标准', '分值', '备注'];

type Signals = ExcelExtractedRow['signals'];

function row(
  cells: string[],
  opts: { notes?: string[]; signals?: Partial<Signals>; sheetName?: string } = {},
): ExcelExtractedRow {
  return {
    sheetName: opts.sheetName ?? '评分表',
    rowNo: 0,
    cells,
    notes: opts.notes ?? [],
    joinedText: cells.filter(Boolean).join(' | '),
    signals: {
      hasPercent: false,
      hasOperator: false,
      hasVetoKeyword: false,
      hasPassFailKeyword: false,
      hasWeightKeyword: false,
      hasTextKeyword: false,
      detectedNumericValues: [],
      ...opts.signals,
    },
  };
}

function matrix(
  rows: ExcelExtractedRow[],
  extra: Partial<ExcelExtractedMatrix> = {},
): ExcelExtractedMatrix {
  return {
    sheetNames: ['评分表'],
    headersBySheet: { 评分表: HEADERS },
    rows,
    markdownSummary: '',
    totalNotesCount: 0,
    hasMergedCells: false,
    ...extra,
  };
}

function compile(rows: ExcelExtractedRow[], extra: Partial<ExcelExtractedMatrix> = {}) {
  return compileExcelHeuristically(matrix(rows, extra), '测试模型');
}

function items(out: ReturnType<typeof compileExcelHeuristically>): HybridRubricItemDTO[] {
  return out.schemaJson.dimensions.flatMap((d) => d.items);
}

function only(out: ReturnType<typeof compileExcelHeuristically>): HybridRubricItemDTO {
  const all = items(out);
  expect(all).toHaveLength(1);
  return all[0];
}

describe('compileExcelHeuristically: scored items', () => {
  test('takes the max score from the score column and presets the pass line at 80%', () => {
    const out = compile([
      row(['1', '技术方案', '架构合理性', '架构清晰', '20', '']),
      row(['2', '技术方案', '实施计划', '计划可行', '30', '']),
    ]);
    expect(out.schemaJson.dimensions).toHaveLength(1);
    expect(out.schemaJson.dimensions[0]).toMatchObject({
      dimensionId: 'dim_1',
      title: '技术方案',
      maxScore: 50,
    });
    expect(items(out).map((it) => [it.itemId, it.title, it.scoring])).toEqual([
      [
        'item_01',
        '架构合理性',
        { method: 'EXPERT_SCORE', maxScore: 20, requireCommentBelowRatio: 0.8 },
      ],
      [
        'item_02',
        '实施计划',
        { method: 'EXPERT_SCORE', maxScore: 30, requireCommentBelowRatio: 0.8 },
      ],
    ]);
    expect(out.schemaJson.verdictRule).toEqual({
      passScore: 40,
      customSummaryNote: '总分达到及格线方可通过。',
    });
    expect(out.schemaJson.defaultRetryPolicy).toEqual({
      allowRetry: true,
      maxAttempts: 2,
      attemptScoreCaps: [100, 90],
    });
    expect(out.warnings).toContain(
      '总满分为 50 分（各计分项满分直接相加，不折算），及格线已按 80% 预设为 40 分，请按原表核对。',
    );
    expect(out.aiInferences[0]).toMatchObject({
      itemId: 'item_01',
      inferredType: 'EXPERT_SCORE',
      inferredRule: '主观计分项，满分 20',
    });
  });

  test('rounds the max score to half points and defaults to 10 without a number', () => {
    const out = compile([
      row(['1', '技术', '甲', '', '7.3', '']),
      row(['2', '技术', '乙', '专家打分', '', '']),
    ]);
    expect(items(out).map((it) => it.scoring)).toEqual([
      { method: 'EXPERT_SCORE', maxScore: 7.5, requireCommentBelowRatio: 0.8 },
      { method: 'EXPERT_SCORE', maxScore: 10, requireCommentBelowRatio: 0.8 },
    ]);
  });

  test('marks bonus items, which need no comment and do not count toward the total', () => {
    const out = compile([
      row(['1', '综合', '质量', '', '20', '']),
      row(['2', '综合', '附加题：创新加分项', '', '5', '']),
    ]);
    const [, bonus] = items(out);
    expect(bonus).toMatchObject({
      bonus: true,
      scoring: { method: 'EXPERT_SCORE', maxScore: 5, requireCommentBelowRatio: 0 },
    });
    expect(out.schemaJson.dimensions[0].maxScore).toBe(20);
    expect(out.schemaJson.verdictRule.passScore).toBe(16);
    expect(out.aiInferences[1].inferredRule).toBe('主观计分项，满分 5（加分项）');
  });

  test('turns a weight percentage into the item max score and warns about it', () => {
    const out = compile([row(['1', '技术', '方案质量', '权重 30%，10 分制', '', ''])]);
    expect(only(out).scoring).toEqual({
      method: 'EXPERT_SCORE',
      maxScore: 30,
      requireCommentBelowRatio: 0.8,
    });
    expect(out.warnings).toContain(
      '原表含权重或占比：3.0 不设权重，已把权重百分比作为对应项的满分，请逐项核对。',
    );
  });

  test('splits a veto clause in a scored item note into a unanimous companion pass item', () => {
    const out = compile([
      row(['1', '交付', '文档完备', '缺少材料', '10', '缺少验收材料直接不通过']),
    ]);
    expect(
      items(out).map((it) => [it.itemId, it.title, it.categoryTag, it.scoring.method]),
    ).toEqual([
      ['item_01', '文档完备', 'SCORE', 'EXPERT_SCORE'],
      ['item_01_veto', '文档完备（否决核查）', 'COMPLIANCE', 'EXPERT_PASS'],
    ]);
    expect(out.sopMarkdown).toContain('<!-- item:item_01_veto -->');
    expect(out.sopMarkdown).toContain('- **否决触发条件**：缺少验收材料直接不通过');
    expect(out.schemaJson.verdictRule.customSummaryNote).toBe(
      '所有通过项均通过，且总分达到及格线方可通过。',
    );
  });
});

describe('compileExcelHeuristically: pass items', () => {
  test('a veto keyword makes a unanimous security pass item', () => {
    const out = compile([row(['1', '安全', '等保合规', '是否满足等保', '', '一票否决'])]);
    expect(only(out)).toMatchObject({
      categoryTag: 'SECURITY',
      scoring: { method: 'EXPERT_PASS', voteRule: 'UNANIMOUS', requireCommentWhenFailed: true },
    });
    expect(out.schemaJson.verdictRule).toEqual({ customSummaryNote: '所有通过项均通过方可通过。' });
    expect(out.schemaJson.defaultRetryPolicy.attemptScoreCaps).toEqual([]);
  });

  test('a yes/no check with a majority hint makes a majority compliance pass item', () => {
    const out = compile([row(['1', '合规', '资质齐全', '是否齐全，过半专家认可即可', '', ''])]);
    expect(only(out)).toMatchObject({
      categoryTag: 'COMPLIANCE',
      scoring: { method: 'EXPERT_PASS', voteRule: 'MAJORITY', majorityRatio: 0.5001 },
    });
    expect(out.aiInferences[0].inferredRule).toBe('主观通过项，多数通过');
  });
});

describe('compileExcelHeuristically: objective threshold items', () => {
  test('a completion-rate floor becomes a rate formula', () => {
    const out = compile([
      row(['1', '成果', '专利数量', '按立项要求', '通过/完成率', '完成率不低于85%']),
    ]);
    expect(only(out)).toMatchObject({
      categoryTag: 'QUALITY',
      scoring: { method: 'OBJECTIVE', kind: 'PASS_FAIL', formula: '完成率 >= 85' },
    });
    expect(out.aiInferences[0].inferredRule).toBe('客观通过项：完成率 >= 85%');
    expect(out.sopMarkdown).toContain('### 专利数量（客观通过项：>= 85%）');
    expect(out.warnings.some((w) => w.startsWith('含客观项'))).toBe(true);
  });

  test('a whole-number count floor becomes a count formula with its unit', () => {
    const out = compile([row(['1', '成果', '论文', '>= 3 篇', '', ''])]);
    expect(only(out).scoring).toEqual({
      method: 'OBJECTIVE',
      kind: 'PASS_FAIL',
      formula: '已完成 >= 3',
    });
    expect(out.aiInferences[0].inferredRule).toBe('客观通过项：已完成 >= 3');
  });

  test('upper bounds keep the formula but ask for a check', () => {
    const out = compile([row(['1', '性能', '响应时间', '<= 200ms', '', ''])]);
    expect(only(out).scoring).toEqual({
      method: 'OBJECTIVE',
      kind: 'PASS_FAIL',
      formula: '已完成 <= 200',
    });
    expect(out.aiInferences[0].inferredRule).toBe('客观通过项：已完成 <= 200（公式请核对）');
  });

  test('uses the extractor signals when the text has no threshold', () => {
    const out = compile([
      row(['1', '成果', '覆盖率', '覆盖率要高', '阈值', ''], {
        signals: { detectedOperator: '>', detectedTargetValue: 60, detectedUnit: '%' },
      }),
    ]);
    expect(only(out).scoring).toEqual({
      method: 'OBJECTIVE',
      kind: 'PASS_FAIL',
      formula: '完成率 > 60',
    });
  });
});

describe('compileExcelHeuristically: Chinese comparison wordings', () => {
  // 纯数量写法（不带 %）只能靠比较词判成客观项；这几个词以前漏在“有没有比较说法”的清单里，会被判成专家打分。
  test.each([
    ['不少于 3 篇', '已完成 >= 3'],
    ['至少 3 篇', '已完成 >= 3'],
    ['不小于 3 篇', '已完成 >= 3'],
    ['达到 3 篇', '已完成 >= 3'],
  ])('%s becomes an objective floor', (rule, formula) => {
    const out = compile([row(['1', '成果', '论文', rule, '', ''])]);
    expect(only(out).scoring).toEqual({ method: 'OBJECTIVE', kind: 'PASS_FAIL', formula });
  });

  test.each(['不多于 3 个', '不大于 3 个'])('%s becomes an upper bound to check', (rule) => {
    const out = compile([row(['1', '质量', '遗留缺陷', rule, '', ''])]);
    expect(only(out).scoring).toEqual({
      method: 'OBJECTIVE',
      kind: 'PASS_FAIL',
      formula: '已完成 <= 3',
      unit: '个',
    });
    expect(out.aiInferences[0].inferredRule).toBe('客观通过项：已完成 <= 3个（公式请核对）');
  });

  test('a count floor is not mistaken for a comment item', () => {
    const out = compile([row(['1', '成果', '改进建议', '不少于 3 条', '', ''])]);
    expect(only(out).scoring).toEqual({
      method: 'OBJECTIVE',
      kind: 'PASS_FAIL',
      formula: '已完成 >= 3',
    });
  });

  test.each(['达到要求', '至少由两名专家确认'])('%s without a number stays subjective', (rule) => {
    const out = compile([row(['1', '成果', '论文', rule, '', ''])]);
    expect(only(out).scoring.method).toBe('EXPERT_SCORE');
  });
});

describe('compileExcelHeuristically: comment items and explicit types', () => {
  test('risk and suggestion wording makes a comment item', () => {
    const out = compile([row(['1', '综合', '主要风险与建议', '文字意见', '', ''])]);
    expect(only(out)).toMatchObject({
      categoryTag: 'COMMENT',
      scoring: { method: 'EXPERT_COMMENT' },
    });
  });

  test('an explicit type column wins over the wording', () => {
    const headers = ['评审类别', '评审项', '题型', '分值'];
    const out = compileExcelHeuristically(
      matrix(
        [
          row(['技术', '甲', 'TEXT', '10']),
          row(['技术', '乙', 'PASS_FAIL', '']),
          row(['技术', '丙', 'THRESHOLD', '']),
        ],
        { headersBySheet: { 评分表: headers } },
      ),
    );
    expect(items(out).map((it) => it.scoring.method)).toEqual([
      'EXPERT_COMMENT',
      'EXPERT_PASS',
      'OBJECTIVE',
    ]);
    // 没有读到阈值时按完成率 >= 80 起步，由业务管理员核对
    expect(items(out)[2].scoring).toMatchObject({ formula: '已完成 >= 80' });
  });
});

describe('compileExcelHeuristically: rows, sheets and fallbacks', () => {
  test('skips totals, signature lines and blank rows', () => {
    const out = compile([
      row(['1', '技术', '甲', '', '10', '']),
      row(['合计', '', '', '', '10', '']),
      row(['专家签字：', '', '', '', '', '']),
      row(['', '', '', '', '', '']),
    ]);
    expect(items(out).map((it) => it.title)).toEqual(['甲']);
  });

  test('without known headers, takes the dimension and title from the first two cells and the max from the numbers found', () => {
    const out = compileExcelHeuristically(
      matrix([row(['一、技术', '架构', '15'], { signals: { detectedNumericValues: [15] } })], {
        headersBySheet: { 评分表: ['A', 'B', 'C'] },
      }),
    );
    expect(out.schemaJson.dimensions[0].title).toBe('一、技术');
    expect(only(out)).toMatchObject({ title: '架构', scoring: { maxScore: 15 } });
  });

  test('compiles only the selected sheets and says which were skipped', () => {
    const out = compile(
      [
        row(['1', '技术', '甲', '', '10', ''], { sheetName: '评分表' }),
        row(['1', '名单', '张三', '', '', ''], { sheetName: '专家名单' }),
      ],
      {
        sheetNames: ['评分表', '专家名单'],
        selectedSheetNames: ['评分表'],
        sheetSummaries: [
          {
            sheetName: '评分表',
            role: 'RUBRIC_DEFINITION',
            headerRowNo: 1,
            dataRowCount: 1,
            referencedBySheets: [],
            rubricRichnessScore: 5,
            selected: true,
          },
          {
            sheetName: '专家名单',
            role: 'EXPERT_ROSTER',
            headerRowNo: 1,
            dataRowCount: 1,
            referencedBySheets: [],
            rubricRichnessScore: 0,
            selected: false,
            skipReason: '专家名单',
          },
        ],
      },
    );
    expect(items(out).map((it) => it.title)).toEqual(['甲']);
    expect(out.warnings[0]).toBe(
      '工作簿共含 2 个工作表，已选用主评分表 「评分表」 进行规则编译；已自动跳过：「专家名单」(专家名单)。',
    );
  });

  test('keeps a discretionary business clause in the summary note and warns once', () => {
    const out = compile([
      row([
        '1',
        '成果',
        '专利',
        '',
        '通过/完成率',
        '完成率不低于85%，未完成项由专家评估是否能够通过终验评审。',
      ]),
      row(['2', '成果', '软著', '', '通过/完成率', '完成率不低于90%，未完成扣除5万元']),
    ]);
    expect(out.warnings.filter((w) => w.includes('商务/酌情放行条款'))).toHaveLength(1);
    expect(out.schemaJson.verdictRule.customSummaryNote).toBe(
      '所有通过项均通过方可通过。 补充说明：完成率不低于85%，未完成项由专家评估是否能够通过终验评审。',
    );
  });

  test('merges cell notes into the SOP and counts them in a warning', () => {
    const out = compile([row(['1', '技术', '甲', '', '10', ''], { notes: ['看附件三'] })], {
      totalNotesCount: 1,
    });
    expect(out.sopMarkdown).toContain('- **批注补充**：看附件三');
    expect(out.warnings).toContain('已识别并提取 1 条单元格批注合并至对应条目与 SOP 说明。');
  });

  test('falls back to a default skeleton named after the rubric when nothing is usable', () => {
    const out = compile([row(['合计', '', '', '', '100', ''])]);
    expect(out.schemaJson.dimensions.map((d) => d.title)).toEqual(['测试模型']);
    expect(items(out).map((it) => it.itemId)).toEqual(['item_01', 'item_02', 'item_03']);
    expect(out.warnings).toContain(
      '未能从表格正文提取有效评估行，已生成默认评分模型骨架供人工补充。',
    );
    expect(out.sopMarkdown).toContain('<!-- item:item_01 -->');
  });
});
