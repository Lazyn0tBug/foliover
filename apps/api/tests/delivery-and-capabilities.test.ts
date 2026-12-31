import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { API_BASE, createApiHarness, type ApiHarness } from './support/api-harness.ts';

describe('delivery, standalone capability catalog, lineage, and achievements', () => {
  let api: ApiHarness;
  let pmo: string;
  let projectSetId: string;
  let projA: string;
  let projB: string;

  beforeAll(async () => {
    api = await createApiHarness('delivery-capabilities');
    pmo = await api.login('pmo');

    const ps = await api.call(pmo, 'POST', '/project-sets', {
      name: '交付与能力测试项目集',
      code: 'PS-DELIV-01',
    });
    expect(ps.status).toBe(200);
    projectSetId = ps.json.data.projectSet?.id ?? ps.json.data.id;

    const p1 = await api.call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-DLV-A',
      name: '项目A（可交付）',
      projectSetId,
      deptCode: 'DEPT_RD',
      industryCode: 'IND_AI',
    });
    expect(p1.status).toBe(200);
    projA = p1.json.data.project?.id ?? p1.json.data.id;

    const p2 = await api.call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-DLV-B',
      name: '项目B（立项规划中）',
      projectSetId,
      deptCode: 'DEPT_RD',
      industryCode: 'IND_AI',
    });
    expect(p2.status).toBe(200);
    projB = p2.json.data.project?.id ?? p2.json.data.id;

    // 给 projA 登记已立项，使其原本在月报检查范围内
    const kinds = await api.call(pmo, 'GET', '/material-kinds');
    const kindCode = (kinds.json.data.materialKinds as any[])[0].code as string;
    const form = new FormData();
    form.set('materialKindCode', kindCode);
    form.set('form', 'LINK');
    form.set('title', '立项批复');
    form.set('url', 'https://intranet.foliover.local/approval');
    const matRes = await api.app.request(`${API_BASE}/projects/${projA}/materials`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pmo}` },
      body: form,
    });
    const matJson = (await matRes.json()) as any;
    const matId = matJson.data.groups[0].copies[0].latest.id as string;
    await api.call(pmo, 'POST', `/projects/${projA}/initiation/confirm`, {
      result: 'INITIATED',
      materialIds: [matId],
    });
  });

  afterAll(async () => {
    await api.close();
  });

  test('outcome collection confirmation delivers project independently and excludes it from monthly checks', async () => {
    // 交付前确认成果归集，无需能力入库即可交付
    const conf = await api.call(
      pmo,
      'POST',
      `/projects/${projA}/delivery/outcome-collection/confirm`,
      { note: '交付材料已归集完毕' },
    );
    expect(conf.status).toBe(200);

    const detail = await api.call(pmo, 'GET', `/projects/${projA}`);
    expect(detail.status).toBe(200);
    expect(detail.json.data.progress.outcome).toBe('DELIVERED');
    expect(detail.json.data.progress.stageCode).toBeNull();

    // 开启月报检查：已交付的 projA 与未立项的 projB 都不纳入月报范围
    const checks = await api.call(
      pmo,
      'GET',
      `/checks?projectSetId=${projectSetId}&checkKind=MONTHLY`,
    );
    const monthlyTaskId = checks.json.data.checks[0].id as string;
    const round = await api.call(pmo, 'POST', `/checks/${monthlyTaskId}/rounds`, {
      month: '2026-12',
    });
    expect(round.status).toBe(200);
    expect(round.json.data.projectCount).toBe(0);
  });

  test('standalone capabilities derive availability from project status, support lineage & cycle check', async () => {
    // 1. 在立项中的 projB 直接登记能力 -> 可用性自动推出为 PLANNED
    const cPlan = await api.call(pmo, 'POST', '/capabilities', {
      capabilityType: 'AGENT',
      name: '智能巡检助手',
      version: 'v0.1',
      sourceProjectId: projB,
      description: '立项规划阶段登记',
    });
    expect(cPlan.status).toBe(200);
    const capBId = cPlan.json.data.capability.id as string;

    // 2. 在已交付的 projA 直接登记能力 -> 可用性自动推出为 AVAILABLE
    const cAvail = await api.call(pmo, 'POST', '/capabilities', {
      capabilityType: 'MODULE',
      name: '规则引擎核心',
      version: 'v1.0',
      sourceProjectId: projA,
      description: '核心规则引擎模块',
    });
    expect(cAvail.status).toBe(200);
    const capAId = cAvail.json.data.capability.id as string;

    const listAll = await api.call(pmo, 'GET', `/capabilities?projectSetId=${projectSetId}`);
    expect(listAll.status).toBe(200);
    const byId = new Map((listAll.json.data.capabilities as any[]).map((c) => [c.id, c]));
    expect(byId.get(capBId).availability).toBe('PLANNED');
    expect(byId.get(capAId).availability).toBe('AVAILABLE');

    // 3. 切换可用性依据（初验通过 <-> 终验通过）
    const setBasis = await api.call(pmo, 'PUT', '/capabilities/settings', {
      availabilityBasis: 'FINAL_ACCEPTANCE',
    });
    expect(setBasis.status).toBe(200);
    expect(setBasis.json.data.availabilityBasis).toBe('FINAL_ACCEPTANCE');

    // 4. 血缘关系：capB DERIVED_FROM capA 成功；再加 capA DERIVED_FROM capB 成环被 409 拦截
    const rel1 = await api.call(pmo, 'POST', '/capability-relations', {
      fromCapabilityId: capBId,
      toCapabilityId: capAId,
      relationType: 'DERIVED_FROM',
    });
    expect(rel1.status).toBe(200);

    const cycle = await api.call(pmo, 'POST', '/capability-relations', {
      fromCapabilityId: capAId,
      toCapabilityId: capBId,
      relationType: 'DERIVED_FROM',
    });
    expect(cycle.status).toBe(409);

    // 5. 交付清单流转：上传清单 -> LINK 到 capA + 新增成果 -> 登记入库 -> capA 详情反查 linkedProjects
    const up = await api.call(pmo, 'PUT', `/projects/${projB}/capability-list`, {
      note: '拟入库条目',
      entries: [
        { name: '复用规则引擎', entryKind: 'CAPABILITY', typeCode: 'MODULE' },
        {
          name: '一种智能巡检方法',
          entryKind: 'ACHIEVEMENT',
          typeCode: 'PATENT',
          registrationNo: 'CN202610001234',
        },
      ],
    });
    expect(up.status).toBe(200);
    const listId = up.json.data.list.id as string;
    const capEntry = (up.json.data.entries as any[]).find((e) => e.entryKind === 'CAPABILITY');

    const resv = await api.call(
      pmo,
      'PATCH',
      `/capability-list-entries/${capEntry.id}/resolution`,
      {
        resolution: 'LINK',
        targetCapabilityId: capAId,
      },
    );
    expect(resv.status).toBe(200);

    const reg = await api.call(pmo, 'POST', `/capability-lists/${listId}/register`, {});
    expect(reg.status).toBe(200);
    expect(reg.json.data.linkedCount).toBe(1);
    expect(reg.json.data.achievementsCreated).toBe(1);

    const capDetail = await api.call(pmo, 'GET', `/capabilities/${capAId}`);
    expect(capDetail.status).toBe(200);
    expect(capDetail.json.data.linkedProjects.map((p: any) => p.id)).toContain(projB);
  });

  test('achievements track independent external recognition status regardless of project stage', async () => {
    // 立项中的 projB 也可以登记外部已获证软著，状态独立于项目环节
    const created = await api.call(pmo, 'POST', '/achievements', {
      achievementType: 'SOFTWARE_COPYRIGHT',
      title: '巡检算法软著',
      status: 'APPLYING',
      sourceProjectId: projB,
    });
    expect(created.status).toBe(200);
    const achId = created.json.data.achievement.id as string;

    const updated = await api.call(pmo, 'PATCH', `/achievements/${achId}`, {
      status: 'GRANTED',
      registrationNo: '2026SR0098765',
      registeredAt: '2026-12-30',
    });
    expect(updated.status).toBe(200);
    expect(updated.json.data.achievement.status).toBe('GRANTED');

    const list = await api.call(
      pmo,
      'GET',
      `/achievements?status=GRANTED&sourceProjectId=${projB}`,
    );
    expect(list.status).toBe(200);
    expect(list.json.data.achievements.length).toBeGreaterThanOrEqual(2);
  });
});
