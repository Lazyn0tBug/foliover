import { describe, expect, test } from 'bun:test';
import {
  isStepMultiple,
  parseSopAnchors,
  removeSopAnchor,
  roundHalfUp2,
  upsertSopAnchor,
} from '../src/index.ts';

describe('@foliover/rubric-core helpers', () => {
  test('roundHalfUp2 rounds half up without float drift', () => {
    expect(roundHalfUp2(1.005)).toBe(1.01);
    expect(roundHalfUp2(83.335)).toBe(83.34);
    expect(roundHalfUp2(2)).toBe(2);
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
