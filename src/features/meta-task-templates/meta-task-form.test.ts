import { describe, expect, test } from 'bun:test';
import type { MetaTaskTemplate, TaskTemplate } from '../../api/templates.ts';
import { draftOf, draftToBody, emptyDraft, usageByMetaTask } from './meta-task-form.ts';

const meta: MetaTaskTemplate = {
  code: 'SUBMIT_REVIEW_MATERIALS',
  name: '提交评审材料',
  actor: 'PROJECT_MEMBER',
  provides: ['评审材料'],
  cites: ['评审材料要求'],
  completion: '按材料清单提交评审材料',
  notifies: null,
  sortOrder: 7,
  isActive: true,
  createdAt: '',
  updatedAt: '',
};

describe('元任务表单', () => {
  test('资料一行一个，空白的完成条件与通知提交为空', () => {
    const body = draftToBody({
      ...emptyDraft(42),
      name: ' 新元任务 ',
      providesText: '甲\n\n 乙 ',
      completion: '  ',
    });
    expect(body).toMatchObject({
      name: '新元任务',
      provides: ['甲', '乙'],
      cites: [],
      completion: null,
      notifies: null,
      sortOrder: 42,
    });
  });

  test('原样往返', () => {
    expect(draftToBody(draftOf(meta))).toMatchObject({
      actor: 'PROJECT_MEMBER',
      provides: ['评审材料'],
      cites: ['评审材料要求'],
      completion: '按材料清单提交评审材料',
      sortOrder: 7,
    });
  });

  test('列出预设了某个元任务的任务模板', () => {
    const t = (name: string, codes: string[]) =>
      ({
        name,
        presetMetaTasks: codes.map((c) => ({ metaTaskCode: c, phase: 'PREPARE', sortOrder: 1 })),
      }) as unknown as TaskTemplate;
    const usage = usageByMetaTask([t('立项评审', ['A', 'B']), t('初验评审', ['A'])]);
    expect(usage.get('A')).toEqual(['立项评审', '初验评审']);
    expect(usage.get('B')).toEqual(['立项评审']);
  });
});
