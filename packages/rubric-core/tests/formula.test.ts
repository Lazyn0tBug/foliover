import { describe, expect, test } from 'bun:test';
import {
  FORMULA_MODELS,
  FormulaError,
  checkFormula,
  checkObjectiveSamples,
  evaluateFormula,
  formulaModel,
  parseFormula,
  typeCheckFormula,
  type FormulaValue,
  type FormulaValueType,
} from '../src/index.ts';

function run(src: string, vars: Record<string, FormulaValue>): FormulaValue {
  return evaluateFormula(parseFormula(src), new Map(Object.entries(vars)));
}

function typeOf(src: string, vars: Record<string, FormulaValueType>): FormulaValueType {
  return typeCheckFormula(parseFormula(src), new Map(Object.entries(vars)));
}

describe('公式引擎：解析、类型检查与求值', () => {
  test('四则运算、优先级、负号与括号', () => {
    expect(run('1 + 2 * 3', {})).toBe(7);
    expect(run('(1 + 2) * 3', {})).toBe(9);
    expect(run('-2 * -3', {})).toBe(6);
    expect(run('10 / 4', {})).toBe(2.5);
  });

  test('中文变量名、函数与比较', () => {
    expect(run('MIN(实际支出 / 预算, 1) * 满分', { 实际支出: 80, 预算: 100, 满分: 10 })).toBe(8);
    expect(run('IF(覆盖率 >= 95, 10, IF(覆盖率 >= 90, 8, 0))', { 覆盖率: 92 })).toBe(8);
    expect(run('AND(a > 1, NOT(b))', { a: 2, b: false })).toBe(true);
    expect(run('ROUND(2.345, 2)', {})).toBe(2.35);
    expect(run('ROUND(1234567.005, 2)', {})).toBe(1234567.01);
    expect(run('ROUND(-2.5)', {})).toBe(-3);
    expect(run('ROUND(a / 3, 2)', { a: 250.005 })).toBe(83.34);
    expect(run('INT(-1.5)', {})).toBe(-2);
    expect(run('ABS(-3)', {})).toBe(3);
    expect(run('x == 1', { x: 1 })).toBe(true);
    expect(run('x != 1', { x: 1 })).toBe(false);
  });

  test('比较带容差：浮点误差不影响判定', () => {
    expect(run('0.1 + 0.2 = 0.3', {})).toBe(true);
    expect(run('0.1 + 0.2 >= 0.3', {})).toBe(true);
    expect(run('0.1 + 0.2 > 0.3', {})).toBe(false);
  });

  test('除以零与非有限结果报错', () => {
    expect(() => run('1 / x', { x: 0 })).toThrow(FormulaError);
  });

  test('语法错误、未知名称、未知函数、类型不符都在检查时报出', () => {
    expect(() => parseFormula('1 +')).toThrow(FormulaError);
    expect(() => parseFormula('')).toThrow(FormulaError);
    expect(() => parseFormula('a $ b')).toThrow(FormulaError);
    expect(() => parseFormula('SUM(1, 2)')).toThrow(FormulaError);
    expect(() => typeOf('a + b', { a: 'number' })).toThrow(FormulaError);
    expect(() => typeOf('IF(a, 1, 2)', { a: 'number' })).toThrow(FormulaError);
    expect(() => typeOf('a + 1', { a: 'boolean' })).toThrow(FormulaError);
    expect(typeOf('a >= 1', { a: 'number' })).toBe('boolean');
  });

  test('长度与嵌套深度有上限', () => {
    expect(() => parseFormula('1+'.repeat(600) + '1')).toThrow(FormulaError);
    expect(() => parseFormula('('.repeat(50) + '1' + ')'.repeat(50))).toThrow(FormulaError);
  });
});

describe('Excel 写法、IFS 与出错位置', () => {
  test('开头可以带 =，前后空白不影响', () => {
    expect(run('=1 + 2', {})).toBe(3);
    expect(run('  = MIN(3, 4)', {})).toBe(3);
    expect(() => parseFormula('=')).toThrow('不能为空');
  });

  test('IFS 按顺序取第一个满足的条件；都不满足时报错', () => {
    const f = 'IFS(x >= 100, 8, x >= 60, 5, TRUE, 0)';
    expect(run(f, { x: 120 })).toBe(8);
    expect(run(f, { x: 60 })).toBe(5);
    expect(run(f, { x: 10 })).toBe(0);
    expect(() => run('IFS(x > 1, 2)', { x: 0 })).toThrow('没有满足的条件');
    expect(typeOf('IFS(x > 1, TRUE, TRUE, FALSE)', { x: 'number' })).toBe('boolean');
  });

  test('IFS 参数必须成对，条件为是/否，各结果类型相同', () => {
    expect(() => parseFormula('IFS(1 > 0)')).toThrow('成对');
    expect(() => parseFormula('IFS(1 > 0, 1, 2)')).toThrow('成对');
    expect(() => typeOf('IFS(x, 1, TRUE, 0)', { x: 'number' })).toThrow('第 1 个条件');
    expect(() => typeOf('IFS(x > 1, 1, TRUE, FALSE)', { x: 'number' })).toThrow('类型必须相同');
  });

  test('错误带出错位置（从 0 起，按原公式计算，含开头的 =）', () => {
    const at = (src: string, vars: Record<string, FormulaValueType> = {}) => {
      try {
        typeCheckFormula(parseFormula(src), new Map(Object.entries(vars)));
      } catch (e) {
        return (e as FormulaError).position;
      }
      return 'ok';
    };
    expect(at('1 + $')).toBe(4);
    expect(at('=1 + $')).toBe(5);
    expect(at('SUM(1)')).toBe(0);
    expect(at('MIN(a, 论文数)', { a: 'number' })).toBe(7);
    expect(at('1 + (2')).toBe(6);
    expect(at('IF(a, 1, 2)', { a: 'number' })).toBe(3);
  });
});

