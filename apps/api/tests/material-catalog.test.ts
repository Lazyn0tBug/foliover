import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';

describe('material catalog and material sets', () => {
  let api: ApiHarness;
  let pmo: string;
  let chen: string;

  beforeAll(async () => {
    api = await createApiHarness('materialCatalog');
    pmo = await api.login('pmo');
    chen = await api.login('chen_dev');
  });

  afterAll(async () => {
    await api.close();
  });

  test('the preset catalog, sets and default sets come with the migration', async () => {
    const kinds = (await api.call(chen, 'GET', '/material-kinds')).json.data.materialKinds as any[];
    expect(kinds).toHaveLength(16);
    expect(kinds.find((k) => k.code === 'REQUIREMENTS')).toMatchObject({
      name: '需求规格说明书',
      tags: ['系统设计'],
      defaultSubmitter: 'PROJECT_MEMBER',
      suggestedStages: ['DAILY'],
    });
    expect(kinds.find((k) => k.code === 'SIGNED_SHEET')).toMatchObject({
      defaultSubmitter: 'BIZ_ADMIN',
      suggestedTaskKinds: ['REVIEW'],
      condition: 'SIGNED_MATERIAL',
    });

    const sets = (await api.call(chen, 'GET', '/material-sets')).json.data.materialSets as any[];
    expect(sets).toHaveLength(11);
    const design = sets.find((s) => s.code === 'DESIGN_REVIEW_SET');
    expect(design.entries.map((e: any) => e.materialKindCode)).toEqual([
      'REQUIREMENTS',
      'SYSTEM_DESIGN',
      'SIGNED_SHEET',
    ]);

    const templates = (await api.call(chen, 'GET', '/task-templates')).json.data
      .taskTemplates as any[];
    const defaults = Object.fromEntries(
      templates
        .filter((t) => t.defaultMaterialSetCode)
        .map((t) => [t.code, t.defaultMaterialSetCode]),
    );
    expect(Object.keys(defaults)).toHaveLength(13);
    expect(defaults.INIT_TECH_REVIEW).toBe('INITIATION_SET');
    expect(defaults.INIT_REVIEW).toBe('INITIATION_SET');
    expect(defaults.DESIGN_REVIEW).toBe('DESIGN_REVIEW_SET');
    expect(templates.find((t) => t.code === 'INITIATION').defaultMaterialSetCode).toBeNull();
  });

  test('only a business admin maintains them', async () => {
    expect(
      (await api.call(chen, 'POST', '/material-kinds', { code: 'X1', name: '甲' })).status,
    ).toBe(403);
    expect(
      (await api.call(chen, 'PATCH', '/material-sets/DESIGN_REVIEW_SET', { name: '乙' })).status,
    ).toBe(403);
  });

  test('a business admin adds a material, builds a set and makes it a default', async () => {
    const kind = await api.call(pmo, 'POST', '/material-kinds', {
      code: 'security_plan',
      name: '安全方案',
      tags: ['系统设计', '安全'],
      suggestedStages: ['DAILY'],
    });
    expect(kind.status).toBe(200);
    expect(kind.json.data).toMatchObject({ code: 'SECURITY_PLAN', sortOrder: 17 });

    const set = await api.call(pmo, 'POST', '/material-sets', {
      code: 'security_set',
      name: '安全评审材料集',
      entries: [
        { materialKindCode: 'SECURITY_PLAN' },
        { materialKindCode: 'SYSTEM_DESIGN', note: '安全部分', required: false },
      ],
    });
    expect(set.status).toBe(200);
    expect(set.json.data.entries).toEqual([
      { materialKindCode: 'SECURITY_PLAN', required: true, note: null },
      { materialKindCode: 'SYSTEM_DESIGN', required: false, note: '安全部分' },
    ]);

    const used = await api.call(pmo, 'PATCH', '/task-templates/DESIGN_REVIEW', {
      defaultMaterialSetCode: 'SECURITY_SET',
    });
    expect(used.status).toBe(200);
    expect(used.json.data.defaultMaterialSetCode).toBe('SECURITY_SET');

    const missing = await api.call(pmo, 'PATCH', '/task-templates/DESIGN_REVIEW', {
      defaultMaterialSetCode: 'NO_SUCH_SET',
    });
    expect(missing.status).toBe(400);

    const audit = await api.call(
      pmo,
      'GET',
      '/admin/audit-logs?action=MATERIAL_SET_CREATED&targetId=SECURITY_SET&pageSize=50',
    );
    expect((audit.json.data.items as any[]).length).toBe(1);
  });

  test('deactivated materials and sets stay where they are but cannot be newly chosen', async () => {
    expect(
      (await api.call(pmo, 'PATCH', '/material-kinds/SECURITY_PLAN', { isActive: false })).status,
    ).toBe(200);
    // 原来就在集里的照旧可以保存
    expect(
      (await api.call(pmo, 'PATCH', '/material-sets/SECURITY_SET', { description: '安全专项' }))
        .status,
    ).toBe(200);
    const added = await api.call(pmo, 'PATCH', '/material-sets/DESIGN_REVIEW_SET', {
      entries: [{ materialKindCode: 'SECURITY_PLAN' }],
    });
    expect(added.status).toBe(400);
    expect(added.json.message).toContain('已停用');

    expect(
      (await api.call(pmo, 'PATCH', '/material-sets/SECURITY_SET', { isActive: false })).status,
    ).toBe(200);
    // 已选着的模板可以照旧保存；别的模板不能新选
    expect(
      (await api.call(pmo, 'PATCH', '/task-templates/DESIGN_REVIEW', { name: '系统设计评审' }))
        .status,
    ).toBe(200);
    const other = await api.call(pmo, 'PATCH', '/task-templates/INIT_PREP', {
      defaultMaterialSetCode: 'SECURITY_SET',
    });
    expect(other.status).toBe(400);
    expect(other.json.message).toContain('已停用');
  });
});
