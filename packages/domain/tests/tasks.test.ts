import { describe, expect, test } from 'bun:test';
import {
  assertDiscardable,
  normalizeTaskEdit,
  planAddedTask,
  planTaskTree,
  sortTaskTree,
  type MaterialKind,
  type MaterialSet,
  type MetaTaskTemplate,
  type Task,
  type TaskCatalog,
  type TaskTemplate,
} from '../src/index.ts';

function tpl(code: string, over: Partial<TaskTemplate> = {}): TaskTemplate {
  return {
    code,
    name: code,
    taskKind: 'GENERAL',
    parentCode: 'RD_MANAGEMENT',
    sortOrder: 1,
    isRequired: false,
    predecessorCodes: [],
    checkKind: null,
    confirmOptions: [],
    exitCodes: [],
    defaultReviewModelId: null,
    defaultRubricId: null,
    defaultMaterialSetCode: null,
    allowLateJoin: false,
    usesCommonFlow: false,
    presetMetaTasks: [],
    isActive: true,
    createdAt: '',
    updatedAt: '',
    ...over,
  };
}

function meta(code: string, over: Partial<MetaTaskTemplate> = {}): MetaTaskTemplate {
  return {
    code,
    name: code,
    actor: 'BIZ_ADMIN',
    provides: [],
    cites: [],
    condition: null,
    completionMode: 'CONFIRMED',
    notifyRoles: [],
    notifyAt: null,
    note: null,
    sortOrder: 1,
    isActive: true,
    createdAt: '',
    updatedAt: '',
    ...over,
  };
}

const kinds: MaterialKind[] = [
  {
    code: 'APPLICATION',
    name: '立项申报书',
    tags: ['立项'],
    defaultSubmitter: 'PROJECT_MEMBER',
    suggestedStages: [],
    suggestedTaskKinds: [],
    condition: null,
    note: null,
    sortOrder: 1,
    isActive: true,
    createdAt: '',
    updatedAt: '',
  },
];
const sets: MaterialSet[] = [
  {
    code: 'INITIATION_SET',
    name: '立项材料集',
    description: null,
    entries: [{ materialKindCode: 'APPLICATION', required: true, note: null }],
    sortOrder: 1,
    isActive: true,
    createdAt: '',
    updatedAt: '',
  },
];

const catalog: TaskCatalog = {
  templates: [
    tpl('RD_MANAGEMENT', { taskKind: 'MANAGEMENT', parentCode: null, isRequired: true }),
    tpl('INITIATION', {
      taskKind: 'STAGE',
      isRequired: true,
      exitCodes: ['INIT_CONFIRM'],
    }),
    tpl('INIT_PREP', {
      parentCode: 'INITIATION',
      presetMetaTasks: [
        { metaTaskCode: 'INIT_NOTICE', phase: null, sortOrder: 1 },
        { metaTaskCode: 'OLD_STEP', phase: null, sortOrder: 2 },
      ],
      defaultMaterialSetCode: 'INITIATION_SET',
    }),
    tpl('INIT_REVIEW', {
      taskKind: 'REVIEW',
      parentCode: 'INITIATION',
      sortOrder: 4,
      predecessorCodes: ['INIT_PREP'],
      usesCommonFlow: true,
      defaultReviewModelId: 'model-1',
      allowLateJoin: true,
    }),
    tpl('INIT_CONFIRM', {
      taskKind: 'CONFIRM',
      parentCode: 'INITIATION',
      sortOrder: 5,
      confirmOptions: ['已立项', '未立项'],
      predecessorCodes: ['INIT_REVIEW'],
    }),
    tpl('RETIRED', { parentCode: 'INITIATION', isActive: false }),
    tpl('UNDER_RETIRED', { parentCode: 'RETIRED' }),
  ],
  flows: [
    {
      taskKind: 'REVIEW',
      presetMetaTasks: [
        { metaTaskCode: 'SELECT_EXPERTS', phase: 'PREPARE', sortOrder: 1 },
        { metaTaskCode: 'EXPERT_SCORING', phase: 'EXECUTE', sortOrder: 1 },
      ],
      updatedAt: '',
    },
  ],
  metaTemplates: [
    meta('INIT_NOTICE'),
    meta('OLD_STEP', { isActive: false }),
    meta('SELECT_EXPERTS'),
    meta('EXPERT_SCORING', { actor: 'EXPERT', completionMode: 'SYSTEM' }),
  ],
  materialSets: sets,
  materialKinds: kinds,
};

