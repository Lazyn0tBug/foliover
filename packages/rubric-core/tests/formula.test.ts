import { describe, expect, test } from 'bun:test';
import {
  FormulaError,
  evaluateFormula,
  parseFormula,
  templateToFormula,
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

describe('公式范本', () => {
  const evalTpl = (
    kind: Parameters<typeof templateToFormula>[0],
    params: Record<string, unknown>,
    max: number | undefined,
    vars: Record<string, FormulaValue>,
  ) => {
    const { formula, inputs } = templateToFormula(kind, params, max);
    expect(inputs.length).toBe(1);
    return run(formula, { ...vars, ...(max !== undefined ? { 满分: max } : {}) });
  };

  test('规则计分：从上往下第一个满足的档位，都不满足得 0', () => {
    const params = {
      inputName: '覆盖率',
      unit: '%',
      tiers: [
        { operator: '>=', value: 95, score: 10 },
        { operator: '>=', value: 90, score: 8 },
      ],
    };
    expect(templateToFormula('RULE_TIERS', params, 10).formula).toBe(
      'IF(覆盖率 >= 95, 10, IF(覆盖率 >= 90, 8, 0))',
    );
    expect(evalTpl('RULE_TIERS', params, 10, { 覆盖率: 96 })).toBe(10);
    expect(evalTpl('RULE_TIERS', params, 10, { 覆盖率: 91 })).toBe(8);
    expect(evalTpl('RULE_TIERS', params, 10, { 覆盖率: 50 })).toBe(0);
    expect(() =>
      templateToFormula(
        'RULE_TIERS',
        { inputName: 'x', tiers: [{ operator: '>=', value: 1, score: 20 }] },
        10,
      ),
    ).toThrow(FormulaError);
  });

  test('比例积分：两端截断，支持越小越好', () => {
    const up = { inputName: '完成率', fullValue: 100 };
    expect(evalTpl('RATIO_SCORE', up, 20, { 完成率: 50 })).toBe(10);
    expect(evalTpl('RATIO_SCORE', up, 20, { 完成率: 150 })).toBe(20);
    expect(evalTpl('RATIO_SCORE', up, 20, { 完成率: -5 })).toBe(0);
    const down = { inputName: '耗时', fullValue: 100, zeroValue: 300 };
    expect(evalTpl('RATIO_SCORE', down, 10, { 耗时: 200 })).toBe(5);
    expect(() => templateToFormula('RATIO_SCORE', { inputName: 'x', fullValue: 0 }, 10)).toThrow();
  });

  test('扣分制与计数计分：最低 0、最高满分', () => {
    expect(evalTpl('DEDUCTION', { inputName: '缺陷数', unitScore: 2 }, 10, { 缺陷数: 3 })).toBe(4);
    expect(evalTpl('DEDUCTION', { inputName: '缺陷数', unitScore: 2 }, 10, { 缺陷数: 9 })).toBe(0);
    expect(evalTpl('COUNT_SCORE', { inputName: '专利数', unitScore: 2 }, 5, { 专利数: 2 })).toBe(4);
    expect(evalTpl('COUNT_SCORE', { inputName: '专利数', unitScore: 2 }, 5, { 专利数: 9 })).toBe(5);
  });

  test('是/否计分、数值比较与是/否通过', () => {
    expect(evalTpl('BOOL_SCORE', { inputName: '材料齐全' }, 5, { 材料齐全: true })).toBe(5);
    expect(evalTpl('BOOL_SCORE', { inputName: '材料齐全' }, 5, { 材料齐全: false })).toBe(0);
    const cmp = { inputName: 'P99耗时', operator: '<=', targetValue: 200, unit: 'ms' };
    expect(templateToFormula('COMPARE_PASS', cmp).formula).toBe('P99耗时 <= 200');
    expect(evalTpl('COMPARE_PASS', cmp, undefined, { P99耗时: 180 })).toBe(true);
    expect(evalTpl('COMPARE_PASS', cmp, undefined, { P99耗时: 250 })).toBe(false);
    expect(
      evalTpl('BOOL_PASS', { inputName: '通过等保测评' }, undefined, { 通过等保测评: true }),
    ).toBe(true);
  });

  test('录入值名称不能是保留字，计分范本必须给满分', () => {
    expect(() => templateToFormula('BOOL_PASS', { inputName: 'IF' })).toThrow(FormulaError);
    expect(() => templateToFormula('BOOL_PASS', { inputName: '满分' })).toThrow(FormulaError);
    expect(() => templateToFormula('BOOL_PASS', { inputName: '1abc' })).toThrow(FormulaError);
    expect(() => templateToFormula('BOOL_SCORE', { inputName: 'ok' })).toThrow(FormulaError);
  });
});
