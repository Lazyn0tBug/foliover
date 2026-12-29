import { describe, expect, test } from 'bun:test';
import {
  groupMaterialCopies,
  latestBaseline,
  nextVersionNo,
  normalizeMaterialSubmission,
  type Material,
} from '../src/index.ts';

const m = (id: string, seriesId: string, versionNo: number, uploadedAt: string): Material => ({
  id,
  projectId: 'P',
  materialKindCode: 'SYSTEM_DESIGN',
  seriesId,
  versionNo,
  title: id,
  form: 'FILE',
  url: null,
  fileName: `${id}.pdf`,
  fileSize: 1,
  mimeType: 'application/pdf',
  checksum: 'x',
  storagePath: 'materials/x',
  note: null,
  uploadedBy: 'U',
  uploadedAt,
});

describe('资料的提交、版本与最新基线', () => {
  test('名称缺省取文件名或链接；链接须为 http 或 https', () => {
    expect(
      normalizeMaterialSubmission({ form: 'FILE', fileName: '系统设计说明书.v2.pdf' }).title,
    ).toBe('系统设计说明书.v2');
    expect(
      normalizeMaterialSubmission({ form: 'LINK', url: ' https://repo.example/build/1 ' }),
    ).toEqual({
      title: 'https://repo.example/build/1',
      form: 'LINK',
      url: 'https://repo.example/build/1',
      note: null,
    });
    expect(() => normalizeMaterialSubmission({ form: 'LINK', url: 'ftp://x' })).toThrow('http');
    expect(() => normalizeMaterialSubmission({ form: 'FILE' })).toThrow('文件');
    expect(() =>
      normalizeMaterialSubmission({ form: 'FILE', fileName: 'a.pdf', title: 'x'.repeat(101) }),
    ).toThrow('100');
  });

  test('同一份的版本从新到旧；各份的最新版本组成最新基线', () => {
    const rows = [
      m('a1', 'a1', 1, '2026-12-01T00:00:00Z'),
      m('a2', 'a1', 2, '2026-12-03T00:00:00Z'),
      m('b1', 'b1', 1, '2026-12-02T00:00:00Z'),
    ];
    const copies = groupMaterialCopies(rows);
    expect(copies.map((c) => c.seriesId)).toEqual(['a1', 'b1']);
    expect(copies[0]!.versions.map((v) => v.versionNo)).toEqual([2, 1]);
    expect(latestBaseline(rows).map((r) => r.id)).toEqual(['a2', 'b1']);
    // 清理了最新版本，上一个版本成为最新
    expect(latestBaseline(rows.filter((r) => r.id !== 'a2')).map((r) => r.id)).toEqual([
      'b1',
      'a1',
    ]);
    expect(nextVersionNo([{ versionNo: 1 }, { versionNo: 3 }])).toBe(4);
    expect(nextVersionNo([])).toBe(1);
  });
});
