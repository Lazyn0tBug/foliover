import { describe, expect, test } from 'bun:test';
import type { TaskTemplate } from '../../api/templates.ts';
import { draftOf, draftToBody, emptyDraft, parentOptions, treeRows } from './task-template-form.ts';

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
    allowLateJoin: false,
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