describe('checkFormula 与公式模型', () => {
  test('检查结果类型并给出位置', () => {
    expect(checkFormula('已完成 >= 应完成', 'PASS_FAIL')).toEqual({ ok: true, usesCounts: true });
    expect(checkFormula('满分', 'SCORE')).toEqual({ ok: true, usesCounts: false });
    const wrongType = checkFormula('已完成 + 1', 'PASS_FAIL');
    expect(wrongType.ok).toBe(false);
    const unknown = checkFormula('已完成 >= 论文数', 'PASS_FAIL');
    expect(unknown).toMatchObject({ ok: false, position: 7 });
    expect(checkFormula('已完成 >= 满分', 'PASS_FAIL')).toMatchObject({ ok: false });
  });

  /** 用应完成、已完成代入（完成率由此算出） */
  const evalModel = (id: string, target: number, actual: number, max?: number) =>
    run(formulaModel(id)!.starterFormula, {
      应完成: target,
      已完成: actual,
      完成率: (actual / target) * 100,
      ...(max !== undefined ? { 满分: max } : {}),
    });

  test('六种公式模型的起始公式都能通过对应种类的检查', () => {
    expect(FORMULA_MODELS.map((m) => m.id)).toEqual([
      'RATE_TIERS',
      'COUNT_TIERS',
      'RATE_SCORE',
      'SHORTFALL_DEDUCTION',
      'RATE_PASS',
      'COUNT_PASS',
    ]);
    for (const m of FORMULA_MODELS) {
      expect(checkFormula(m.starterFormula, m.kind)).toEqual({ ok: true, usesCounts: true });
    }
  });

  test('起始公式的计算结果', () => {
    expect(evalModel('RATE_TIERS', 6, 6)).toBe(8);
    expect(evalModel('RATE_TIERS', 6, 4)).toBe(5);
    expect(evalModel('RATE_TIERS', 6, 3)).toBe(0);
    expect(evalModel('COUNT_TIERS', 6, 4)).toBe(5);
    expect(evalModel('RATE_SCORE', 4, 2, 20)).toBe(10);
    expect(evalModel('RATE_SCORE', 4, 8, 20)).toBe(20);
    expect(evalModel('SHORTFALL_DEDUCTION', 5, 2, 10)).toBe(4);
    expect(evalModel('SHORTFALL_DEDUCTION', 9, 0, 10)).toBe(0);
    expect(evalModel('RATE_PASS', 5, 4)).toBe(true);
    expect(evalModel('COUNT_PASS', 3, 2)).toBe(false);
  });
});

describe('确认时的自动样例', () => {
  const schemaWith = (formula: string, method: 'PASS' | 'SCORE' = 'PASS') =>
    ({
      schemaVersion: '3.0',
      defaultRetryPolicy: { allowRetry: false, maxAttempts: null, attemptScoreCaps: [] },
      verdictRule: { passScore: 60 },
      dimensions: [
        {
          dimensionId: 'd',
          title: '客观',
          items: [
            {
              itemId: 'o1',
              title: '用例完成率',
              scoring: { method: 'OBJECTIVE', resultKind: method, formula, maxScore: 10 },
            },
            { itemId: 's1', title: '主观', scoring: { method: 'EXPERT_SCORE', maxScore: 90 } },
          ],
        },
      ],
    }) as any;

  test('能正常求值的公式没有问题', () => {
    expect(checkObjectiveSamples(schemaWith('=完成率 >= 90'))).toEqual([]);
  });

  test('样例求值出错时指出评估项与所用样例', () => {
    const issues = checkObjectiveSamples(schemaWith('=已完成 / (应完成 - 应完成) >= 1'));
    expect(issues).toHaveLength(1);
    expect(issues[0]!.itemId).toBe('o1');
    expect(issues[0]!.message).toContain('样例');
    expect(issues[0]!.message).toContain('除以零');
  });

  test('可跳过指定的评估项（如已在公式检查里报过错的）', () => {
    expect(
      checkObjectiveSamples(schemaWith('=已完成 / (应完成 - 应完成) >= 1'), new Set(['o1'])),
    ).toEqual([]);
  });

  test('过多连续一元加号会触发嵌套深度限制而非栈溢出', () => {
    const deepPlus = `=${'+'.repeat(80)}1`;
    const res = checkFormula(deepPlus, 'SCORE');
    expect(res.ok).toBe(false);
  });
});
