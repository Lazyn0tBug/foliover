import { describe, expect, test } from 'bun:test';
import {
  effectivePresetMetaTasks,
  metaTaskApplies,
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
        note: '  ',
      },
      metas,
    );
    expect(m).toMatchObject({
      code: 'SITE_VISIT',
      name: '现场查看',
      provides: ['现场记录'],
      cites: [],
      note: null,
      completionMode: 'PROVIDED',
      notifyRoles: [],
      notifyAt: null,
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
    const m = normalizeMetaTaskTemplate({ note: '线下打分时上传' }, metas, metas[1]);
    expect(m).toMatchObject({ actor: 'EXPERT', note: '线下打分时上传', sortOrder: 12 });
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
        { code: 'Y_STEP', name: 'y', actor: 'SYSTEM', note: '长'.repeat(201) },
        metas,
      ),
    ).toThrow('说明');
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
      defaultMaterialSetCode: null,
      isRequired: false,
      predecessorCodes: [],
      allowLateJoin: false,
      usesCommonFlow: false,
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

describe('元任务的完成方式、通知与适用条件', () => {
  test('完成方式默认按执行人员与资料取；系统执行的只能由系统完成', () => {
    const base = { name: 'x' };
    expect(
      normalizeMetaTaskTemplate({ ...base, code: 'A_STEP', actor: 'SYSTEM' }, metas).completionMode,
    ).toBe('SYSTEM');
    expect(
      normalizeMetaTaskTemplate({ ...base, code: 'B_STEP', actor: 'BIZ_ADMIN' }, metas)
        .completionMode,
    ).toBe('CONFIRMED');
    expect(() =>
      normalizeMetaTaskTemplate(
        { ...base, code: 'C_STEP', actor: 'SYSTEM', completionMode: 'CONFIRMED' },
        metas,
      ),
    ).toThrow('只能由系统完成');
    expect(() =>
      normalizeMetaTaskTemplate(
        { ...base, code: 'D_STEP', actor: 'BIZ_ADMIN', completionMode: 'PROVIDED' },
        metas,
      ),
    ).toThrow('须列出提供的资料');
  });

  test('有通知对象才有通知时机，默认完成时；对象不含系统', () => {
    const m = normalizeMetaTaskTemplate(
      {
        code: 'E_STEP',
        name: 'e',
        actor: 'BIZ_ADMIN',
        notifyRoles: ['EXPERT', 'PROJECT_MEMBER', 'EXPERT'],
      },
      metas,
    );
    expect(m).toMatchObject({ notifyRoles: ['PROJECT_MEMBER', 'EXPERT'], notifyAt: 'DONE' });
    expect(
      normalizeMetaTaskTemplate(
        { code: 'F_STEP', name: 'f', actor: 'BIZ_ADMIN', notifyAt: 'START' },
        metas,
      ).notifyAt,
    ).toBeNull();
    expect(() =>
      normalizeMetaTaskTemplate(
        { code: 'G_STEP', name: 'g', actor: 'BIZ_ADMIN', notifyRoles: ['SYSTEM'] },
        metas,
      ),
    ).toThrow('通知对象');
  });

  test('适用条件按评审所选的模型判断，没选定时待定', () => {
    expect(metaTaskApplies(null, {})).toBe(true);
    expect(metaTaskApplies('FORMAL_MEETING', {})).toBeNull();
    expect(metaTaskApplies('FORMAL_MEETING', { reviewMode: 'EXPERT_GROUP' })).toBe(false);
    expect(metaTaskApplies('SIGNED_MATERIAL', { confirmBasis: 'SIGNED_MATERIAL' })).toBe(true);
    expect(metaTaskApplies('RUBRIC_HAS_OBJECTIVE', { rubricHasObjective: false })).toBe(false);
    expect(() =>
      normalizeMetaTaskTemplate(
        { code: 'H_STEP', name: 'h', actor: 'BIZ_ADMIN', condition: 'ALWAYS' },
        metas,
      ),
    ).toThrow('适用条件');
  });

  test('评审默认沿用通用流程；沿用时不另设，改为自订后用自己的一套', () => {
    const root = {
      code: 'ROOT',
      name: 'root',
      taskKind: 'MANAGEMENT' as const,
      parentCode: null,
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
    };
    const stage = { ...root, code: 'DAILY', taskKind: 'STAGE' as const, parentCode: 'ROOT' };
    const all = [root, stage];
    const created = normalizeTaskTemplate(
      { code: 'R2', name: 'r', taskKind: 'REVIEW', parentCode: 'DAILY' },
      all,
      undefined,
      metas,
    );
    expect(created.usesCommonFlow).toBe(true);
    expect(() =>
      normalizeTaskTemplate(
        {
          code: 'R3',
          name: 'r',
          taskKind: 'REVIEW',
          parentCode: 'DAILY',
          presetMetaTasks: [{ metaTaskCode: 'SET_PARTICIPANTS', phase: 'PREPARE' }],
        },
        all,
        undefined,
        metas,
      ),
    ).toThrow('沿用评审通用流程');
    const own = normalizeTaskTemplate(
      {
        code: 'R4',
        name: 'r',
        taskKind: 'REVIEW',
        parentCode: 'DAILY',
        usesCommonFlow: false,
        presetMetaTasks: [{ metaTaskCode: 'SET_PARTICIPANTS', phase: 'PREPARE' }],
      },
      all,
      undefined,
      metas,
    );
    expect(own.presetMetaTasks).toHaveLength(1);
    const flows = [
      { taskKind: 'REVIEW' as const, presetMetaTasks: own.presetMetaTasks, updatedAt: '' },
    ];
    expect(effectivePresetMetaTasks(created, flows)).toEqual(own.presetMetaTasks);
    expect(effectivePresetMetaTasks({ ...own, usesCommonFlow: false }, [])).toEqual(
      own.presetMetaTasks,
    );
    // 一般任务不能沿用通用流程
    expect(
      normalizeTaskTemplate(
        { code: 'G9', name: 'g', taskKind: 'GENERAL', parentCode: 'DAILY', usesCommonFlow: true },
        all,
        undefined,
        metas,
      ).usesCommonFlow,
    ).toBe(false);
  });
});
