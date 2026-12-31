import { describe, expect, test } from 'bun:test';
import { normalizeJsonRecord, normalizeTaskConfig } from '../src/common/extensions.ts';

describe('Schema-on-Write JSON extension validators', () => {
  test('normalizeJsonRecord accepts scalar and string[] values and rejects invalid shapes', () => {
    expect(normalizeJsonRecord(undefined)).toEqual({});
    expect(normalizeJsonRecord(null)).toEqual({});
    expect(
      normalizeJsonRecord({
        inventor: '张三',
        amount: 120.5,
        verified: true,
        note: null,
        tags: ['AI', '核心'],
      }),
    ).toEqual({
      inventor: '张三',
      amount: 120.5,
      verified: true,
      note: null,
      tags: ['AI', '核心'],
    });
    expect(() => normalizeJsonRecord(['bad'])).toThrow('键值对象');
    expect(() => normalizeJsonRecord({ nested: { a: 1 } })).toThrow('不受支持');
    expect(() => normalizeJsonRecord({ badNum: Number.POSITIVE_INFINITY })).toThrow('有限数字');
  });

  test('normalizeTaskConfig validates requireMaterial, customFields, and extra', () => {
    expect(normalizeTaskConfig(undefined)).toEqual({});
    expect(
      normalizeTaskConfig({
        requireMaterial: true,
        customFields: [{ key: 'approval_no', label: '批复文号', required: true }],
        extra: { category: '立项' },
      }),
    ).toEqual({
      requireMaterial: true,
      customFields: [{ key: 'approval_no', label: '批复文号', required: true }],
      extra: { category: '立项' },
    });
    expect(() =>
      normalizeTaskConfig({
        customFields: [
          { key: 'dup', label: 'A' },
          { key: 'dup', label: 'B' },
        ],
      }),
    ).toThrow('重复');
    expect(() =>
      normalizeTaskConfig({
        customFields: [{ key: 'bad key!', label: 'A' }],
      }),
    ).toThrow('字母、数字或下划线');
  });
});
