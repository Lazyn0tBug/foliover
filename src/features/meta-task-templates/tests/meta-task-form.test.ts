import { describe, expect, test } from 'bun:test';
import type { MetaTaskTemplate, TaskTemplate } from '../../../api/templates.ts';
import {
  completionSummary,
  draftOf,
  draftToBody,
  emptyDraft,
  usageByMetaTask,
} from '../meta-task-form.ts';

const meta: MetaTaskTemplate = {
  code: 'SUBMIT_REVIEW_MATERIALS',
  name: '提交评审材料',
  actor: 'PROJECT_MEMBER',
  provides: ['评审材料'],
  cites: ['评审材料要求'],
  condition: null,
  completionMode: 'PROVIDED',
  notifyRoles: ['BIZ_ADMIN'],
  notifyAt: 'DONE',
  note: '按材料清单提交评审材料',
  materialRole: null,
  sortOrder: 7,
  isActive: true,
  createdAt: '',
  updatedAt: '',
};

describe('元任务表单', () => {
  test('资料一行一个，空白的说明与适用条件提交为空，没有通知对象时不提交时机', () => {
    const body = draftToBody({
      ...emptyDraft(42),
      name: ' 新元任务 ',
      providesText: '甲\n\n 乙 ',
      note: '  ',
    });
    expect(body).toMatchObject({
      name: '新元任务',
      provides: ['甲', '乙'],
      cites: [],
      condition: null,
      note: null,
      notifyRoles: [],
      notifyAt: null,
      sortOrder: 42,
    });
  });

  test('系统执行的元任务提交为系统完成', () => {
    expect(draftToBody({ ...emptyDraft(1), name: 'x', actor: 'SYSTEM' }).completionMode).toBe(
      'SYSTEM',
    );
  });

  test('原样往返', () => {
    expect(draftToBody(draftOf(meta))).toMatchObject({
      actor: 'PROJECT_MEMBER',
      provides: ['评审材料'],
      cites: ['评审材料要求'],
      completionMode: 'PROVIDED',
      notifyRoles: ['BIZ_ADMIN'],
      notifyAt: 'DONE',
      note: '按材料清单提交评审材料',
      sortOrder: 7,
    });
  });

  test('完成方式与通知合成一句', () => {
    expect(completionSummary(meta)).toBe('提供资料后完成；完成时通知业务管理员');
    expect(completionSummary({ ...meta, notifyRoles: [], notifyAt: null })).toBe('提供资料后完成');
  });

  test('列出用到某个元任务的评审通用流程与任务模板', () => {
    const t = (name: string, codes: string[]) =>
      ({
        name,
        presetMetaTasks: codes.map((c) => ({ metaTaskCode: c, phase: 'PREPARE', sortOrder: 1 })),
      }) as unknown as TaskTemplate;
    const usage = usageByMetaTask(
      [t('立项准备', ['A', 'B']), t('初验测试', ['A'])],
      [{ metaTaskCode: 'A' }],
    );
    expect(usage.get('A')).toEqual(['评审通用流程', '立项准备', '初验测试']);
    expect(usage.get('B')).toEqual(['立项准备']);
  });
});
