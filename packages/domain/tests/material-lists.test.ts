import { describe, expect, test } from 'bun:test';
import {
  assertPublishable,
  assertSubmittedByList,
  missingEntries,
  normalizeMaterialListEntries,
  normalizeMaterialRole,
  type MaterialKind,
  type MaterialList,
} from '../src/index.ts';

const kind = (code: string, over: Partial<MaterialKind> = {}): MaterialKind => ({
  code,
  name: code,
  tags: [],
  defaultSubmitter: 'PROJECT_MEMBER',
  suggestedStages: [],
  suggestedTaskKinds: [],
  condition: null,
  note: null,
  sortOrder: 1,
  isActive: true,
  createdAt: '',
  updatedAt: '',
  ...over,
});

const kinds = [
  kind('APP', { name: '申报书' }),
  kind('OLD', { name: '旧材料', isActive: false }),
  kind('SIGN', { name: '签字材料', defaultSubmitter: 'BIZ_ADMIN', condition: 'SIGNED_MATERIAL' }),
  kind('REPORT', { name: '测试报告', defaultSubmitter: 'BIZ_ADMIN' }),
];

const list = (entries: MaterialList['entries'], status: MaterialList['status'] = 'PUBLISHED') =>
  ({
    id: 'L',
    taskId: 'T',
    sourceSetCode: null,
    status,
    publishedAt: null,
    entries,
  }) as MaterialList;

describe('材料清单：维护、发布、齐缺与按清单提交', () => {
  test('新加入的材料须已启用，原有的停用材料可以留着；发布前要去掉', () => {
    expect(() =>
      normalizeMaterialListEntries(
        [{ materialKindCode: 'OLD', submitter: 'PROJECT_MEMBER', required: true }],
        [],
        kinds,
      ),
    ).toThrow('已停用');
    const kept = normalizeMaterialListEntries(
      [{ materialKindCode: 'OLD', submitter: 'PROJECT_MEMBER', required: true, note: ' 补 ' }],
      [{ materialKindCode: 'OLD', submitter: 'PROJECT_MEMBER', required: true, note: null }],
      kinds,
    );
    expect(kept).toEqual([
      { materialKindCode: 'OLD', submitter: 'PROJECT_MEMBER', required: true, note: '补' },
    ]);
    expect(() => assertPublishable(list(kept, 'EDITING'), kinds)).toThrow('停用的材料');
    expect(() => assertPublishable(list([], 'EDITING'), kinds)).toThrow('还没有条目');
    expect(() =>
      normalizeMaterialListEntries(
        [{ materialKindCode: 'APP', submitter: 'EXPERT', required: true }],
        [],
        kinds,
      ),
    ).toThrow('提交方');
  });

  test('齐缺只算必需而项目还没有的材料；确定不适用的不算，还不能判断的照算', () => {
    const l = list([
      { materialKindCode: 'APP', submitter: 'PROJECT_MEMBER', required: true, note: null },
      { materialKindCode: 'REPORT', submitter: 'BIZ_ADMIN', required: false, note: null },
      { materialKindCode: 'SIGN', submitter: 'BIZ_ADMIN', required: true, note: null },
    ]);
    const names = (have: string[], facts = {}) =>
      missingEntries(l, kinds, new Set(have), facts).map((m) => m.name);
    expect(names([])).toEqual(['申报书', '签字材料']);
    expect(names(['APP'], { confirmBasis: 'SCORE_RESULT' })).toEqual([]);
    expect(names(['APP'], { confirmBasis: 'SIGNED_MATERIAL' })).toEqual(['签字材料']);
  });

  test('按清单提交：清单要已发布；只拦提交方为项目人员的必需材料', () => {
    const entries: MaterialList['entries'] = [
      { materialKindCode: 'APP', submitter: 'PROJECT_MEMBER', required: true, note: null },
      { materialKindCode: 'REPORT', submitter: 'BIZ_ADMIN', required: true, note: null },
    ];
    expect(() => assertSubmittedByList(list(entries, 'EDITING'), kinds, new Set(), {})).toThrow(
      '还没有发布',
    );
    expect(() => assertSubmittedByList(list(entries), kinds, new Set(), {})).toThrow(
      '还缺 1 项必需的材料：「申报书」',
    );
    expect(() => assertSubmittedByList(list(entries), kinds, new Set(['APP']), {})).not.toThrow();
  });

  test('发布清单的执行人员是业务管理员，按清单提交的是项目人员', () => {
    expect(normalizeMaterialRole(null, 'EXPERT')).toBeNull();
    expect(normalizeMaterialRole('PUBLISH_LIST', 'BIZ_ADMIN')).toBe('PUBLISH_LIST');
    expect(() => normalizeMaterialRole('PUBLISH_LIST', 'PROJECT_MEMBER')).toThrow('业务管理员');
    expect(() => normalizeMaterialRole('SUBMIT_BY_LIST', 'BIZ_ADMIN')).toThrow('项目人员');
    expect(() => normalizeMaterialRole('X', 'BIZ_ADMIN')).toThrow('取值不正确');
  });
});
