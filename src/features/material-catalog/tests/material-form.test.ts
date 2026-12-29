import { describe, expect, test } from 'bun:test';
import {
  emptyKindDraft,
  entriesText,
  kindBody,
  kindUsage,
  moveItem,
  setBody,
  setUsage,
  splitWords,
  suggestionText,
  toggle,
} from '../material-form.ts';

const set = {
  code: 'DESIGN_REVIEW_SET',
  name: '系统设计评审材料集',
  description: null,
  entries: [
    { materialKindCode: 'SYSTEM_DESIGN', required: true, note: null },
    { materialKindCode: 'SIGNED_SHEET', required: false, note: null },
  ],
  sortOrder: 1,
  isActive: true,
  createdAt: '',
  updatedAt: '',
};

describe('材料名录与材料集的表单', () => {
  test('标签以顿号、逗号或换行分开；多选框保持次序', () => {
    expect(splitWords('系统设计、交付, 验收\n')).toEqual(['系统设计', '交付', '验收']);
    expect(toggle(['A'], 'B', true)).toEqual(['A', 'B']);
    expect(toggle(['A', 'B'], 'A', false)).toEqual(['B']);
    expect(moveItem(['a', 'b'], 0, 1)).toEqual(['b', 'a']);
  });

  test('提交的内容：空适用条件为总是适用，空说明为空', () => {
    const body = kindBody({
      ...emptyKindDraft(3),
      name: ' 安全方案 ',
      tagsText: '安全、 系统设计',
    });
    expect(body).toMatchObject({
      name: '安全方案',
      tags: ['安全', '系统设计'],
      condition: null,
      note: null,
      sortOrder: 3,
    });
    expect(
      setBody({
        code: 'X',
        name: '甲',
        description: ' ',
        entries: [{ materialKindCode: 'A', required: true, note: ' 附件 ' }],
        sortOrder: '2',
        isActive: true,
      }),
    ).toEqual({
      name: '甲',
      description: null,
      entries: [{ materialKindCode: 'A', required: true, note: '附件' }],
      sortOrder: 2,
      isActive: true,
    });
  });

  test('适用建议、材料与用处的说明', () => {
    expect(
      suggestionText({ suggestedStages: ['INITIAL_ACCEPTANCE'], suggestedTaskKinds: ['REVIEW'] }),
    ).toBe('初验；评审');
    expect(suggestionText({ suggestedStages: [], suggestedTaskKinds: [] })).toBe('不限');
    expect(
      entriesText(
        set,
        new Map([
          ['SYSTEM_DESIGN', '系统设计文档'],
          ['SIGNED_SHEET', '签字材料'],
        ]),
      ),
    ).toBe('系统设计文档、签字材料（可选）');
    expect(kindUsage([set]).get('SIGNED_SHEET')).toEqual(['系统设计评审材料集']);
    expect(
      setUsage([
        { name: '系统设计评审', defaultMaterialSetCode: 'DESIGN_REVIEW_SET' },
        { name: '立项', defaultMaterialSetCode: null },
      ]).get('DESIGN_REVIEW_SET'),
    ).toEqual(['系统设计评审']);
  });
});