let seq = 0;
const newId = () => `id-${++seq}`;

function tree(): Task[] {
  const plan = planTaskTree(catalog, 'ps1', newId);
  return plan.tasks.map((t) => ({ ...t, startedAt: null, createdAt: '', updatedAt: '' }));
}
const byCode = (tasks: Task[], code: string) => tasks.find((t) => t.templateCode === code)!;

describe('创建项目集时复制任务树', () => {
  test('启用的模板各复制一个任务，停用模板与它的下级不复制', () => {
    const plan = planTaskTree(catalog, 'ps1', newId);
    expect(plan.tasks.map((t) => t.templateCode)).toEqual([
      'RD_MANAGEMENT',
      'INITIATION',
      'INIT_PREP',
      'INIT_REVIEW',
      'INIT_CONFIRM',
    ]);
    const tasks = plan.tasks;
    const id = (code: string) => tasks.find((t) => t.templateCode === code)!.id;
    expect(tasks.find((t) => t.templateCode === 'INITIATION')!.parentId).toBe(id('RD_MANAGEMENT'));
    expect(tasks.find((t) => t.templateCode === 'INITIATION')!.exitTaskIds).toEqual([
      id('INIT_CONFIRM'),
    ]);
    expect(tasks.find((t) => t.templateCode === 'INIT_CONFIRM')!.predecessorIds).toEqual([
      id('INIT_REVIEW'),
    ]);
    expect(tasks.find((t) => t.templateCode === 'INIT_REVIEW')).toMatchObject({
      reviewModelId: 'model-1',
      allowLateJoin: true,
      isRequired: false,
    });
    expect(tasks.find((t) => t.templateCode === 'INIT_CONFIRM')!.confirmOptions).toEqual([
      '已立项',
      '未立项',
    ]);
  });

  test('元任务复制启用的预设，沿用通用流程的取通用流程；材料清单按默认材料集复制', () => {
    const plan = planTaskTree(catalog, 'ps1', newId);
    const prep = plan.tasks.find((t) => t.templateCode === 'INIT_PREP')!;
    const review = plan.tasks.find((t) => t.templateCode === 'INIT_REVIEW')!;
    expect(plan.metaTasks.filter((m) => m.taskId === prep.id).map((m) => m.templateCode)).toEqual([
      'INIT_NOTICE',
    ]);
    expect(
      plan.metaTasks.filter((m) => m.taskId === review.id).map((m) => [m.templateCode, m.phase]),
    ).toEqual([
      ['SELECT_EXPERTS', 'PREPARE'],
      ['EXPERT_SCORING', 'EXECUTE'],
    ]);
    expect(plan.materialLists).toEqual([
      {
        id: expect.any(String),
        taskId: prep.id,
        sourceSetCode: 'INITIATION_SET',
        status: 'EDITING',
        entries: [
          {
            materialKindCode: 'APPLICATION',
            submitter: 'PROJECT_MEMBER',
            required: true,
            note: null,
          },
        ],
      },
    ]);
  });
});

