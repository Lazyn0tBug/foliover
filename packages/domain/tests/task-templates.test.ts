import { describe, expect, test } from 'bun:test';
import {
  normalizeTaskTemplate,
  reviewKindsFromTemplates,
  sortTemplateTree,
  stageOfTemplate,
  type TaskTemplate,
} from '../src/index.ts';

function tpl(code: string, over: Partial<TaskTemplate> = {}): TaskTemplate {
  return {
    code,
    name: code,
    taskKind: 'GENERAL',
    parentCode: 'RD_MANAGEMENT',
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
  };
}

/** 研发管理 → 立项、日常管理两个环节，以及环节下的几个任务 */
const tree: TaskTemplate[] = [
  tpl('RD_MANAGEMENT', { taskKind: 'MANAGEMENT', parentCode: null }),
  tpl('INITIATION', { taskKind: 'STAGE', sortOrder: 1, exitCodes: ['INIT_CONFIRM'] }),
  tpl('DAILY', { taskKind: 'STAGE', sortOrder: 2 }),
  tpl('INIT_REVIEW', {
    taskKind: 'REVIEW',
    parentCode: 'INITIATION',
    sortOrder: 4,
    allowLateJoin: true,
  }),
  tpl('INIT_TECH_REVIEW', { taskKind: 'REVIEW', parentCode: 'INITIATION', sortOrder: 2 }),
  tpl('INIT_CONFIRM', {
    taskKind: 'CONFIRM',
    parentCode: 'INITIATION',
    sortOrder: 5,
    confirmOptions: ['已立项', '未立项'],
  }),
  tpl('DESIGN_GROUP', { parentCode: 'DAILY' }),
  tpl('DESIGN_REVIEW', { taskKind: 'REVIEW', parentCode: 'DESIGN_GROUP' }),
  tpl('MONTHLY_CHECK', { taskKind: 'CHECK', checkKind: 'MONTHLY', sortOrder: 6 }),
];
const find = (code: string) => tree.find((t) => t.code === code)!;

describe('任务模板的层次', () => {
  test('按上下级排序：上级在前，同级按次序', () => {
    const codes = sortTemplateTree(tree).map((t) => t.code);
    expect(codes.slice(0, 6)).toEqual([
      'RD_MANAGEMENT',
      'INITIATION',
      'INIT_TECH_REVIEW',
      'INIT_REVIEW',
      'INIT_CONFIRM',
      'DAILY',
    ]);
  });

  test('模板所在的环节取最近的上级环节；月报检查不在环节内', () => {
    const byCode = new Map(tree.map((t) => [t.code, t]));
    expect(stageOfTemplate(byCode, 'DESIGN_REVIEW')).toBe('DAILY');
    expect(stageOfTemplate(byCode, 'INITIATION')).toBe('INITIATION');
    expect(stageOfTemplate(byCode, 'MONTHLY_CHECK')).toBeNull();
  });

  test('评审种类即评审类的任务模板，环节由上级推出', () => {
    const kinds = reviewKindsFromTemplates(tree);
    expect(kinds.map((k) => [k.kindCode, k.stageCode, k.sortOrder])).toEqual([
      ['INIT_TECH_REVIEW', 'INITIATION', 1],
      ['INIT_REVIEW', 'INITIATION', 2],
      ['DESIGN_REVIEW', 'DAILY', 3],
    ]);
    expect(kinds[1]!.allowLateJoin).toBe(true);
  });
});

