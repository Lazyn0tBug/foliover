import { beforeAll, afterAll, describe, expect, test } from 'bun:test';
import { API_BASE, createApiHarness, type ApiHarness } from './support/api-harness.ts';

describe('check tasks: monthly, initial acceptance test, outcome check, and income audit', () => {
  let api: ApiHarness;
  let pmo: string;
  let projectSetId: string;
  let projInitiatedId: string;

  beforeAll(async () => {
    api = await createApiHarness('checks');
    pmo = await api.login('pmo');

    const ps = await api.call(pmo, 'POST', '/project-sets', {
      name: '检查类任务测试项目集',
      code: 'PS-CHECKS-01',
    });
    expect(ps.status).toBe(200);
    projectSetId = ps.json.data.projectSet?.id ?? ps.json.data.id;

    const p1 = await api.call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-CHK-1',
      name: '已立项项目',
      projectSetId,
      deptCode: 'DEPT_RD',
      industryCode: 'IND_AI',
    });
    expect(p1.status).toBe(200);
    projInitiatedId = p1.json.data.project?.id ?? p1.json.data.id;

    const p2 = await api.call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-CHK-2',
      name: '立项中项目',
      projectSetId,
      deptCode: 'DEPT_RD',
      industryCode: 'IND_AI',
    });
    expect(p2.status).toBe(200);

    // 给 p1 补一份项目资料并登记已立项，使其进入 DAILY（月报检查范围）
    const kinds = await api.call(pmo, 'GET', '/material-kinds');
    const kindCode = (kinds.json.data.materialKinds as any[])[0].code as string;
    const form = new FormData();
    form.set('materialKindCode', kindCode);
    form.set('form', 'LINK');
    form.set('title', '立项批复');
    form.set('url', 'https://intranet.foliover.local/init-approval');
    const matRes = await api.app.request(`${API_BASE}/projects/${projInitiatedId}/materials`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pmo}` },
      body: form,
    });
    expect(matRes.status).toBe(200);
    const matJson = (await matRes.json()) as any;
    const matId = matJson.data.groups[0].copies[0].latest.id as string;

    const conf = await api.call(pmo, 'POST', `/projects/${projInitiatedId}/initiation/confirm`, {
      result: 'INITIATED',
      materialIds: [matId],
    });
    expect(conf.status).toBe(200);
  });

  afterAll(async () => {
    await api.close();
  });

  test('monthly check: auto-copied eval items, scope filter, duplicate month block, bulletin & confirm', async () => {
    const list = await api.call(
      pmo,
      'GET',
      `/checks?projectSetId=${projectSetId}&checkKind=MONTHLY`,
    );
    expect(list.status).toBe(200);
    expect(list.json.data.checks.length).toBe(1);
    const taskId = list.json.data.checks[0].id as string;

    // 预设 4 个月报评价项自动复制到了任务上
    const detail0 = await api.call(pmo, 'GET', `/checks/${taskId}`);
    expect(detail0.status).toBe(200);
    expect(detail0.json.data.evaluationItems.map((e: any) => e.code)).toEqual([
      'DOC',
      'CODE',
      'HOURS',
      'WORKLOAD',
    ]);

    // 开启 2026-12 月报：只纳入已立项的 projInitiatedId，不纳入立项中的 projUninitiatedId
    const open1 = await api.call(pmo, 'POST', `/checks/${taskId}/rounds`, { month: '2026-12' });
    expect(open1.status).toBe(200);
    expect(open1.json.data.projectCount).toBe(1);
    const roundId = open1.json.data.roundId as string;

    // 同月份重复开启应拒绝
    const dup = await api.call(pmo, 'POST', `/checks/${taskId}/rounds`, { month: '2026-12' });
    expect(dup.status).toBe(409);

    // 逐项评价 + 未提交一键标记
    const detail1 = await api.call(pmo, 'GET', `/checks/${taskId}`);
    const recId = detail1.json.data.rounds[0].records[0].id as string;
    const saved = await api.call(pmo, 'PUT', `/check-records/${recId}`, {
      results: { DOC: '合格', CODE: '存在问题', HOURS: '合格', WORKLOAD: '合格' },
      note: '代码规范待改进',
    });
    expect(saved.status).toBe(200);
    expect(saved.json.data.record.status).toBe('EVALUATED');

    // 上传通报附件并下载
    const bForm = new FormData();
    bForm.set('bulletinNote', '12月月报通报');
    bForm.set(
      'file',
      new File(['monthly bulletin content'], '2026-12-bulletin.txt', { type: 'text/plain' }),
    );
    const up = await api.app.request(`${API_BASE}/check-rounds/${roundId}/bulletin`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pmo}` },
      body: bForm,
    });
    expect(up.status).toBe(200);

    const dl = await api.app.request(`${API_BASE}/check-rounds/${roundId}/bulletin/file`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${pmo}` },
    });
    expect(dl.status).toBe(200);
    expect(await dl.text()).toBe('monthly bulletin content');

    // 确认本月月报，确认后修改记录应被拒绝
    const confirmRes = await api.call(pmo, 'POST', `/check-rounds/${roundId}/confirm`, {
      note: '通报已发布',
    });
    expect(confirmRes.status).toBe(200);

    const editAfter = await api.call(pmo, 'PUT', `/check-records/${recId}`, {
      markUnsubmitted: true,
    });
    expect(editAfter.status).toBe(409);
  });

  test('initial acceptance test: unlimited retest rounds, confirm requires all pass', async () => {
    const list = await api.call(
      pmo,
      'GET',
      `/checks?projectSetId=${projectSetId}&checkKind=ACCEPTANCE_TEST`,
    );
    expect(list.status).toBe(200);
    const taskId = list.json.data.checks[0].id as string;

    // 首测
    const r1 = await api.call(pmo, 'POST', `/checks/${taskId}/rounds`, {});
    expect(r1.status).toBe(200);
    expect(r1.json.data.seq).toBe(1);

    const d1 = await api.call(pmo, 'GET', `/checks/${taskId}`);
    const recP1 = d1.json.data.rounds[0].records.find((r: any) => r.projectId === projInitiatedId);
    expect(recP1).toBeTruthy();

    // 首测静态通过、动态未通过 -> 不能确认初验测试
    await api.call(pmo, 'PUT', `/check-records/${recP1.id}`, {
      results: { STATIC_TEST: '通过', DYNAMIC_TEST: '未通过' },
    });
    const badConfirm = await api.call(
      pmo,
      'POST',
      `/checks/${taskId}/projects/${projInitiatedId}/confirm`,
      {},
    );
    expect(badConfirm.status).toBe(409);

    // 复测（第 2 轮）-> 静/动态全通过 -> 可确认
    const r2 = await api.call(pmo, 'POST', `/checks/${taskId}/rounds`, {});
    expect(r2.status).toBe(200);
    expect(r2.json.data.seq).toBe(2);

    const d2 = await api.call(pmo, 'GET', `/checks/${taskId}`);
    const recP1R2 = d2.json.data.rounds[1].records.find(
      (r: any) => r.projectId === projInitiatedId,
    );
    await api.call(pmo, 'PUT', `/check-records/${recP1R2.id}`, {
      results: { STATIC_TEST: '通过', DYNAMIC_TEST: '通过' },
    });

    const okConfirm = await api.call(
      pmo,
      'POST',
      `/checks/${taskId}/projects/${projInitiatedId}/confirm`,
      { note: '复测全部通过' },
    );
    expect(okConfirm.status).toBe(200);
    expect(okConfirm.json.data.confirmation.result).toBe('PASSED');
  });

  test('outcome check, income audit, and project check summary for objective data reference', async () => {
    const outList = await api.call(
      pmo,
      'GET',
      `/checks?projectSetId=${projectSetId}&checkKind=OUTCOME`,
    );
    const outTaskId = outList.json.data.checks[0].id as string;

    const r1 = await api.call(pmo, 'POST', `/checks/${outTaskId}/rounds`, {});
    expect(r1.status).toBe(200);
    const d1 = await api.call(pmo, 'GET', `/checks/${outTaskId}`);
    const rec = d1.json.data.rounds[0].records.find((r: any) => r.projectId === projInitiatedId);

    const saved = await api.call(pmo, 'PUT', `/check-records/${rec.id}`, {
      outcomeEntries: [
        { category: '发明专利', agreedCount: 6, completedCount: 5 },
        { category: '软件著作权', agreedCount: 2, completedCount: 2 },
      ],
    });
    expect(saved.status).toBe(200);

    const outConf = await api.call(
      pmo,
      'POST',
      `/checks/${outTaskId}/projects/${projInitiatedId}/confirm`,
      { note: '核对完毕' },
    );
    expect(outConf.status).toBe(200);

    // 收入稽核：先登记未达到约定，再更正为达到约定
    const incList = await api.call(
      pmo,
      'GET',
      `/checks?projectSetId=${projectSetId}&checkKind=INCOME_AUDIT`,
    );
    const incTaskId = incList.json.data.checks[0].id as string;

    const c1 = await api.call(
      pmo,
      'POST',
      `/checks/${incTaskId}/projects/${projInitiatedId}/confirm`,
      {
        result: 'NOT_MET',
        note: '初审未达标',
      },
    );
    expect(c1.status).toBe(200);
    const c2 = await api.call(
      pmo,
      'POST',
      `/checks/${incTaskId}/projects/${projInitiatedId}/confirm`,
      {
        result: 'MET',
        supersedesId: c1.json.data.confirmation.id,
        note: '补充合同后达标',
      },
    );
    expect(c2.status).toBe(200);

    // 查询单项目检查汇总（客观数据参考接口）
    const summary = await api.call(pmo, 'GET', `/projects/${projInitiatedId}/checks/summary`);
    expect(summary.status).toBe(200);
    expect(summary.json.data.initialTest.currentResult).toBe('PASSED');
    expect(summary.json.data.initialTest.confirmation.result).toBe('PASSED');
    expect(summary.json.data.outcomeCheck.entries).toHaveLength(2);
    expect(summary.json.data.incomeAudit.confirmation.result).toBe('MET');
    expect(summary.json.data.monthlyChecks).toHaveLength(1);
  });
});
