import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { SEED_PROJ1_ID, SEED_PROJECT_SET1_ID } from './support/seed.ts';

describe('业务进展审计语义流 GET /audit/feed', () => {
  let api: ApiHarness;
  let pmo: string;
  let chen: string;
  let sysAdmin: string;
  let otherProjectId: string;

  beforeAll(async () => {
    api = await createApiHarness('audit-feed');
    pmo = await api.login('pmo');
    chen = await api.login('chen_dev');
    sysAdmin = await api.login('admin');

    // 创建一个 chen_dev 未参与的项目用于隔离测试
    const created = await api.call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-AUDIT-OTHER',
      name: '非陈某参与的隔离测试项目',
      deptCode: 'DEPT_RD',
      industryCode: 'IND_MFG',
      projectSetId: SEED_PROJECT_SET1_ID,
      visibilityScope: 'PUBLIC_INTERNAL',
    });
    expect(created.status).toBe(200);
    otherProjectId = created.json.data.id;

    // 产生两条真实业务审计记录（chen_dev 参与的项目 1 + 非参与项目）
    await api.call(pmo, 'PATCH', `/projects/${SEED_PROJ1_ID}`, {
      description: '审计看板联调更新项目1',
    });
    await api.call(pmo, 'PATCH', `/projects/${otherProjectId}`, {
      description: '审计看板联调更新隔离项目',
    });
  });

  afterAll(async () => {
    await api.close();
  });

  test('业务管理员可按全局、项目集、单项目三个粒度查询，并看到结构化明细与游标', async () => {
    const globalRes = await api.call(pmo, 'GET', '/audit/feed?scope=global&pageSize=5');
    expect(globalRes.status).toBe(200);
    expect(globalRes.json.data.viewerMode).toBe('BIZ_ADMIN');
    expect(globalRes.json.data.items.length).toBeGreaterThan(0);
    expect(globalRes.json.data.items[0].rawDetail).toBeDefined();

    const bySet = await api.call(
      pmo,
      'GET',
      `/audit/feed?scope=project_set&projectSetId=${SEED_PROJECT_SET1_ID}&pageSize=20`,
    );
    expect(bySet.status).toBe(200);
    expect(bySet.json.data.items.length).toBeGreaterThanOrEqual(2);
    expect(bySet.json.data.items.every((x: any) => x.projectSetId === SEED_PROJECT_SET1_ID)).toBe(
      true,
    );

    const byProj = await api.call(
      pmo,
      'GET',
      `/audit/feed?scope=project&projectId=${SEED_PROJ1_ID}&pageSize=20`,
    );
    expect(byProj.status).toBe(200);
    expect(byProj.json.data.items.every((x: any) => x.projectId === SEED_PROJ1_ID)).toBe(true);
    expect(byProj.json.data.items.some((x: any) => x.action === 'PROJECT_UPDATED')).toBe(true);
  });

  test('项目人员仅可见本人参与项目且不返回 rawDetail；越权查他人项目返回 403', async () => {
    const ownFeed = await api.call(chen, 'GET', '/audit/feed?scope=global&pageSize=20');
    expect(ownFeed.status).toBe(200);
    expect(ownFeed.json.data.viewerMode).toBe('PROJECT_MEMBER');
    const items = ownFeed.json.data.items as any[];
    expect(items.length).toBeGreaterThan(0);
    // chen_dev 仅参与项目 1/2，不应看到未参与的 otherProjectId 或原始明细
    expect(items.some((x) => x.projectId === SEED_PROJ1_ID)).toBe(true);
    expect(items.some((x) => x.projectId === otherProjectId)).toBe(false);
    expect(items.every((x) => x.rawDetail === undefined)).toBe(true);

    const forbidden = await api.call(
      chen,
      'GET',
      `/audit/feed?scope=project&projectId=${otherProjectId}`,
    );
    expect(forbidden.status).toBe(403);
  });

  test('系统管理员可调用 /audit/feed 且保持 SYS_ADMIN 成绩盲视模式', async () => {
    const res = await api.call(sysAdmin, 'GET', '/audit/feed?scope=global&pageSize=10');
    expect(res.status).toBe(200);
    expect(res.json.data.viewerMode).toBe('SYS_ADMIN');
  });
});