describe('任务模板的校验', () => {
  test('新增：编码转大写，只保留与种类有关的项', () => {
    const t = normalizeTaskTemplate(
      {
        code: 'tech_plan',
        name: ' 技术方案检查 ',
        taskKind: 'GENERAL',
        parentCode: 'daily',
        allowLateJoin: true,
        confirmOptions: ['x'],
      },
      tree,
    );
    expect(t).toMatchObject({
      code: 'TECH_PLAN',
      name: '技术方案检查',
      parentCode: 'DAILY',
      sortOrder: 1,
      allowLateJoin: false,
      confirmOptions: [],
      isActive: true,
    });
  });

  test('编码重复、格式不对或改编码都不行', () => {
    expect(() =>
      normalizeTaskTemplate(
        { code: 'INIT_REVIEW', name: 'a', taskKind: 'GENERAL', parentCode: 'DAILY' },
        tree,
      ),
    ).toThrow('已存在');
    expect(() =>
      normalizeTaskTemplate(
        { code: 'x', name: 'a', taskKind: 'GENERAL', parentCode: 'DAILY' },
        tree,
      ),
    ).toThrow('大写字母');
    expect(() => normalizeTaskTemplate({ code: 'OTHER' }, tree, find('INIT_REVIEW'))).toThrow(
      '不能修改',
    );
  });

  test('研发管理与环节不能新增、改种类、改上级或停用', () => {
    expect(() =>
      normalizeTaskTemplate(
        { code: 'NEW_STAGE', name: 'a', taskKind: 'STAGE', parentCode: 'RD_MANAGEMENT' },
        tree,
      ),
    ).toThrow('不能新增');
    expect(() => normalizeTaskTemplate({ parentCode: 'DAILY' }, tree, find('INITIATION'))).toThrow(
      '固定',
    );
    expect(() => normalizeTaskTemplate({ isActive: false }, tree, find('DAILY'))).toThrow(
      '不能停用',
    );
    // 名称与结束点可以改
    expect(
      normalizeTaskTemplate({ name: '立项管理', exitCodes: [] }, tree, find('INITIATION')).name,
    ).toBe('立项管理');
  });

  test('评审、确认与初验测试必须在环节之下；月报检查可在研发管理之下', () => {
    expect(() =>
      normalizeTaskTemplate(
        { code: 'R2', name: 'a', taskKind: 'REVIEW', parentCode: 'RD_MANAGEMENT' },
        tree,
      ),
    ).toThrow('环节之下');
    expect(() =>
      normalizeTaskTemplate(
        {
          code: 'T2',
          name: 'a',
          taskKind: 'CHECK',
          checkKind: 'ACCEPTANCE_TEST',
          parentCode: 'RD_MANAGEMENT',
        },
        tree,
      ),
    ).toThrow('环节之下');
    expect(
      normalizeTaskTemplate(
        {
          code: 'M2',
          name: 'a',
          taskKind: 'CHECK',
          checkKind: 'MONTHLY',
          parentCode: 'RD_MANAGEMENT',
        },
        tree,
      ).checkKind,
    ).toBe('MONTHLY');
    // 评审可以放在环节下的分组里
    expect(
      normalizeTaskTemplate(
        { code: 'R3', name: 'a', taskKind: 'REVIEW', parentCode: 'DESIGN_GROUP' },
        tree,
      ).parentCode,
    ).toBe('DESIGN_GROUP');
  });

  test('检查要选检查种类，确认要有登记项', () => {
    expect(() =>
      normalizeTaskTemplate(
        { code: 'C1', name: 'a', taskKind: 'CHECK', parentCode: 'DAILY' },
        tree,
      ),
    ).toThrow('检查种类');
    expect(() =>
      normalizeTaskTemplate(
        { code: 'C2', name: 'a', taskKind: 'CONFIRM', parentCode: 'DAILY' },
        tree,
      ),
    ).toThrow('登记项');
  });

  test('上级必须存在且不成环', () => {
    expect(() =>
      normalizeTaskTemplate(
        { code: 'X1', name: 'a', taskKind: 'GENERAL', parentCode: 'NOPE' },
        tree,
      ),
    ).toThrow('不存在');
    expect(() =>
      normalizeTaskTemplate({ parentCode: 'DESIGN_REVIEW' }, tree, find('DESIGN_GROUP')),
    ).toThrow('成环');
  });

  test('结束点只能是本环节下启用的任务；结束点不能直接停用或移走', () => {
    expect(() =>
      normalizeTaskTemplate({ exitCodes: ['DESIGN_REVIEW'] }, tree, find('DAILY')),
    ).toThrow('结束点');
    expect(
      normalizeTaskTemplate({ exitCodes: ['design_group'] }, tree, find('DAILY')).exitCodes,
    ).toEqual(['DESIGN_GROUP']);
    expect(() => normalizeTaskTemplate({ isActive: false }, tree, find('INIT_CONFIRM'))).toThrow(
      '先从结束点中去掉',
    );
    expect(() =>
      normalizeTaskTemplate({ parentCode: 'DAILY' }, tree, find('INIT_CONFIRM')),
    ).toThrow('先从结束点中去掉');
  });

  test('次序须为 1~999 的整数', () => {
    expect(() => normalizeTaskTemplate({ sortOrder: 0 }, tree, find('INIT_REVIEW'))).toThrow(
      '次序',
    );
    expect(() => normalizeTaskTemplate({ sortOrder: 1.5 }, tree, find('INIT_REVIEW'))).toThrow(
      '次序',
    );
  });
});

describe('任务模板的必要性与前置任务', () => {
  const input = (over: Record<string, unknown>) => ({
    code: 'NEW_TASK',
    name: '新任务',
    taskKind: 'GENERAL',
    parentCode: 'INITIATION',
    ...over,
  });

  test('一般任务默认不必要，可以改为必要；必要的环节也可以改为不必要', () => {
    expect(normalizeTaskTemplate(input({}), tree).isRequired).toBe(false);
    expect(normalizeTaskTemplate(input({ isRequired: true }), tree).isRequired).toBe(true);
    expect(
      normalizeTaskTemplate({ isRequired: false }, tree, {
        ...find('INITIATION'),
        isRequired: true,
      }).isRequired,
    ).toBe(false);
  });

  test('前置任务是别的启用的模板，不是研发管理、环节，也不是上级或下级', () => {
    expect(
      normalizeTaskTemplate(input({ predecessorCodes: ['init_tech_review'] }), tree)
        .predecessorCodes,
    ).toEqual(['INIT_TECH_REVIEW']);
    expect(() => normalizeTaskTemplate(input({ predecessorCodes: ['NOPE'] }), tree)).toThrow(
      '不存在',
    );
    expect(() => normalizeTaskTemplate(input({ predecessorCodes: ['DAILY'] }), tree)).toThrow(
      '不能作为前置任务',
    );
    expect(() =>
      normalizeTaskTemplate({ predecessorCodes: ['INIT_REVIEW'] }, tree, find('INITIATION')),
    ).toThrow('没有前置任务');
    // 下级不能作为前置任务
    expect(() =>
      normalizeTaskTemplate({ predecessorCodes: ['DESIGN_REVIEW'] }, tree, find('DESIGN_GROUP')),
    ).toThrow('上级或下级');
    const withInactive = tree.map((t) =>
      t.code === 'INIT_TECH_REVIEW' ? { ...t, isActive: false } : t,
    );
    expect(() =>
      normalizeTaskTemplate(input({ predecessorCodes: ['INIT_TECH_REVIEW'] }), withInactive),
    ).toThrow('已停用');
  });

  test('前置关系不能成环', () => {
    const chained = tree.map((t) =>
      t.code === 'INIT_REVIEW' ? { ...t, predecessorCodes: ['INIT_TECH_REVIEW'] } : t,
    );
    expect(() =>
      normalizeTaskTemplate(
        { predecessorCodes: ['INIT_REVIEW'] },
        chained,
        find('INIT_TECH_REVIEW'),
      ),
    ).toThrow('成环');
  });
});
