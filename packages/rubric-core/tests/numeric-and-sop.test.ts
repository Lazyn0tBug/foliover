import { describe, expect, test } from 'bun:test';
import {
  isStepMultiple,
  parseSopAnchors,
  removeSopAnchor,
  roundHalfUp,
  roundHalfUp2,
  upsertSopAnchor,
} from '../src/index.ts';

describe('@foliover/rubric-core helpers', () => {
  test('roundHalfUp2 rounds half up without float drift', () => {
    expect(roundHalfUp2(1.005)).toBe(1.01);
    expect(roundHalfUp2(83.335)).toBe(83.34);
    expect(roundHalfUp2(2)).toBe(2);
  });

  test('roundHalfUp2：运算误差、大数与负数按十进制四舍五入', () => {
    // 运算产生的二进制误差：250.005 / 3 在双精度下是 83.33499999999999
    expect(roundHalfUp2(250.005 / 3)).toBe(83.34);
    expect(roundHalfUp2(0.1 + 0.2)).toBe(0.3);
    expect(roundHalfUp2(1.0049999)).toBe(1);
    // 上百万的数值：旧写法的固定补偿 1e-12 小于浮点误差，会舍成 1234567
    expect(roundHalfUp2(1234567.005)).toBe(1234567.01);
    expect(roundHalfUp2(9999999.995)).toBe(10000000);
    expect(roundHalfUp2(12345678.125)).toBe(12345678.13);
    // 负数按绝对值舍入，不出现 -0
    expect(roundHalfUp2(-1.005)).toBe(-1.01);
    expect(roundHalfUp2(-83.335)).toBe(-83.34);
    expect(Object.is(roundHalfUp2(-0.004), 0)).toBe(true);
    expect(Object.is(roundHalfUp2(-0.0025), 0)).toBe(true);
    // 边界：半个最小单位、极小数、超出精度的大数、非有限值
    expect(roundHalfUp2(0.005)).toBe(0.01);
    expect(roundHalfUp2(1e-9)).toBe(0);
    expect(roundHalfUp2(1e21)).toBe(1e21);
    expect(roundHalfUp2(Number.NaN)).toBeNaN();
    expect(roundHalfUp2(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
  });

  test('roundHalfUp 支持 0~10 位，其他位数报错', () => {
    expect(roundHalfUp(2.5, 0)).toBe(3);
    expect(roundHalfUp(-2.5, 0)).toBe(-3);
    expect(roundHalfUp(1.23456785, 7)).toBe(1.2345679);
    expect(roundHalfUp(0.0000005, 6)).toBe(0.000001);
    expect(() => roundHalfUp(1, -1)).toThrow();
    expect(() => roundHalfUp(1, 1.5)).toThrow();
    expect(() => roundHalfUp(1, 11)).toThrow();
  });

  test('isStepMultiple tolerates float error', () => {
    expect(isStepMultiple(7.5, 0.5)).toBe(true);
    expect(isStepMultiple(0.3, 0.1)).toBe(true);
    expect(isStepMultiple(7.3, 0.5)).toBe(false);
    expect(isStepMultiple(1, 0)).toBe(false);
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
