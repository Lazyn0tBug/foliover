import { describe, expect, test } from 'bun:test';
import {
  normalizeMetaTaskTemplate,
  normalizePresetMetaTasks,
  normalizeTaskTemplate,
  type MetaTaskTemplate,
  type TaskTemplate,
} from '../src/index.ts';

function meta(code: string, over: Partial<MetaTaskTemplate> = {}): MetaTaskTemplate {
  return {
    code,
    name: code,
    actor: 'BIZ_ADMIN',
    provides: [],
    cites: [],
    completion: null,
    notifies: null,
    sortOrder: 1,
    isActive: true,
    createdAt: '',
    updatedAt: '',
    ...over,
  };
}

const metas = [
  meta('SET_PARTICIPANTS', { sortOrder: 3 }),
  meta('EXPERT_SCORING', { actor: 'EXPERT', sortOrder: 12 }),
  meta('OLD_STEP', { isActive: false, sortOrder: 20 }),
];

describe('元任务模板的校验', () => {
  test('新增：编码转大写，资料去空去重，次序默认排在最后', () => {
    const m = normalizeMetaTaskTemplate(
      {
        code: 'site_visit',
        name: ' 现场查看 ',
        actor: 'BIZ_ADMIN',
        provides: ['现场记录', ' ', '现场记录'],
        completion: '  ',
      },
      metas,
    );
    expect(m).toMatchObject({
      code: 'SITE_VISIT',
      name: '现场查看',
      provides: ['现场记录'],
      cites: [],
      completion: null,
      sortOrder: 21,
      isActive: true,
    });
  });

  test('执行人员只取四种；编码重复或改编码都不行', () => {
    expect(() =>
      normalizeMetaTaskTemplate({ code: 'X_STEP', name: 'x', actor: 'LEADER' }, metas),
    ).toThrow('执行人员');
    expect(() =>
      normalizeMetaTaskTemplate({ code: 'SET_PARTICIPANTS', name: 'x', actor: 'SYSTEM' }, metas),
    ).toThrow('已存在');
    expect(() => normalizeMetaTaskTemplate({ code: 'OTHER' }, metas, metas[0])).toThrow('不能修改');
  });

  test('修改：只覆盖提交了的项', () => {
    const m = normalizeMetaTaskTemplate({ notifies: '专家' }, metas, metas[1]);
    expect(m).toMatchObject({ actor: 'EXPERT', notifies: '专家', sortOrder: 12 });
  });

  test('资料与完成条件有长度限制', () => {
    expect(() =>
      normalizeMetaTaskTemplate(
        {
          code: 'Y_STEP',
          name: 'y',
          actor: 'SYSTEM',
          cites: Array.from({ length: 11 }, (_, i) => `资料${i}`),
        },
        metas,
      ),
    ).toThrow('最多 10 项');
    expect(() =>
      normalizeMetaTaskTemplate(
        { code: 'Y_STEP', name: 'y', actor: 'SYSTEM', completion: '长'.repeat(201) },
        metas,
      ),
    ).toThrow('完成条件');
  });
});

describe('任务模板的预设元任务', () => {
  test('评审与检查每项都要写段，结果按段与次序排好', () => {
    const out = normalizePresetMetaTasks(
      [
        { metaTaskCode: 'expert_scoring', phase: 'EXECUTE', sortOrder: 1 },
        { metaTaskCode: 'SET_PARTICIPANTS', phase: 'PREPARE', sortOrder: 1 },
      ],
      'REVIEW',
      metas,
    );
    expect(out.map((p) => [p.metaTaskCode, p.phase])).toEqual([
      ['SET_PARTICIPANTS', 'PREPARE'],
      ['EXPERT_SCORING', 'EXECUTE'],
    ]);
    expect(() =>
      normalizePresetMetaTasks([{ metaTaskCode: 'SET_PARTICIPANTS' }], 'CHECK', metas),
    ).toThrow('准备、实施或确认');
  });

  test('其他任务不分段；研发管理与环节不带元任务', () => {
    expect(
      normalizePresetMetaTasks(
        [{ metaTaskCode: 'SET_PARTICIPANTS', sortOrder: 2 }],
        'GENERAL',
        metas,
      ),
    ).toEqual([{ metaTaskCode: 'SET_PARTICIPANTS', phase: null, sortOrder: 2 }]);
    expect(() =>
      normalizePresetMetaTasks(
        [{ metaTaskCode: 'SET_PARTICIPANTS', phase: 'PREPARE' }],
        'CONFIRM',
        metas,
      ),
    ).toThrow('只有评审与检查');
    expect(() =>
      normalizePresetMetaTasks([{ metaTaskCode: 'SET_PARTICIPANTS' }], 'STAGE', metas),
    ).toThrow('不直接带元任务');
  });

  test('元任务须存在、不重复；停用的不能新加入，已在列表中的可以留着', () => {
    expect(() => normalizePresetMetaTasks([{ metaTaskCode: 'NOPE' }], 'GENERAL', metas)).toThrow(
      '不存在',
    );
    expect(() =>
      normalizePresetMetaTasks(
        [{ metaTaskCode: 'SET_PARTICIPANTS' }, { metaTaskCode: 'set_participants' }],
        'GENERAL',
        metas,
      ),
    ).toThrow('重复');
    expect(() =>
      normalizePresetMetaTasks([{ metaTaskCode: 'OLD_STEP' }], 'GENERAL', metas),
    ).toThrow('已停用');
    expect(
      normalizePresetMetaTasks([{ metaTaskCode: 'OLD_STEP' }], 'GENERAL', metas, [
        { metaTaskCode: 'OLD_STEP', phase: null, sortOrder: 1 },
      ]),
    ).toHaveLength(1);
  });

  test('任务模板改了种类，原有的预设要按新种类重新校验', () => {
    const review: TaskTemplate = {
      code: 'R1',
      name: 'R1',
      taskKind: 'REVIEW',
      parentCode: 'DAILY',
      sortOrder: 1,
      checkKind: null,
      confirmOptions: [],
      exitCodes: [],
      defaultReviewModelId: null,
      defaultRubricId: null,
      allowLateJoin: false,
      presetMetaTasks: [{ metaTaskCode: 'SET_PARTICIPANTS', phase: 'PREPARE', sortOrder: 1 }],
      isActive: true,
      createdAt: '',
      updatedAt: '',
    };
    const daily = {
      ...review,
      code: 'DAILY',
      taskKind: 'STAGE' as const,
      parentCode: 'ROOT',
      presetMetaTasks: [],
    };
    const root = { ...daily, code: 'ROOT', taskKind: 'MANAGEMENT' as const, parentCode: null };
    const all = [root, daily, review];
    expect(() => normalizeTaskTemplate({ taskKind: 'GENERAL' }, all, review, metas)).toThrow(
      '只有评审与检查',
    );
    const ok = normalizeTaskTemplate(
      {
        taskKind: 'GENERAL',
        presetMetaTasks: [{ metaTaskCode: 'SET_PARTICIPANTS', phase: null, sortOrder: 1 }],
      },
      all,
      review,
      metas,
    );
    expect(ok.presetMetaTasks).toEqual([
      { metaTaskCode: 'SET_PARTICIPANTS', phase: null, sortOrder: 1 },
    ]);
  });
});
