import { describe, expect, test } from 'bun:test';
import type { ProjectSetTask } from '../../../api/project-tasks.ts';
import {
  addableTemplates,
  defaultParentId,
  predecessorChoices,
  taskRows,
  taskSummary,
} from '../task-tree-form.ts';

function task(id: string, over: Partial<ProjectSetTask> = {}): ProjectSetTask {
  return {
    id,
    projectSetId: 'ps',
    templateCode: id.toUpperCase(),
    parentId: null,
    name: id,
    taskKind: 'GENERAL',
    checkKind: null,
    sortOrder: 1,
    isRequired: false,
    confirmOptions: [],
    exitTaskIds: [],
    predecessorIds: [],
    reviewModelId: null,
    rubricId: null,
    startedAt: null,
    createdAt: '',
    updatedAt: '',
    ...over,
  };
}

const tasks = [
  task('rd', { taskKind: 'MANAGEMENT', templateCode: 'RD_MANAGEMENT' }),
  task('init', { taskKind: 'STAGE', parentId: 'rd', templateCode: 'INITIATION', isRequired: true }),
  task('prep', { parentId: 'init', name: '立项准备' }),
  task('review', {
    taskKind: 'REVIEW',
    parentId: 'init',
    predecessorIds: ['prep'],
    name: '立项评审',
  }),
];

describe('任务树页面的整理', () => {
  test('层级按上级链计算', () => {
    expect(taskRows(tasks).map((r) => r.depth)).toEqual([0, 1, 2, 2]);
  });

  test('前置任务的候选不含研发管理、环节、自己与上下级', () => {
    expect(predecessorChoices(tasks, tasks[3]!).map((t) => t.id)).toEqual(['prep']);
    expect(predecessorChoices(tasks, tasks[2]!).map((t) => t.id)).toEqual(['review']);
  });

  test('说明列出必要、前置任务与材料', () => {
    expect(
      taskSummary(
        tasks[3]!,
        tasks,
        {
          id: 'l',
          taskId: 'review',
          sourceSetCode: 'S',
          status: 'EDITING',
          publishedAt: null,
          entries: [
            {
              materialKindCode: 'APPLICATION',
              submitter: 'PROJECT_MEMBER',
              required: true,
              note: null,
            },
          ],
        },
        new Map([['APPLICATION', '立项申报书']]),
      ),
    ).toBe('前置：立项准备；材料：立项申报书');
    expect(taskSummary(tasks[1]!, tasks, undefined, new Map())).toBe('必要');
  });

  test('增加任务：可选启用的非固定模板，默认上级是模板上级复制出的任务', () => {
    const templates = [
      { code: 'INITIATION', taskKind: 'STAGE', isActive: true, parentCode: 'RD_MANAGEMENT' },
      { code: 'INIT_REVIEW', taskKind: 'REVIEW', isActive: true, parentCode: 'INITIATION' },
      { code: 'OLD', taskKind: 'GENERAL', isActive: false, parentCode: 'INITIATION' },
    ] as any[];
    expect(addableTemplates(templates).map((t) => t.code)).toEqual(['INIT_REVIEW']);
    expect(defaultParentId(tasks, templates[1])).toBe('init');
    expect(defaultParentId(tasks, undefined)).toBe('');
  });
});
