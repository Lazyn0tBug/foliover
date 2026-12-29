import { describe, expect, test } from 'bun:test';
import type { TaskTemplate } from '../../../api/templates.ts';
import {
  addPreset,
  draftOf,
  draftToBody,
  emptyDraft,
  parentOptions,
  presetRows,
  treeRows,
} from '../task-template-form.ts';

function tpl(
  code: string,
  parentCode: string | null,
  sortOrder = 1,
  extra: Partial<TaskTemplate> = {},
): TaskTemplate {
  return {
    code,
    name: code,
    taskKind: parentCode ? 'GENERAL' : 'MANAGEMENT',
    parentCode,
    sortOrder,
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
    ...extra,
  };
}

const templates = [
  tpl('B', 'ROOT', 2),
  tpl('A1', 'A', 1),
  tpl('A', 'ROOT', 1, { taskKind: 'STAGE' }),
  tpl('ROOT', null),
];

describe('任务模板表单', () => {
  test('按上下级排成缩进行，上级在前、同级按次序', () => {
    expect(treeRows(templates).map((r) => `${r.depth}:${r.template.code}`)).toEqual([
      '0:ROOT',
      '1:A',
      '2:A1',
      '1:B',
    ]);
  });

  test('上级选项排除自己与自己的下级', () => {
    expect(parentOptions(templates, 'A').map((t) => t.code)).toEqual(['ROOT', 'B']);
    expect(parentOptions(templates, null)).toHaveLength(4);
  });

  test('只提交与种类有关的项', () => {
    const d = {
      ...emptyDraft('A'),
      name: ' 立项确认 ',
      taskKind: 'CONFIRM' as const,
      confirmOptionsText: '已立项\n\n 未立项 ',
      defaultReviewModelId: 'x',
      allowLateJoin: true,
    };
    const body = draftToBody(d);
    expect(body.name).toBe('立项确认');
    expect(body.confirmOptions).toEqual(['已立项', '未立项']);
    expect(body.defaultReviewModelId).toBeNull();
    expect(body.allowLateJoin).toBe(false);
    expect(body.checkKind).toBeNull();
  });

  test('评审的默认模型与允许后加入原样往返', () => {
    const t = tpl('R', 'A', 3, {
      taskKind: 'REVIEW',
      defaultReviewModelId: 'm1',
      allowLateJoin: true,
    });
    const body = draftToBody(draftOf(t));
    expect(body).toMatchObject({ defaultReviewModelId: 'm1', allowLateJoin: true, sortOrder: 3 });
  });
});

describe('任务模板表单·预设元任务', () => {
  test('加入的元任务排在所在段的最后；不分段时排在整个列表最后', () => {
    const presets = [
      { metaTaskCode: 'A', phase: 'PREPARE' as const, sortOrder: '2' },
      { metaTaskCode: 'B', phase: 'EXECUTE' as const, sortOrder: '5' },
    ];
    expect(addPreset(presets, 'C', 'PREPARE', true).at(-1)).toEqual({
      metaTaskCode: 'C',
      phase: 'PREPARE',
      sortOrder: '3',
    });
    expect(addPreset(presets, 'C', 'PREPARE', false).at(-1)?.sortOrder).toBe('6');
    expect(addPreset(presets, 'A', 'PREPARE', true)).toHaveLength(2);
  });

  test('不分段的任务提交时段为空；环节不带元任务', () => {
    const d = {
      ...emptyDraft('A'),
      name: '立项准备',
      presetMetaTasks: [{ metaTaskCode: 'INIT_NOTICE', phase: 'PREPARE' as const, sortOrder: '1' }],
    };
    expect(draftToBody(d).presetMetaTasks).toEqual([
      { metaTaskCode: 'INIT_NOTICE', phase: null, sortOrder: 1 },
    ]);
    expect(draftToBody({ ...d, taskKind: 'STAGE' }).presetMetaTasks).toEqual([]);
    expect(
      draftToBody({ ...d, taskKind: 'REVIEW', usesCommonFlow: false }).presetMetaTasks?.[0]?.phase,
    ).toBe('PREPARE');
    // 沿用评审通用流程时不提交自己的预设；不是评审的不沿用
    expect(draftToBody({ ...d, taskKind: 'REVIEW' })).toMatchObject({
      usesCommonFlow: true,
      presetMetaTasks: [],
    });
    expect(draftToBody(d).usesCommonFlow).toBe(false);
  });

  test('预设按段与次序排好，带上元任务', () => {
    const rows = presetRows(
      [
        { metaTaskCode: 'B', phase: 'CONFIRM', sortOrder: '1' },
        { metaTaskCode: 'A', phase: 'PREPARE', sortOrder: '2' },
      ],
      true,
      [{ code: 'A', name: '甲' } as never],
    );
    expect(rows.map((r) => [r.metaTaskCode, r.meta?.name])).toEqual([
      ['A', '甲'],
      ['B', undefined],
    ]);
  });
});
