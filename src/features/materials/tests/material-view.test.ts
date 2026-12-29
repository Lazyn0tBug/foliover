import { describe, expect, test } from 'bun:test';
import { formatFileSize, versionLabel } from '../material-view.ts';

describe('项目材料页的显示', () => {
  test('文件大小按 B、KB、MB 显示', () => {
    expect(formatFileSize(null)).toBe('');
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2.0 KB');
    expect(formatFileSize(3 * 1024 * 1024)).toBe('3.0 MB');
  });

  test('版本说明', () => {
    expect(versionLabel(1, 1)).toBe('第 1 版');
    expect(versionLabel(2, 3)).toBe('第 2 版，共 3 版');
  });
});
