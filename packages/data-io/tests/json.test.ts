import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import {
  mergeJsonPatch,
  parseJsonWithSchema,
  readJsonb,
  redactJson,
  safeParseJson,
  stableStringify,
} from '../src/json/index.ts';

describe('data-io/json', () => {
  test('safeParseJson handles empty, object, valid JSON and corrupt JSON with callback', () => {
    expect(safeParseJson(null, { a: 1 })).toEqual({ a: 1 });
    expect(safeParseJson(undefined, ['x'])).toEqual(['x']);
    expect(safeParseJson('   ', 42)).toBe(42);
    expect(safeParseJson({ ready: true }, { ready: false })).toEqual({ ready: true });
    expect(safeParseJson('{"k":2}', { k: 0 })).toEqual({ k: 2 });

    const seen: Array<{ length: number }> = [];
    expect(
      safeParseJson(
        '{bad json',
        { fallback: true },
        {
          onCorrupt: ({ length }) => seen.push({ length }),
        },
      ),
    ).toEqual({ fallback: true });
    expect(seen).toEqual([{ length: 9 }]);
  });

  test('readJsonb preserves top-level strings and falls back only on null/undefined', () => {
    expect(readJsonb('2026-12-31', '')).toBe('2026-12-31');
    expect(readJsonb(0, 10)).toBe(0);
    expect(readJsonb(false, true)).toBe(false);
    expect(readJsonb(null, 'default')).toBe('default');
    expect(readJsonb(undefined, { x: 1 })).toEqual({ x: 1 });
  });

  test('parseJsonWithSchema validates both JSON strings and objects', () => {
    const schema = z.object({ name: z.string().min(1), count: z.number().int() });

    expect(parseJsonWithSchema('{"name":"alpha","count":3}', schema)).toEqual({
      ok: true,
      data: { name: 'alpha', count: 3 },
    });
    expect(parseJsonWithSchema({ name: 'beta', count: 1 }, schema)).toEqual({
      ok: true,
      data: { name: 'beta', count: 1 },
    });

    const badJson = parseJsonWithSchema('{broken', schema);
    expect(badJson.ok).toBe(false);
    if (!badJson.ok) expect(badJson.parseError).toBeDefined();

    const invalid = parseJsonWithSchema('{"name":"","count":1.5}', schema);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.issues.length).toBeGreaterThanOrEqual(2);
  });

  test('mergeJsonPatch preserves untouched keys, skips undefined, and handles deleteOnNull', () => {
    const schema = z.object({
      a: z.number().optional(),
      b: z.string().nullable().optional(),
      c: z.boolean().optional(),
    });
    const base = { a: 1, b: 'keep', c: true };

    const updated = mergeJsonPatch(base, { a: undefined, b: 'next' }, schema);
    expect(updated).toEqual({ a: 1, b: 'next', c: true });
    expect(base.b).toBe('keep');

    const cleared = mergeJsonPatch(base, { b: null }, schema, { deleteOnNull: true });
    expect(cleared).toEqual({ a: 1, c: true });
    expect('b' in cleared).toBe(false);

    const nulled = mergeJsonPatch(base, { b: null }, schema);
    expect(nulled).toEqual({ a: 1, b: null, c: true });
  });

  test('stableStringify sorts nested object keys deterministically and respects Date / toJSON', () => {
    const at = new Date('2026-12-31T00:00:00.000Z');
    const a = { z: 1, at, a: { d: 4, b: 2, undef: undefined }, list: [{ y: 2, x: 1 }] };
    const b = { a: { b: 2, d: 4 }, at, list: [{ x: 1, y: 2 }], z: 1 };
    expect(stableStringify(a)).toBe(stableStringify(b));
    expect(stableStringify(a)).toBe(
      '{"a":{"b":2,"d":4},"at":"2026-12-31T00:00:00.000Z","list":[{"x":1,"y":2}],"z":1}',
    );
    expect(stableStringify(undefined)).toBe('null');
  });

  test('redactJson recursively masks sensitive keys, preserves shared DAG refs, and guards cycles', () => {
    const shared = { code: 'OK', secret: 'top' };
    const payload: Record<string, unknown> = {
      user: 'alice',
      apiKey: 'sk-123',
      nested: { dbPassword: 'pwd', access_token: 'tok', ok: 1 },
      items: [{ Authorization: 'Bearer xyz' }],
      ref1: shared,
      ref2: shared,
    };
    payload.self = payload;

    const redacted = redactJson(payload) as Record<string, unknown>;
    expect(redacted.user).toBe('alice');
    expect(redacted.apiKey).toBe('[REDACTED]');
    expect(redacted.nested).toEqual({
      dbPassword: '[REDACTED]',
      access_token: '[REDACTED]',
      ok: 1,
    });
    expect(redacted.items).toEqual([{ Authorization: '[REDACTED]' }]);
    expect(redacted.ref1).toEqual({ code: 'OK', secret: '[REDACTED]' });
    expect(redacted.ref2).toEqual({ code: 'OK', secret: '[REDACTED]' });
    expect(redacted.self).toBe('[CIRCULAR]');
  });
});
