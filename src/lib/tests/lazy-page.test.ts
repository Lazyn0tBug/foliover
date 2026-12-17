import { describe, expect, test } from 'bun:test';
import {
  CHUNK_RELOAD_COOLDOWN_MS,
  PageLoadError,
  claimChunkReload,
  isChunkLoadError,
} from '../lazy-page.ts';

function memoryStore() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

describe('页面按需加载失败的处理', () => {
  test('认出各浏览器的代码文件加载失败，不误认页面自身的错误', () => {
    expect(
      isChunkLoadError(
        new TypeError('Failed to fetch dynamically imported module: /assets/X-abc.js'),
      ),
    ).toBe(true);
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/X.css'))).toBe(true);
    expect(
      isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'x')")),
    ).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });

  test('冷却期内只刷新一次，过了冷却期可再刷新', () => {
    const store = memoryStore();
    const t0 = 1_000_000;
    expect(claimChunkReload(store, t0)).toBe(true);
    expect(claimChunkReload(store, t0 + 5_000)).toBe(false);
    expect(claimChunkReload(store, t0 + CHUNK_RELOAD_COOLDOWN_MS + 1)).toBe(true);
  });

  test('存储不可用或读写出错时不刷新，避免无法判断而反复刷新', () => {
    expect(claimChunkReload(undefined, 1)).toBe(false);
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {},
    };
    expect(claimChunkReload(broken, 1)).toBe(false);
  });

  test('不再刷新时给出可读的错误，并保留原始原因', () => {
    const cause = new TypeError('Failed to fetch dynamically imported module');
    const err = new PageLoadError(cause);
    expect(err.message).toContain('请刷新浏览器');
    expect(err.cause).toBe(cause);
  });
});
