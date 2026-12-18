import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import { removeTempDir } from './support/temp-dir.ts';

function errno(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code });
}

/** 按次序抛出给定错误，用完后成功；记录被调用了几次 */
function flakyRm(failures: NodeJS.ErrnoException[]) {
  const calls = { count: 0 };
  const rm = () => {
    calls.count += 1;
    const next = failures.shift();
    if (next) throw next;
  };
  return { rm, calls };
}

describe('removeTempDir', () => {
  const realDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-temp-dir-'));
  afterAll(() => removeTempDir(realDir));

  test('removes a real directory with nested files', () => {
    fs.mkdirSync(path.join(realDir, 'a', 'b'), { recursive: true });
    fs.writeFileSync(path.join(realDir, 'a', 'b', 'x.db'), 'x');
    removeTempDir(realDir);
    expect(fs.existsSync(realDir)).toBe(false);
  });

  test('missing directory is not an error', () => {
    expect(() => removeTempDir(path.join(realDir, 'never-created'))).not.toThrow();
  });

  test('retries while the directory is busy, then succeeds without warning', () => {
    const { rm, calls } = flakyRm([errno('EBUSY'), errno('EPERM'), errno('ENOTEMPTY')]);
    const warnings: string[] = [];
    removeTempDir('/tmp/x', { rm, delayMs: 0, warn: (m) => warnings.push(m) });
    expect(calls.count).toBe(4);
    expect(warnings).toEqual([]);
  });

  test('gives up after the last attempt with one warning naming the directory and code', () => {
    const { rm, calls } = flakyRm(Array.from({ length: 10 }, () => errno('EBUSY')));
    const warnings: string[] = [];
    removeTempDir('/tmp/busy-dir', { rm, attempts: 3, delayMs: 0, warn: (m) => warnings.push(m) });
    expect(calls.count).toBe(3);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('EBUSY');
    expect(warnings[0]).toContain('/tmp/busy-dir');
  });

  test('other errors are thrown at once without retrying', () => {
    const { rm, calls } = flakyRm([errno('EINVAL')]);
    expect(() => removeTempDir('/tmp/x', { rm, delayMs: 0, warn: () => {} })).toThrow('EINVAL');
    expect(calls.count).toBe(1);
  });
});
