import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';

describe('meta task templates', () => {
  let api: ApiHarness;
  let pmo: string;
  let chen: string;

  beforeAll(async () => {
    api = await createApiHarness('metaTaskTemplates');
    pmo = await api.login('pmo');
    chen = await api.login('chen_dev');
  });

  afterAll(async () => {
    await api.close();
  });

  test('the 41 meta tasks of the business model come with the migration', async () => {
    const res = await api.call(chen, 'GET', '/meta-task-templates');
    expect(res.status).toBe(200);
    const all = res.json.data.metaTaskTemplates as any[];
    expect(all).toHaveLength(41);
    expect(all[0]).toMatchObject({ code: 'INIT_NOTICE', name: '立项通知', actor: 'BIZ_ADMIN' });
    expect(all.find((m) => m.code === 'SUBMIT_REVIEW_MATERIALS')).toMatchObject({
      actor: 'PROJECT_MEMBER',
      provides: ['评审材料'],
      cites: ['评审材料要求'],
    });
    expect(all.find((m) => m.code === 'SCORE_SUMMARY').actor).toBe('SYSTEM');
  });

  test('task templates carry the preset meta tasks of their flows', async () => {
    const all = (await api.call(chen, 'GET', '/task-templates')).json.data.taskTemplates as any[];
    const presets = (code: string) =>
      all
        .find((t) => t.code === code)
        .presetMetaTasks.map((p: any) => `${p.phase ?? '-'}:${p.metaTaskCode}`);
    // 立项评审：正式评审会（有会议室准备）、凭签字材料确认（有评审签字）
    expect(presets('INIT_REVIEW')).toContain('PREPARE:ROOM_PREP');
    expect(presets('INIT_REVIEW')).toContain('CONFIRM:REVIEW_SIGNOFF');
    // 系统设计评审：专家组评审，没有会议室与签字
    expect(presets('DESIGN_REVIEW')).not.toContain('PREPARE:ROOM_PREP');
    expect(presets('DESIGN_REVIEW')).not.toContain('CONFIRM:REVIEW_SIGNOFF');
    // 初验与终验评审录入客观数据
    expect(presets('PRE_ACCEPT_REVIEW')).toContain('PREPARE:ENTER_OBJECTIVE_DATA');
    expect(presets('INIT_TECH_REVIEW')).not.toContain('PREPARE:ENTER_OBJECTIVE_DATA');
    // 不分段的任务
    expect(presets('INIT_PREP')).toEqual(['-:INIT_NOTICE', '-:INIT_REQUIREMENTS']);
    // 静态与动态测试同时进行
    const test = all.find((t) => t.code === 'INITIAL_TEST').presetMetaTasks as any[];
    expect(test.filter((p) => p.phase === 'EXECUTE').map((p) => p.sortOrder)).toEqual([1, 1]);
    // 研发管理与环节不带元任务
    expect(all.find((t) => t.code === 'DAILY').presetMetaTasks).toEqual([]);
  });

  test('a biz admin adds a meta task and puts it into a review', async () => {
    const denied = await api.call(chen, 'POST', '/meta-task-templates', {
      code: 'SITE_VISIT',
      name: '现场查看',
      actor: 'BIZ_ADMIN',
    });
    expect(denied.status).toBe(403);

    const created = await api.call(pmo, 'POST', '/meta-task-templates', {
      code: 'site_visit',
      name: '现场查看',
      actor: 'BIZ_ADMIN',
      provides: ['现场记录'],
      notifies: '项目人员',
    });
    expect(created.status).toBe(200);
    expect(created.json.data).toMatchObject({ code: 'SITE_VISIT', sortOrder: 42 });

    const review = (await api.call(pmo, 'GET', '/task-templates')).json.data.taskTemplates.find(
      (t: any) => t.code === 'DESIGN_REVIEW',
    );
    const saved = await api.call(pmo, 'PATCH', '/task-templates/DESIGN_REVIEW', {
      presetMetaTasks: [
        ...review.presetMetaTasks,
        { metaTaskCode: 'SITE_VISIT', phase: 'PREPARE', sortOrder: 9 },
      ],
    });
    expect(saved.status).toBe(200);
    expect(
      (saved.json.data.presetMetaTasks as any[]).find((p) => p.metaTaskCode === 'SITE_VISIT'),
    ).toEqual({ metaTaskCode: 'SITE_VISIT', phase: 'PREPARE', sortOrder: 9 });

    const noPhase = await api.call(pmo, 'PATCH', '/task-templates/DESIGN_REVIEW', {
      presetMetaTasks: [{ metaTaskCode: 'SITE_VISIT', sortOrder: 1 }],
    });
    expect(noPhase.status).toBe(400);
    const onStage = await api.call(pmo, 'PATCH', '/task-templates/DAILY', {
      presetMetaTasks: [{ metaTaskCode: 'SITE_VISIT' }],
    });
    expect(onStage.status).toBe(400);
  });

  test('deactivate a meta task; it cannot be newly added but stays where it is', async () => {
    const off = await api.call(pmo, 'PATCH', '/meta-task-templates/SITE_VISIT', {
      isActive: false,
    });
    expect(off.status).toBe(200);
    expect(off.json.data.isActive).toBe(false);

    const audit = await api.call(
      pmo,
      'GET',
      '/admin/audit-logs?action=META_TASK_TEMPLATE_UPDATED&targetId=SITE_VISIT&pageSize=50',
    );
    expect((audit.json.data.items as any[])[0].diffSnapshot.after.isActive).toBe(false);

    const addToOther = await api.call(pmo, 'PATCH', '/task-templates/INIT_PREP', {
      presetMetaTasks: [{ metaTaskCode: 'SITE_VISIT' }],
    });
    expect(addToOther.status).toBe(400);

    const keep = await api.call(pmo, 'PATCH', '/task-templates/DESIGN_REVIEW', {
      name: '系统设计评审',
    });
    expect(keep.status).toBe(200);
    expect(
      (keep.json.data.presetMetaTasks as any[]).some((p) => p.metaTaskCode === 'SITE_VISIT'),
    ).toBe(true);

    const missing = await api.call(pmo, 'PATCH', '/meta-task-templates/NO_SUCH', { name: 'x' });
    expect(missing.status).toBe(404);
  });
});
