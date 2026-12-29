import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';

describe('task templates', () => {
  let api: ApiHarness;
  let pmo: string;
  let chen: string;

  beforeAll(async () => {
    api = await createApiHarness('taskTemplates');
    pmo = await api.login('pmo');
    chen = await api.login('chen_dev');
  });

  afterAll(async () => {
    await api.close();
  });

  test('the preset tree: management, five stages and their tasks', async () => {
    const res = await api.call(chen, 'GET', '/task-templates');
    expect(res.status).toBe(200);
    const all = res.json.data.taskTemplates as any[];
    const byCode = new Map(all.map((t) => [t.code, t]));
    expect(all[0].code).toBe('RD_MANAGEMENT');
    expect(all.filter((t) => t.taskKind === 'STAGE').map((t) => t.code)).toEqual([
      'INITIATION',
      'DAILY',
      'INITIAL_ACCEPTANCE',
      'FINAL_ACCEPTANCE',
      'DELIVERY',
    ]);
    expect(byCode.get('INITIATION').exitCodes).toEqual(['INIT_CONFIRM']);
    expect(byCode.get('INITIAL_ACCEPTANCE').exitCodes).toEqual([
      'INITIAL_TEST',
      'PRE_ACCEPT_REVIEW',
    ]);
    expect(byCode.get('INIT_CONFIRM').confirmOptions).toEqual(['已立项', '未立项']);
    expect(byCode.get('MONTHLY_CHECK')).toMatchObject({
      taskKind: 'CHECK',
      checkKind: 'MONTHLY',
      parentCode: 'RD_MANAGEMENT',
    });
    expect(byCode.get('INIT_REVIEW')).toMatchObject({ parentCode: 'INITIATION', sortOrder: 4 });
  });

  test('only business admins maintain templates', async () => {
    const res = await api.call(chen, 'POST', '/task-templates', {
      code: 'X_TASK',
      name: 'x',
      taskKind: 'GENERAL',
      parentCode: 'DAILY',
    });
    expect(res.status).toBe(403);
  });

  test('a new review template becomes a review kind of its stage', async () => {
    const created = await api.call(pmo, 'POST', '/task-templates', {
      code: 'security_review',
      name: '安全专项评审',
      taskKind: 'REVIEW',
      parentCode: 'DAILY',
      sortOrder: 2,
      defaultReviewModelId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02',
    });
    expect(created.status).toBe(200);
    expect(created.json.data).toMatchObject({ code: 'SECURITY_REVIEW', allowLateJoin: false });

    const kinds = (await api.call(chen, 'GET', '/review-kinds')).json.data.kinds as any[];
    expect(kinds.find((k) => k.kindCode === 'SECURITY_REVIEW')).toMatchObject({
      stageCode: 'DAILY',
      name: '安全专项评审',
    });

    const off = await api.call(pmo, 'PATCH', '/task-templates/SECURITY_REVIEW', {
      isActive: false,
    });
    expect(off.status).toBe(200);
    const active = (await api.call(chen, 'GET', '/review-kinds')).json.data.kinds as any[];
    expect(active.some((k) => k.kindCode === 'SECURITY_REVIEW')).toBe(false);

    const audit = await api.call(
      pmo,
      'GET',
      '/admin/audit-logs?action=TASK_TEMPLATE_UPDATED&targetId=SECURITY_REVIEW&pageSize=50',
    );
    expect(audit.status).toBe(200);
    const entry = (audit.json.data.items as any[])[0];
    expect(entry.diffSnapshot.before.isActive).toBe(true);
    expect(entry.diffSnapshot.after.isActive).toBe(false);
  });

  test('stage exits can be changed; fixed parts and bad references are rejected', async () => {
    const exits = await api.call(pmo, 'PATCH', '/task-templates/DAILY', {
      exitCodes: ['DESIGN_REVIEW', 'MISSING'],
    });
    expect(exits.status).toBe(400);

    const stageOff = await api.call(pmo, 'PATCH', '/task-templates/DAILY', { isActive: false });
    expect(stageOff.status).toBe(400);

    const exitOff = await api.call(pmo, 'PATCH', '/task-templates/INIT_CONFIRM', {
      isActive: false,
    });
    expect(exitOff.status).toBe(400);

    const badModel = await api.call(pmo, 'PATCH', '/task-templates/INIT_REVIEW', {
      defaultReviewModelId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb99',
    });
    expect(badModel.status).toBe(400);

    const outside = await api.call(pmo, 'POST', '/task-templates', {
      code: 'LOOSE_REVIEW',
      name: '不在环节内的评审',
      taskKind: 'REVIEW',
      parentCode: 'RD_MANAGEMENT',
    });
    expect(outside.status).toBe(400);

    const missing = await api.call(pmo, 'PATCH', '/task-templates/NO_SUCH', { name: 'x' });
    expect(missing.status).toBe(404);
  });
});
