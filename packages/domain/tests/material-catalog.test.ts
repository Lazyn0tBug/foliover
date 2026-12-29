import { describe, expect, test } from 'bun:test';
import {
  materialKindSuggestedFor,
  normalizeMaterialKind,
  normalizeMaterialSet,
  normalizeTaskTemplate,
  type MaterialKind,
  type MaterialSet,
  type TaskTemplate,
} from '../src/index.ts';

function kind(code: string, over: Partial<MaterialKind> = {}): MaterialKind {
  return {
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
  };
}

describe('材料名录', () => {
  test('编码规整为大写；标签去空去重；适用建议按固定次序；默认项目人员提交', () => {
    const all = [kind('SYSTEM_DESIGN', { name: '系统设计文档', sortOrder: 3 })];
    expect(
      normalizeMaterialKind(
        {
          code: 'requirements',
          name: ' 需求规格说明书 ',
          tags: ['系统设计', ' 系统设计 ', ''],
          suggestedStages: ['DELIVERY', 'DAILY'],
          suggestedTaskKinds: ['REVIEW'],
        },
        all,
      ),
    ).toEqual({
      code: 'REQUIREMENTS',
      name: '需求规格说明书',
      tags: ['系统设计'],
      defaultSubmitter: 'PROJECT_MEMBER',
      suggestedStages: ['DAILY', 'DELIVERY'],
      suggestedTaskKinds: ['REVIEW'],
      condition: null,
      note: null,
      sortOrder: 4,
      isActive: true,
    });
  });

  test('编码与名称不重复，编码建立后不改，取值须为已有的', () => {
    const current = kind('SYSTEM_DESIGN', { name: '系统设计文档' });
    expect(() => normalizeMaterialKind({ code: 'SYSTEM_DESIGN', name: '甲' }, [current])).toThrow(
      '已存在',
    );
    expect(() => normalizeMaterialKind({ code: 'X1', name: '系统设计文档' }, [current])).toThrow(
      '已有',
    );
    expect(() => normalizeMaterialKind({ code: 'OTHER' }, [current], current)).toThrow('不能修改');
    expect(() =>
      normalizeMaterialKind({ code: 'X2', name: '乙', suggestedTaskKinds: ['STAGE'] }, [current]),
    ).toThrow('适用任务种类');
    expect(() =>
      normalizeMaterialKind({ code: 'X3', name: '丙', condition: 'SOMETIMES' }, [current]),
    ).toThrow('适用条件');
  });

  test('适用建议只是提示：没有建议即不限', () => {
    const sheet = kind('SIGNED_SHEET', { suggestedTaskKinds: ['REVIEW'] });
    expect(materialKindSuggestedFor(sheet, { stage: 'INITIATION', taskKind: 'REVIEW' })).toBe(true);
    expect(materialKindSuggestedFor(sheet, { stage: 'INITIATION', taskKind: 'CONFIRM' })).toBe(
      false,
    );
    expect(materialKindSuggestedFor(kind('ANY'), { stage: null, taskKind: 'CHECK' })).toBe(true);
  });
});

describe('材料集', () => {
  const kinds = [kind('SYSTEM_DESIGN'), kind('OLD', { isActive: false })];
  const existing: MaterialSet = {
    code: 'DESIGN_SET',
    name: '系统设计评审材料集',
    description: null,
    entries: [{ materialKindCode: 'OLD', required: true, note: null }],
    sortOrder: 1,
    isActive: true,
    createdAt: '',
    updatedAt: '',
  };

  test('条目指向名录里的材料，必需默认是；同一种材料可以出现多次', () => {
    const set = normalizeMaterialSet(
      {
        code: 'sec_set',
        name: '安全评审材料集',
        entries: [
          { materialKindCode: 'system_design', note: '安全部分' },
          { materialKindCode: 'SYSTEM_DESIGN', required: false },
        ],
      },
      [existing],
      kinds,
    );
    expect(set.code).toBe('SEC_SET');
    expect(set.entries).toEqual([
      { materialKindCode: 'SYSTEM_DESIGN', required: true, note: '安全部分' },
      { materialKindCode: 'SYSTEM_DESIGN', required: false, note: null },
    ]);
    expect(set.sortOrder).toBe(2);
  });

  test('名录里没有的不能加入；停用的不能新加，原来就在集里的可以保留', () => {
    expect(() =>
      normalizeMaterialSet(
        { code: 'A1', name: '甲', entries: [{ materialKindCode: 'NONE' }] },
        [],
        kinds,
      ),
    ).toThrow('名录里没有');
    expect(() =>
      normalizeMaterialSet(
        { code: 'A2', name: '乙', entries: [{ materialKindCode: 'OLD' }] },
        [],
        kinds,
      ),
    ).toThrow('已停用');
    const kept = normalizeMaterialSet({ name: '系统设计评审材料集' }, [existing], kinds, existing);
    expect(kept.entries.map((e) => e.materialKindCode)).toEqual(['OLD']);
  });
});

describe('任务模板的默认材料集', () => {
  const base = (code: string, over: Partial<TaskTemplate> = {}): TaskTemplate => ({
    code,
    name: code,
    taskKind: 'GENERAL',
    parentCode: 'DAILY',
    sortOrder: 1,
    checkKind: null,
    confirmOptions: [],
    exitCodes: [],
    defaultReviewModelId: null,
    defaultRubricId: null,
    defaultMaterialSetCode: null,
    isRequired: false,
    predecessorCodes: [],
    allowLateJoin: false,
    usesCommonFlow: false,
    presetMetaTasks: [],
    isActive: true,
    createdAt: '',
    updatedAt: '',
    ...over,
  });
  const tree = [
    base('RD_MANAGEMENT', { taskKind: 'MANAGEMENT', parentCode: null }),
    base('DAILY', { taskKind: 'STAGE', parentCode: 'RD_MANAGEMENT' }),
  ];

  test('编码规整为大写；研发管理与环节没有材料集', () => {
    const t = normalizeTaskTemplate(
      {
        code: 'X_TASK',
        name: '甲',
        taskKind: 'GENERAL',
        parentCode: 'DAILY',
        defaultMaterialSetCode: 'design_set',
      },
      tree,
      undefined,
      [],
    );
    expect(t.defaultMaterialSetCode).toBe('DESIGN_SET');
    const stage = normalizeTaskTemplate(
      { defaultMaterialSetCode: 'DESIGN_SET' },
      tree,
      tree[1],
      [],
    );
    expect(stage.defaultMaterialSetCode).toBeNull();
  });
});