describe('增加任务', () => {
  test('默认放在模板上级复制出的任务之下，前置任务换成本项目集里同模板的任务', () => {
    const tasks = tree();
    const plan = planAddedTask(
      catalog,
      tasks,
      { projectSetId: 'ps1', templateCode: 'INIT_REVIEW', name: '立项评审（第二批）' },
      newId,
    );
    expect(plan.tasks[0]).toMatchObject({
      parentId: byCode(tasks, 'INITIATION').id,
      name: '立项评审（第二批）',
      predecessorIds: [byCode(tasks, 'INIT_PREP').id],
    });
    expect(plan.metaTasks).toHaveLength(2);
  });

  test('停用的模板、研发管理与环节不能增加；评审要放在环节之下', () => {
    const tasks = tree();
    expect(() =>
      planAddedTask(catalog, tasks, { projectSetId: 'ps1', templateCode: 'RETIRED' }, newId),
    ).toThrow('已停用');
    expect(() =>
      planAddedTask(catalog, tasks, { projectSetId: 'ps1', templateCode: 'INITIATION' }, newId),
    ).toThrow('不能再增加');
    expect(() =>
      planAddedTask(
        catalog,
        tasks,
        {
          projectSetId: 'ps1',
          templateCode: 'INIT_REVIEW',
          parentId: byCode(tasks, 'RD_MANAGEMENT').id,
        },
        newId,
      ),
    ).toThrow('环节之下');
    expect(() =>
      planAddedTask(
        catalog,
        tasks,
        { projectSetId: 'ps1', templateCode: 'INIT_PREP', parentId: 'elsewhere' },
        newId,
      ),
    ).toThrow('不在本项目集');
  });
});

describe('修改任务', () => {
  test('名称、次序、必要性与前置任务', () => {
    const tasks = tree();
    const confirm = byCode(tasks, 'INIT_CONFIRM');
    expect(
      normalizeTaskEdit(
        confirm,
        { name: ' 立项确认登记 ', sortOrder: 6, isRequired: true, predecessorIds: [] },
        tasks,
      ),
    ).toEqual({ name: '立项确认登记', sortOrder: 6, isRequired: true, predecessorIds: [] });
  });

  test('前置任务不能是上级、环节，不能成环，开始后不能改', () => {
    const tasks = tree();
    const review = byCode(tasks, 'INIT_REVIEW');
    const confirm = byCode(tasks, 'INIT_CONFIRM');
    expect(() =>
      normalizeTaskEdit(review, { predecessorIds: [byCode(tasks, 'INITIATION').id] }, tasks),
    ).toThrow('不能作为前置任务');
    expect(() => normalizeTaskEdit(review, { predecessorIds: [confirm.id] }, tasks)).toThrow(
      '成环',
    );
    expect(() =>
      normalizeTaskEdit(
        { ...review, startedAt: '2026-12-29T00:00:00Z' },
        { predecessorIds: [] },
        tasks,
      ),
    ).toThrow('已经开始');
    expect(() =>
      normalizeTaskEdit(byCode(tasks, 'INIT_PREP'), { reviewModelId: 'm' }, tasks),
    ).toThrow('只有评审任务');
  });
});

describe('废弃任务', () => {
  test('必要的任务要先改为不必要', () => {
    const tasks = tree();
    expect(() => assertDiscardable(byCode(tasks, 'INITIATION'), tasks)).toThrow('请先改为不必要');
  });

  test('别的任务以它为前置任务或结束点时不能废弃', () => {
    const tasks = tree();
    expect(() => assertDiscardable(byCode(tasks, 'INIT_PREP'), tasks)).toThrow('INIT_REVIEW');
    expect(() => assertDiscardable(byCode(tasks, 'INIT_CONFIRM'), tasks)).toThrow('INITIATION');
  });

  test('开始后不能废弃；可以废弃时连同下级一并删除', () => {
    const tasks = tree().map((t) =>
      t.templateCode === 'INIT_CONFIRM' ? { ...t, predecessorIds: [] } : t,
    );
    const review = byCode(tasks, 'INIT_REVIEW');
    const started = tasks.map((t) => (t.id === review.id ? { ...t, startedAt: 'x' } : t));
    expect(() => assertDiscardable({ ...review, startedAt: 'x' }, started)).toThrow('已经开始');
    expect([...assertDiscardable(review, tasks)]).toEqual([review.id]);
  });

  test('排序：先上级后下级，同级按次序', () => {
    const tasks = tree();
    expect(sortTaskTree([...tasks].reverse()).map((t) => t.templateCode)).toEqual([
      'RD_MANAGEMENT',
      'INITIATION',
      'INIT_PREP',
      'INIT_REVIEW',
      'INIT_CONFIRM',
    ]);
  });
});
