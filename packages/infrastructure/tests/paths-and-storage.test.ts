import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import {
  isInside,
  listFilesNewestFirst,
  pruneOldFiles,
  removeIfExists,
  resolveInside,
} from '../src/paths.ts';
import {
  resolveArtifactDiskPath,
  storeContentAddressedArtifact,
  toStorageUri,
} from '../src/storage.ts';
import { fileSafeTimestamp, localDateKey } from '../src/time.ts';

// pathe 在任何系统上都按同一套规则理解 Windows 路径，所以 Windows 的场景可以直接在这里测。
describe('isInside / resolveInside', () => {
  test('POSIX 根目录：子路径在内，越界与同名前缀目录不在内', () => {
    expect(isInside('/srv/dist', '/srv/dist/assets/a.js')).toBe(true);
    expect(isInside('/srv/dist', '/srv/dist')).toBe(false);
    expect(isInside('/srv/dist', '/srv/dist', { allowRoot: true })).toBe(true);
    expect(isInside('/srv/dist', '/srv/dist-old/a.js')).toBe(false);
    expect(isInside('/srv/dist', '/srv/a.js')).toBe(false);
  });

  test('Windows 根目录：请求路径带前导 / 仍落在 dist 内（旧写法会解析到盘符根目录）', () => {
    const dist = 'D:\\code\\foliover\\dist';
    expect(resolveInside(dist, '/assets/index-abc.js')).toBe(
      'D:/code/foliover/dist/assets/index-abc.js',
    );
    expect(resolveInside(dist, '/index.html')).toBe('D:/code/foliover/dist/index.html');
    expect(resolveInside(dist, 'assets\\a.css')).toBe('D:/code/foliover/dist/assets/a.css');
  });

  test('Windows：盘符大小写不同视为同一目录，跨盘符视为越界', () => {
    expect(isInside('D:/data', 'd:\\data\\x.log')).toBe(true);
    expect(isInside('D:/data', 'C:/data/x.log')).toBe(false);
  });

  test('越界写法一律返回 null', () => {
    for (const root of ['/srv/dist', 'D:\\code\\foliover\\dist']) {
      expect(resolveInside(root, '/../secret.txt')).toBeNull();
      expect(resolveInside(root, '..', 'secret.txt')).toBeNull();
      expect(resolveInside(root, '/a\\..\\..\\secret.txt')).toBeNull();
      expect(resolveInside(root, '/')).toBeNull();
    }
  });
});

describe('time helpers', () => {
  test('localDateKey 用本地日期并补零', () => {
    expect(localDateKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });

  test('fileSafeTimestamp 不含 Windows 文件名不允许的冒号，且可按字典序排序', () => {
    const a = fileSafeTimestamp(new Date('2026-12-17T02:30:00.123Z'));
    const b = fileSafeTimestamp(new Date('2026-12-17T10:00:00.000Z'));
    expect(a).toBe('2026-12-17T02-30-00-123Z');
    expect(a.includes(':')).toBe(false);
    expect([b, a].sort()).toEqual([a, b]);
  });
});

describe('目录辅助函数与内容寻址存储', () => {
  let tmpDir: string;
  const prevStorageRoot = process.env.STORAGE_ROOT;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-paths-'));
    process.env.STORAGE_ROOT = path.join(tmpDir, 'store');
  });

  afterAll(() => {
    if (prevStorageRoot === undefined) delete process.env.STORAGE_ROOT;
    else process.env.STORAGE_ROOT = prevStorageRoot;
    removeIfExists(tmpDir);
  });

  test('listFilesNewestFirst / pruneOldFiles 只看指定扩展名的文件', () => {
    const dir = path.join(tmpDir, 'backups');
    fs.mkdirSync(path.join(dir, 'nested.sqlite'), { recursive: true });
    for (const name of ['b_2.sqlite', 'b_1.sqlite', 'b_3.sqlite', 'note.txt']) {
      fs.writeFileSync(path.join(dir, name), 'x');
    }
    expect(listFilesNewestFirst(dir, '.sqlite')).toEqual([
      'b_3.sqlite',
      'b_2.sqlite',
      'b_1.sqlite',
    ]);
    expect(pruneOldFiles(dir, '.sqlite', 2)).toEqual(['b_1.sqlite']);
    expect(fs.readdirSync(dir).sort()).toEqual([
      'b_2.sqlite',
      'b_3.sqlite',
      'nested.sqlite',
      'note.txt',
    ]);
    expect(listFilesNewestFirst(path.join(tmpDir, 'missing'), '.sqlite')).toEqual([]);
  });

  test('storageUri 一律用 / 分隔，旧的反斜杠写法也能读到同一文件', () => {
    const buffer = Buffer.from('%PDF-1.7 test');
    const stored = storeContentAddressedArtifact({
      originalName: 'report.PDF',
      buffer,
      allowedExts: ['.pdf'],
      maxSizeMb: 1,
    });
    expect(stored.storageUri).toBe(
      toStorageUri('artifacts', stored.fileHash.slice(0, 2), `${stored.fileHash}.pdf`),
    );
    expect(stored.storageUri.includes('\\')).toBe(false);
    const diskPath = resolveArtifactDiskPath(stored.storageUri);
    expect(fs.readFileSync(diskPath)).toEqual(buffer);
    expect(resolveArtifactDiskPath(stored.storageUri.replaceAll('/', '\\'))).toBe(diskPath);
  });

  test('越出存储根目录的 storageUri 被拒绝', () => {
    expect(() => resolveArtifactDiskPath('../outside.pdf')).toThrow('非法文件路径访问');
    expect(() => resolveArtifactDiskPath('artifacts\\..\\..\\outside.pdf')).toThrow(
      '非法文件路径访问',
    );
  });
});
