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

describe('公式范本（v7.2：个数）', () => {
  /** 用应完成、已完成代入范本公式（完成率由此算出） */
  const evalTpl = (
    kind: Parameters<typeof templateToFormula>[0],
    params: Record<string, unknown>,
    max: number | undefined,
    target: number,
    actual: number,
  ) => {
    const { formula } = templateToFormula(kind, params, max);
    return run(formula, {
      应完成: target,
      已完成: actual,
      完成率: (actual / target) * 100,
      ...(max !== undefined ? { 满分: max } : {}),
    });
  };

  test('按完成率分档：门槛自动从高到低，达到的最高档得分，都达不到得 0', () => {
    const params = {
      tiers: [
        { minRate: 60, score: 5 },
        { minRate: 100, score: 8 },
      ],
    };
    expect(templateToFormula('RATE_TIERS', params, 8).formula).toBe(
      'IF(完成率 >= 100, 8, IF(完成率 >= 60, 5, 0))',
    );
    expect(evalTpl('RATE_TIERS', params, 8, 6, 6)).toBe(8);
    expect(evalTpl('RATE_TIERS', params, 8, 6, 4)).toBe(5);
    expect(evalTpl('RATE_TIERS', params, 8, 6, 3)).toBe(0);
    expect(() =>
      templateToFormula('RATE_TIERS', { tiers: [{ minRate: 50, score: 20 }] }, 10),
    ).toThrow(FormulaError);
    expect(() =>
      templateToFormula(
        'RATE_TIERS',
        {
          tiers: [
            { minRate: 50, score: 2 },
            { minRate: 50, score: 3 },
          ],
        },
        10,
      ),
    ).toThrow('不能重复');
  });

  test('按完成数分档：6 个完成 4 个得 5 分，完成 6 个得 8 分', () => {
    const params = {
      tiers: [
        { minCount: 6, score: 8 },
        { minCount: 4, score: 5 },
      ],
    };
    expect(evalTpl('COUNT_TIERS', params, 8, 6, 6)).toBe(8);
    expect(evalTpl('COUNT_TIERS', params, 8, 6, 4)).toBe(5);
    expect(evalTpl('COUNT_TIERS', params, 8, 6, 3)).toBe(0);
    expect(() =>
      templateToFormula('COUNT_TIERS', { tiers: [{ minCount: 1.5, score: 1 }] }, 8),
    ).toThrow('整数');
  });

  test('按完成率折算：超额完成封顶满分', () => {
    expect(evalTpl('RATE_SCORE', {}, 20, 4, 2)).toBe(10);
    expect(evalTpl('RATE_SCORE', {}, 20, 4, 8)).toBe(20);
    expect(evalTpl('RATE_SCORE', {}, 20, 4, 0)).toBe(0);
  });

  test('按未完成数扣分：最低 0，超额完成不加分', () => {
    expect(evalTpl('SHORTFALL_DEDUCTION', { perMissing: 2 }, 10, 5, 2)).toBe(4);
    expect(evalTpl('SHORTFALL_DEDUCTION', { perMissing: 2 }, 10, 9, 0)).toBe(0);
    expect(evalTpl('SHORTFALL_DEDUCTION', { perMissing: 2 }, 10, 5, 7)).toBe(10);
    expect(() => templateToFormula('SHORTFALL_DEDUCTION', { perMissing: 0 }, 10)).toThrow(
      FormulaError,
    );
  });

  test('完成率达标与完成数达标', () => {
    expect(templateToFormula('RATE_PASS', { minRate: 80 }).formula).toBe('完成率 >= 80');
    expect(evalTpl('RATE_PASS', { minRate: 80 }, undefined, 5, 4)).toBe(true);
    expect(evalTpl('RATE_PASS', { minRate: 80 }, undefined, 5, 3)).toBe(false);
    expect(templateToFormula('COUNT_PASS', {}).formula).toBe('已完成 >= 应完成');
    expect(evalTpl('COUNT_PASS', {}, undefined, 3, 3)).toBe(true);
    expect(evalTpl('COUNT_PASS', {}, undefined, 3, 2)).toBe(false);
    expect(evalTpl('COUNT_PASS', { minCount: 2 }, undefined, 3, 2)).toBe(true);
  });

  test('计分范本必须给满分，未知范本报错', () => {
    expect(() => templateToFormula('RATE_SCORE', {})).toThrow(FormulaError);
    expect(() =>
      templateToFormula('COMPARE_PASS' as Parameters<typeof templateToFormula>[0], {}),
    ).toThrow('未知的公式范本');
  });
});
