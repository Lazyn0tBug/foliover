import { describe, expect, test } from 'bun:test';
import { COMPARISON_TEXT_RE, detectOperatorAndTarget } from '../src/excel/rubric-sheets.ts';
import type { CompareOperator } from '../src/excel/rubric-types.ts';

// 读取评分表时，每行先看有没有比较说法（signals.hasOperator），再取比较符与阈值；
// 两处认得的中文写法要一致，否则“不少于 3 篇”这类纯数量写法会被当成没有阈值。

describe('Excel rubric reading: comparison wordings', () => {
  test.each<[string, CompareOperator, number, string | undefined]>([
    ['不低于 90 分', '>=', 90, '分'],
    ['不少于 3 篇', '>=', 3, undefined],
    ['至少 5 次', '>=', 5, '次'],
    ['不小于 80%', '>=', 80, '%'],
    ['达到 85%', '>=', 85, '%'],
    ['不高于 200ms', '<=', 200, 'ms'],
    ['不超过 2 个', '<=', 2, '个'],
    ['不多于 3 个', '<=', 3, '个'],
    ['不大于 1.5 秒', '<=', 1.5, '秒'],
  ])('%s is a comparison with its threshold', (text, operator, targetValue, unit) => {
    expect(COMPARISON_TEXT_RE.test(text)).toBe(true);
    expect(detectOperatorAndTarget(text)).toEqual({ operator, targetValue, unit });
  });

  test.each(['达到要求', '至少由两名专家确认', '不少于两篇', '3 篇以上'])(
    '%s is not a comparison',
    (text) => {
      expect(COMPARISON_TEXT_RE.test(text)).toBe(false);
    },
  );
});
