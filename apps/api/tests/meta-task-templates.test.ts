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
      completionMode: 'PROVIDED',
      notifyRoles: ['BIZ_ADMIN'],
      notifyAt: 'DONE',
      note: '按材料清单提交评审材料',
    });
    expect(all.find((m) => m.code === 'SCORE_SUMMARY')).toMatchObject({
      actor: 'SYSTEM',
      completionMode: 'SYSTEM',
    });
    // 附录 B「默认用于」里的条件成为适用条件
    const conditions = Object.fromEntries(
      all.filter((m) => m.condition).map((m) => [m.code, m.condition]),
    );
    expect(conditions).toEqual({
      ROOM_PREP: 'FORMAL_MEETING',
      ENTER_OBJECTIVE_DATA: 'RUBRIC_HAS_OBJECTIVE',
      REVIEW_SIGNOFF: 'SIGNED_MATERIAL',
    });
  });

  test('reviews share the common review flow; other tasks carry their own presets', async () => {
    const flows = (await api.call(chen, 'GET', '/common-flows')).json.data.commonFlows as any[];
    expect(flows.map((f) => f.taskKind)).toEqual(['REVIEW']);
    const flow = (flows[0].presetMetaTasks as any[]).map((p) => `${p.phase}:${p.metaTaskCode}`);
    expect(flow).toHaveLength(13);
    expect(flow).toContain('PREPARE:ROOM_PREP');
    expect(flow).toContain('PREPARE:ENTER_OBJECTIVE_DATA');
    expect(flow).toContain('CONFIRM:REVIEW_SIGNOFF');

    const all = (await api.call(chen, 'GET', '/task-templates')).json.data.taskTemplates as any[];
    const reviews = all.filter((t) => t.taskKind === 'REVIEW');
    expect(reviews).toHaveLength(6);
    expect(reviews.every((t) => t.usesCommonFlow && t.presetMetaTasks.length === 0)).toBe(true);
    const presets = (code: string) =>
      all
        .find((t) => t.code === code)
        .presetMetaTasks.map((p: any) => `${p.phase ?? '-'}:${p.metaTaskCode}`);
    expect(presets('INIT_PREP')).toEqual(['-:INIT_NOTICE', '-:INIT_REQUIREMENTS']);
    // 先静态测试，后动态测试
    const test = all.find((t) => t.code === 'INITIAL_TEST').presetMetaTasks as any[];
    expect(
      test.filter((p) => p.phase === 'EXECUTE').map((p) => [p.metaTaskCode, p.sortOrder]),
    ).toEqual([
      ['STATIC_TEST', 1],
      ['DYNAMIC_TEST', 2],
    ]);
    expect(all.find((t) => t.code === 'DAILY').presetMetaTasks).toEqual([]);
  });

  test('a biz admin adds a meta task, puts it into the common flow and into a custom review', async () => {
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
      notifyRoles: ['PROJECT_MEMBER'],
    });
    expect(created.status).toBe(200);
    expect(created.json.data).toMatchObject({
      code: 'SITE_VISIT',
      sortOrder: 42,
      completionMode: 'PROVIDED',
      notifyAt: 'DONE',
    });

    // 通用流程：整个列表一起保存，沿用的评审随之改变
    const flow = (await api.call(pmo, 'GET', '/common-flows')).json.data.commonFlows[0];
    const deniedFlow = await api.call(chen, 'PUT', '/common-flows/REVIEW', {
      presetMetaTasks: flow.presetMetaTasks,
    });
    expect(deniedFlow.status).toBe(403);
    const saved = await api.call(pmo, 'PUT', '/common-flows/REVIEW', {
      presetMetaTasks: [
        ...flow.presetMetaTasks,
        { metaTaskCode: 'SITE_VISIT', phase: 'PREPARE', sortOrder: 10 },
      ],
    });
    expect(saved.status).toBe(200);
    expect(saved.json.data.presetMetaTasks).toHaveLength(14);
    const badFlow = await api.call(pmo, 'PUT', '/common-flows/REVIEW', {
      presetMetaTasks: [{ metaTaskCode: 'SITE_VISIT', sortOrder: 1 }],
    });
    expect(badFlow.status).toBe(400);
    const noKind = await api.call(pmo, 'PUT', '/common-flows/CHECK', { presetMetaTasks: [] });
    expect(noKind.status).toBe(404);

    // 沿用通用流程时不另设；改为自订后用自己的一套
    const conflict = await api.call(pmo, 'PATCH', '/task-templates/DESIGN_REVIEW', {
      presetMetaTasks: [{ metaTaskCode: 'SITE_VISIT', phase: 'PREPARE' }],
    });
    expect(conflict.status).toBe(400);
    const own = await api.call(pmo, 'PATCH', '/task-templates/DESIGN_REVIEW', {
      usesCommonFlow: false,
      presetMetaTasks: [
        { metaTaskCode: 'SET_PARTICIPANTS', phase: 'PREPARE', sortOrder: 1 },
        { metaTaskCode: 'SITE_VISIT', phase: 'PREPARE', sortOrder: 2 },
      ],
    });
    expect(own.status).toBe(200);
    expect(own.json.data.usesCommonFlow).toBe(false);
    expect(own.json.data.presetMetaTasks).toHaveLength(2);

    const onStage = await api.call(pmo, 'PATCH', '/task-templates/DAILY', {
      presetMetaTasks: [{ metaTaskCode: 'SITE_VISIT' }],
    });
    expect(onStage.status).toBe(400);
    const badMode = await api.call(pmo, 'PATCH', '/meta-task-templates/SCORE_SUMMARY', {
      completionMode: 'CONFIRMED',
    });
    expect(badMode.status).toBe(400);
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
    const flow = (await api.call(pmo, 'GET', '/common-flows')).json.data.commonFlows[0];
    const resave = await api.call(pmo, 'PUT', '/common-flows/REVIEW', {
      presetMetaTasks: flow.presetMetaTasks,
    });
    expect(resave.status).toBe(200);

    const missing = await api.call(pmo, 'PATCH', '/meta-task-templates/NO_SUCH', { name: 'x' });
    expect(missing.status).toBe(404);
  });
});
