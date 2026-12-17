import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import ExcelJS from 'exceljs';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { createApiApp } from '../src/app.ts';

interface ApiEnvelope<T = any> {
  code: string;
  message: string;
  data: T;
  traceId: string;
}

async function loginAs(
  app: ReturnType<typeof createApiApp>,
  username: string,
  password: string,
): Promise<{ token: string; user: any }> {
  const res = await app.request('http://localhost:3000/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (res.status !== 200) {
    throw new Error(`Login failed for ${username}: ${res.status} ${await res.text()}`);
  }
  const json = (await res.json()) as ApiEnvelope<{ sessionToken: string; user: any }>;
  return { token: json.data.sessionToken, user: json.data.user };
}

async function reqJson<T = any>(
  app: ReturnType<typeof createApiApp>,
  token: string,
  method: string,
  apiPath: string,
  body?: unknown,
): Promise<{ status: number; json: ApiEnvelope<T> }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await app.request(`http://localhost:3000/api/v1${apiPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json()) as ApiEnvelope<T>;
  return { status: res.status, json };
}

/** v7.3：开评前须由业务管理员确认评审当前的评分模型 */
async function confirmReviewRubric(
  app: ReturnType<typeof createApiApp>,
  token: string,
  reviewId: string,
) {
  await takeRubricLock(app, token, reviewId);
  const res = await reqJson<any>(app, token, 'POST', `/reviews/${reviewId}/rubric/confirm`);
  expect(res.status).toBe(200);
  expect(res.json.data.confirmation.current).toBe(true);
  return res.json.data;
}

/** v7.4：业务管理员打开评审的评分模型即取得修改锁；修改、导入、确认都要先持有 */
async function takeRubricLock(
  app: ReturnType<typeof createApiApp>,
  token: string,
  reviewId: string,
) {
  const res = await reqJson<any>(app, token, 'POST', `/reviews/${reviewId}/rubric/lock`);
  expect(res.status).toBe(200);
  return res.json.data;
}

/** v7.3：Excel 只能导入到评审里，生成新的评分模型（版本 1，归该评审修改） */
async function importReviewExcel(
  app: ReturnType<typeof createApiApp>,
  token: string,
  reviewId: string,
  name: string,
  file: Buffer,
  fileName: string,
) {
  await takeRubricLock(app, token, reviewId);
  const form = new FormData();
  form.set('name', name);
  form.set('file', new File([file], fileName));
  return app.request(`http://localhost:3000/api/v1/reviews/${reviewId}/rubric/import-excel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
}

/** v6 P4.4：评审项的专家来自任务。按给定专家生成预案并原样确认。 */
async function dispatchReview(
  app: ReturnType<typeof createApiApp>,
  token: string,
  reviewId: string,
  candidateUserIds: string[],
  expertsPerProject: number,
) {
  const preview = await reqJson<any>(app, token, 'POST', '/tasks/dispatch/preview', {
    sourceRef: { type: 'REVIEW', id: reviewId },
    candidateUserIds,
    params: { expertsPerProject, maxProjectsPerExpert: null },
  });
  expect(preview.status).toBe(200);
  expect(preview.json.data.unfilledProjectIds).toEqual([]);
  const plan = preview.json.data;
  const confirm = await reqJson<any>(app, token, 'POST', '/tasks/dispatch/confirm', {
    plan: {
      sourceRef: plan.sourceRef,
      params: plan.params,
      projectIds: plan.projectIds,
      tasks: plan.tasks.map((t: any) => ({
        assigneeUserId: t.assigneeUserId,
        projectIds: t.projectIds,
      })),
    },
  });
  expect(confirm.status).toBe(200);
  return confirm.json.data;
}

async function buildHybridRubricWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('架构设计评审表');

  ws.addRow(['评估维度', '评估项', '分值/权重', '评审细则与门槛说明', '备注']);
  ws.addRow([
    '一、技术方案与架构',
    '核心架构解耦与扩展性',
    '40分',
    '权重 40%，按 10分制 打分并折算；关注模块隔离。',
    '',
  ]);
  ws.addRow([
    '一、技术方案与架构',
    '部署与运维高可用设计',
    '40分',
    '满分 40 分，具备故障自动切换方案。',
    '',
  ]);
  // Merged dimension cell (A2:A3)
  ws.mergeCells('A2:A3');

  const row4 = ws.addRow([
    '二、红线与性能阈值',
    '高危安全漏洞与密钥明文检查',
    '红线',
    '必须全票通过，不允许存在任何高危风险。',
    '',
  ]);
  // Add cell comment/note indicating 一票否决
  row4.getCell(4).note = '一票否决：任意专家判不通过即本轮评审直接不通过。';

  ws.addRow([
    '二、红线与性能阈值',
    '核心链路自动化覆盖率',
    '阈值',
    '单元测试与集成测试覆盖率 >= 85%',
    '',
  ]);

  ws.addRow([
    '二、红线与性能阈值',
    '主要技术风险与整改建议',
    '文本',
    '请专家填写重点风险建议意见',
    '',
  ]);

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}

describe('P2 v5.3 Full Integration (Users/Roles/Experts/Models + Excel Compile + Branching Execution)', () => {
  let tmpDir: string;
  let prevBackup: string | undefined;
  let repos: RepositoryContext;
  let app: ReturnType<typeof createApiApp>;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-v5-int-'));
    prevBackup = process.env.BACKUP_DIR;
    process.env.BACKUP_DIR = path.join(tmpDir, 'backups');

    repos = await createRepositoryContext({
      driver: 'sqlite',
      dbPath: path.join(tmpDir, 'v5.sqlite'),
    });
    app = createApiApp(repos);
  });

  afterAll(async () => {
    await repos.maintenance.close();
    if (prevBackup === undefined) delete process.env.BACKUP_DIR;
    else process.env.BACKUP_DIR = prevBackup;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('1. User CRUD, xlsx import, Roles overview, Expert Pool, Disable & Password Reset session kick', async () => {
    const { token: adminToken } = await loginAs(app, 'admin', 'Foliover@2026');
    const { token: pmoToken } = await loginAs(app, 'pmo', 'Foliover@2026');

    // Roles overview returns built-in roles with user counts & scoreBlind metadata
    const rolesRes = await reqJson<any[]>(app, adminToken, 'GET', '/admin/roles');
    expect(rolesRes.status).toBe(200);
    const sysRole = rolesRes.json.data.find((r) => r.role === 'SYS_ADMIN');
    expect(sysRole.scoreBlind).toBe(true);
    expect(sysRole.userCount).toBeGreaterThanOrEqual(1);

    // Create a new user via POST /admin/users
    const createRes = await reqJson<any>(app, adminToken, 'POST', '/admin/users', {
      username: 'new_exp_fin',
      displayName: '孙建军（新晋金融专家）',
      empNo: 'E3001',
      deptCode: 'DEPT_ARCH',
      industryCode: 'IND_FIN',
      platformRole: 'USER',
      isExpert: false,
      initPassword: 'InitPass@2026',
    });
    expect(createRes.status).toBe(200);
    const newUserId = createRes.json.data.id;
    expect(createRes.json.data.mustChangePwd).toBe(true);

    // Log in as new user -> mustChangePwd enforces password change
    const { token: newUserToken } = await loginAs(app, 'new_exp_fin', 'InitPass@2026');
    const blockedBeforePwdChange = await reqJson(app, newUserToken, 'GET', '/projects');
    expect(blockedBeforePwdChange.status).toBe(403);
    expect(blockedBeforePwdChange.json.code).toBe('MUST_CHANGE_PASSWORD');

    const chPwd = await reqJson(app, newUserToken, 'POST', '/auth/change-password', {
      oldPassword: 'InitPass@2026',
      newPassword: 'ChangedPass@2026',
    });
    expect(chPwd.status).toBe(200);
    const afterPwdChange = await reqJson(app, newUserToken, 'GET', '/projects');
    expect(afterPwdChange.status).toBe(200);

    // PMO grants expert qualification via PUT /experts/:userId
    const grantExp = await reqJson<any>(app, pmoToken, 'PUT', `/experts/${newUserId}`, {
      isExpert: true,
    });
    expect(grantExp.status).toBe(200);
    expect(grantExp.json.data.isExpert).toBe(true);

    // GET /experts lists qualified experts filtered by industryCode
    const expPoolRes = await reqJson<any[]>(app, pmoToken, 'GET', '/experts?industryCode=IND_FIN');
    expect(expPoolRes.status).toBe(200);
    expect(expPoolRes.json.data.some((e) => e.userId === newUserId)).toBe(true);

    // .xlsx bulk import via POST /admin/users/import（.csv 已不再支持）
    const usersWb = new ExcelJS.Workbook();
    const usersWs = usersWb.addWorksheet('人员');
    usersWs.addRow([
      'username',
      'displayName',
      'empNo',
      'deptCode',
      'industryCode',
      'platformRole',
      'isExpert',
      'initPassword',
    ]);
    // 姓名里带逗号与引号：原来的 CSV 按逗号切分会读错，xlsx 没有这个问题
    usersWs.addRow([
      'xlsx_user_01',
      '吴敏敏, "小吴"',
      'E3010',
      'DEPT_QA',
      'IND_ENERGY',
      'USER',
      'true',
      'XlsxPass@2026',
    ]);
    usersWs.addRow([
      'new_exp_fin',
      '重复账号',
      'E3011',
      'DEPT_QA',
      'IND_FIN',
      'USER',
      'false',
      'XlsxPass@2026',
    ]);
    const usersXlsx = Buffer.from(await usersWb.xlsx.writeBuffer());
    const importForm = new FormData();
    importForm.set('file', new File([usersXlsx], 'users.xlsx'));
    const importHttpRes = await app.request('http://localhost:3000/api/v1/admin/users/import', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: importForm,
    });
    expect(importHttpRes.status).toBe(200);
    const importJson = (await importHttpRes.json()) as ApiEnvelope<{
      imported: number;
      failedRows: any[];
    }>;
    expect(importJson.data.imported).toBe(1);
    expect(importJson.data.failedRows.length).toBe(1);
    const importedUsers = await reqJson<{ items: any[] }>(
      app,
      adminToken,
      'GET',
      '/admin/users?keyword=xlsx_user_01',
    );
    expect(importedUsers.json.data.items[0]?.displayName).toBe('吴敏敏, "小吴"');

    // .csv 被拒绝
    const csvForm = new FormData();
    csvForm.set('file', new File([Buffer.from('username\nx', 'utf8')], 'users.csv'));
    const csvRes = await app.request('http://localhost:3000/api/v1/admin/users/import', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: csvForm,
    });
    expect(csvRes.status).toBe(400);

    // Reset password kicks active sessions & re-arms mustChangePwd
    const resetRes = await reqJson(
      app,
      adminToken,
      'POST',
      `/admin/users/${newUserId}/reset-password`,
      {
        newPassword: 'ResetPass@2026',
      },
    );
    expect(resetRes.status).toBe(200);
    const kickedCheck = await reqJson(app, newUserToken, 'GET', '/auth/me');
    expect(kickedCheck.status).toBe(401);

    // Disable user also kicks sessions
    const { token: reloginToken } = await loginAs(app, 'new_exp_fin', 'ResetPass@2026');
    const disableRes = await reqJson(app, adminToken, 'PATCH', `/admin/users/${newUserId}`, {
      status: 'DISABLED',
    });
    expect(disableRes.status).toBe(200);
    const disabledCheck = await reqJson(app, reloginToken, 'GET', '/auth/me');
    expect(disabledCheck.status).toBe(401);
  });

  test('2. AI Model Config, Route Hot-Switch, Excel Import into a Review (AI + Degraded Fallback), Simulation & Confirm', async () => {
    const { token: adminToken } = await loginAs(app, 'admin', 'Foliover@2026');
    const { token: pmoToken } = await loginAs(app, 'pmo', 'Foliover@2026');

    // Upload real Excel workbook with merged cells, cell note (veto), threshold %, weight & text item
    const excelBuffer = await buildHybridRubricWorkbook();
    const xlReview = await reqJson<any>(app, pmoToken, 'POST', '/reviews', {
      title: 'Excel 导入评分模型测试',
      kindCode: 'INIT_REVIEW',
    });
    expect(xlReview.status).toBe(200);
    const xlReviewId = xlReview.json.data.review.id as string;

    const compileRes1 = await importReviewExcel(
      app,
      pmoToken,
      xlReviewId,
      '架构混合评审 Excel 编译测试',
      excelBuffer,
      'architecture_hybrid.xlsx',
    );
    expect(compileRes1.status).toBe(200);
    const c1Json = (await compileRes1.json()) as ApiEnvelope<{
      rubric: any;
      aiInferences: Array<{ itemId: string; inferredType: string; inferredRule: string }>;
      degraded: boolean;
      traceRecordId: string | null;
    }>;
    expect(c1Json.data.degraded).toBe(false);
    expect(c1Json.data.traceRecordId).toBeTruthy();
    const compiledRubric = c1Json.data.rubric;
    expect(compiledRubric.schemaJson.schemaVersion).toBe('3.0');
    expect(compiledRubric.schemaJson.verdictRule).not.toHaveProperty('evaluationMode');
    // 导入生成新模型的版本 1，编辑中，评审选用并归评审修改，尚未确认
    expect(compiledRubric.version).toBe(1);
    expect(compiledRubric.completedAt).toBeNull();
    expect(compiledRubric.sourceType).toBe('EXCEL_AI_COMPILED');
    const xlState = await reqJson<any>(app, pmoToken, 'GET', `/reviews/${xlReviewId}/rubric`);
    expect(xlState.json.data.rubric.id).toBe(compiledRubric.id);
    expect(xlState.json.data.owned).toBe(true);
    expect(xlState.json.data.confirmation.current).toBe(false);

    const flatItems = compiledRubric.schemaJson.dimensions.flatMap((d: any) => d.items);
    // 原「否决」伴随项 → 主观通过项
    expect(flatItems.some((it: any) => it.scoring.method === 'EXPERT_PASS')).toBe(true);
    // 原百分比阈值行 → 客观「完成率达标」通过项（v7.2 按应完成 / 已完成个数录入）
    expect(
      flatItems.some(
        (it: any) =>
          it.scoring.method === 'OBJECTIVE' &&
          it.scoring.kind === 'PASS_FAIL' &&
          !('template' in it.scoring) &&
          it.scoring.formula === '完成率 >= 85',
      ),
    ).toBe(true);
    expect(flatItems.some((it: any) => it.scoring.method === 'EXPERT_COMMENT')).toBe(true);
    expect(c1Json.data.aiInferences.length).toBeGreaterThanOrEqual(4);

    // Deterministic verdict simulation on compiled rubric
    const simRes = await reqJson<{ results: Array<{ name: string; result: { passed: boolean } }> }>(
      app,
      pmoToken,
      'POST',
      `/rubrics/${compiledRubric.id}/simulate`,
      {},
    );
    expect(simRes.status).toBe(200);
    expect(simRes.json.data.results.length).toBeGreaterThanOrEqual(3);

    // v7.3：没有发布；业务管理员在评审里确认。确认后版本仍是编辑中，开评时才完成，
    // 所以其他评审还不能选用
    await confirmReviewRubric(app, pmoToken, xlReviewId);
    const notYet = await reqJson<any>(app, pmoToken, 'POST', '/reviews', {
      title: '选用编辑中的版本',
      kindCode: 'INIT_REVIEW',
      rubricId: compiledRubric.id,
    });
    expect(notYet.status).toBe(422);
    expect(notYet.json.code).toBe('RUBRIC_NOT_COMPLETED');

    // SYS_ADMIN disables the only model -> Excel compile gracefully degrades (degraded: true)
    const modelsRes = await reqJson<any[]>(app, adminToken, 'GET', '/admin/models');
    expect(modelsRes.status).toBe(200);
    expect(modelsRes.json.data).toHaveLength(1);
    const seedModelId = modelsRes.json.data[0].id;
    expect(modelsRes.json.data[0].priority).toBe(1);
    const disableRes = await reqJson(app, adminToken, 'PATCH', `/admin/models/${seedModelId}`, {
      isActive: false,
    });
    expect(disableRes.status).toBe(200);

    const compileRes2 = await importReviewExcel(
      app,
      pmoToken,
      xlReviewId,
      '降级兜底编译测试',
      excelBuffer,
      'degraded_test.xlsx',
    );
    expect(compileRes2.status).toBe(200);
    const c2Json = (await compileRes2.json()) as ApiEnvelope<{ degraded: boolean; rubric: any }>;
    expect(c2Json.data.degraded).toBe(true);
    expect(c2Json.data.rubric.schemaJson.schemaVersion).toBe('3.0');
    // 再次导入：评审改指新模型，须重新确认；之前导入、别处没用过的版本被删除
    const reImported = await reqJson<any>(app, pmoToken, 'GET', `/reviews/${xlReviewId}/rubric`);
    expect(reImported.json.data.rubric.id).toBe(c2Json.data.rubric.id);
    expect(reImported.json.data.confirmation.current).toBe(false);
    expect((await reqJson(app, pmoToken, 'GET', `/rubrics/${compiledRubric.id}`)).status).toBe(404);

    // Re-enable the seed model, then add models: new ones go to the end of the priority list
    await reqJson(app, adminToken, 'PATCH', `/admin/models/${seedModelId}`, { isActive: true });

    const newModel = await reqJson<any>(app, adminToken, 'POST', '/admin/models', {
      displayName: 'Mock Test Endpoint',
      baseUrl: 'mock://copilot-test',
      apiKey: 'sk-test-secret-12345',
      modelName: 'foliover-mock-v2',
    });
    expect(newModel.status).toBe(200);
    expect(newModel.json.data.apiKeyMask).not.toContain('secret-12345');
    expect(newModel.json.data.priority).toBe(2);

    const probeRes = await reqJson<{ status: string; diagnosticMessage: string }>(
      app,
      adminToken,
      'POST',
      `/admin/models/${newModel.json.data.id}/test`,
      {},
    );
    expect(probeRes.status).toBe(200);
    expect(probeRes.json.data.status).toBe('OK');
    expect(probeRes.json.data.diagnosticMessage).toBeTruthy();

    // An unreachable model placed first: the run falls through to the next model in order
    const deadModel = await reqJson<any>(app, adminToken, 'POST', '/admin/models', {
      displayName: 'Unreachable Primary',
      baseUrl: 'http://127.0.0.1:9/v1',
      apiKey: 'sk-dead-endpoint-0000',
      modelName: 'nowhere',
      timeoutMs: 2000,
    });
    expect(deadModel.status).toBe(200);
    const reorderRes = await reqJson<any[]>(app, adminToken, 'PUT', '/admin/models/order', {
      orderedIds: [deadModel.json.data.id, seedModelId, newModel.json.data.id],
    });
    expect(reorderRes.status).toBe(200);
    expect(reorderRes.json.data.map((m: any) => m.id)).toEqual([
      deadModel.json.data.id,
      seedModelId,
      newModel.json.data.id,
    ]);
    expect(reorderRes.json.data.map((m: any) => m.priority)).toEqual([1, 2, 3]);

    const badOrder = await reqJson(app, adminToken, 'PUT', '/admin/models/order', {
      orderedIds: [seedModelId],
    });
    expect(badOrder.status).toBe(400);

    const compileRes3 = await importReviewExcel(
      app,
      pmoToken,
      xlReviewId,
      '主模型失效切换备用',
      excelBuffer,
      'fallback_test.xlsx',
    );
    expect(compileRes3.status).toBe(200);
    const c3Json = (await compileRes3.json()) as ApiEnvelope<{ degraded: boolean }>;
    expect(c3Json.data.degraded).toBe(false);

    // Deleting the primary closes the gap: the next model becomes priority 1
    const delRes = await reqJson(
      app,
      adminToken,
      'DELETE',
      `/admin/models/${deadModel.json.data.id}`,
    );
    expect(delRes.status).toBe(200);
    const afterDelete = await reqJson<any[]>(app, adminToken, 'GET', '/admin/models');
    expect(afterDelete.json.data.map((m: any) => [m.id, m.priority])).toEqual([
      [seedModelId, 1],
      [newModel.json.data.id, 2],
    ]);
  });

  test('3. Ordered Stages, Skeleton Activities, Branching Executions, Return/Replace, Complete, Revoke, Export & Blindness', async () => {
    const { token: adminToken } = await loginAs(app, 'admin', 'Foliover@2026');
    const { token: pmoToken } = await loginAs(app, 'pmo', 'Foliover@2026');
    const { token: expFinToken, user: expFin } = await loginAs(app, 'zhang_arch', 'Foliover@2026');
    const { user: expEng } = await loginAs(app, 'li_sec', 'Foliover@2026');
    const { token: expGovToken, user: expGov } = await loginAs(app, 'wang_qa', 'Foliover@2026');
    const { user: expMfg } = await loginAs(app, 'zhao_mfg', 'Foliover@2026');

    // List ordered stages and perform safe update (append 1 optional stage)
    const stagesRes = await reqJson<{ revision: number; stages: any[] }>(
      app,
      pmoToken,
      'GET',
      '/stages',
    );
    expect(stagesRes.status).toBe(200);
    const updatedStagesRes = await reqJson<{ revision: number; stages: any[] }>(
      app,
      pmoToken,
      'PUT',
      '/stages',
      {
        stages: [
          ...stagesRes.json.data.stages.map((s) => ({
            stageCode: s.stageCode,
            name: s.name,
            sortOrder: s.sortOrder,
            isActive: s.isActive,
          })),
          { stageCode: 'POST_AUDIT', name: '后评价', sortOrder: 6, isActive: true },
        ],
      },
    );
    expect(updatedStagesRes.status).toBe(200);
    expect(updatedStagesRes.json.data.stages.length).toBe(6);

    // Create a manufacturing project (industry IND_MFG)
    const projRes = await reqJson<any>(app, pmoToken, 'POST', '/projects', {
      projectCode: 'PRJ-V5-INT-01',
      name: '全链路分支评审验证项目',
      deptCode: 'DEPT_RD',
      industryCode: 'IND_MFG',
      visibilityScope: 'PUBLIC_INTERNAL',
    });
    expect(projRes.status).toBe(200);
    const projectId = projRes.json.data.id;

    // v7.3：种子里混合评分模型的完成版本（目录按模型分组，每个模型列出各版本）
    const rubricsRes = await reqJson<{ items: any[] }>(
      app,
      pmoToken,
      'GET',
      '/rubrics?keyword=RUBRIC_DESIGN_HYBRID',
    );
    const hybridModel = rubricsRes.json.data.items.find((m) => m.code === 'RUBRIC_DESIGN_HYBRID');
    const hybridRubric = hybridModel?.versions.find((v: any) => v.completed);
    expect(hybridRubric).toBeTruthy();

    // v6：评审项只能经评审创建，项目下单独新建评审活动被拒绝
    const oldEntry = await reqJson<any>(
      app,
      pmoToken,
      'POST',
      `/projects/${projectId}/activities`,
      {
        title: '旧入口评审',
        stageCode: 'INITIATION',
        activityType: 'REVIEW',
      },
    );
    expect(oldEntry.status).toBe(400);

    // v7.4：再评规则来自所选评分模型版本（种子混合模型：最多 3 次，封顶 100/90/85）
    // Review A (INITIATION) with this one project; the item carries offline materials (isOnline: false)
    const reviewARes = await reqJson<any>(app, pmoToken, 'POST', '/reviews', {
      title: 'A 阶段架构设计评审',
      kindCode: 'INIT_REVIEW',
      rubricId: hybridRubric.id,
      projectIds: [projectId],
    });
    expect(reviewARes.status).toBe(200);
    await confirmReviewRubric(app, pmoToken, reviewARes.json.data.review.id);
    const actAId = reviewARes.json.data.items[0].activity.id;
    const matsA = await reqJson<any>(app, pmoToken, 'PATCH', `/activities/${actAId}`, {
      materials: [
        {
          id: 'mat_offline_1',
          title: '纸质版技术方案合订本',
          description: '线下面对面发给评审专家，见档案柜 #402',
          isOnline: false,
        },
      ],
    });
    expect(matsA.status).toBe(200);

    // Review B (DESIGN); its item depends on review item A (soft dependency)
    const reviewBRes = await reqJson<any>(app, pmoToken, 'POST', '/reviews', {
      title: 'B 阶段研发准出评审',
      kindCode: 'DESIGN_REVIEW',
      rubricId: hybridRubric.id,
      projectIds: [projectId],
    });
    expect(reviewBRes.status).toBe(200);
    await confirmReviewRubric(app, pmoToken, reviewBRes.json.data.review.id);
    const actBId = reviewBRes.json.data.items[0].activity.id;
    await dispatchReview(app, pmoToken, reviewBRes.json.data.review.id, [expFin.id], 1);
    const depB = await reqJson<any>(app, pmoToken, 'PATCH', `/activities/${actBId}`, {
      dependsOnActivityId: actAId,
    });
    expect(depB.status).toBe(200);

    // Attempting to start execution on Activity B before A passes fails with 409 DEPENDENCY_NOT_SATISFIED
    const blockedStartB = await reqJson(app, pmoToken, 'POST', `/activities/${actBId}/executions`, {
      startImmediately: true,
    });
    expect(blockedStartB.status).toBe(409);
    expect(blockedStartB.json.code).toBe('DEPENDENCY_NOT_SATISFIED');

    // Preparing Execution #1 on Activity A; experts come from the review's tasks
    const exec1Prep = await reqJson<{ execution: any }>(
      app,
      pmoToken,
      'POST',
      `/activities/${actAId}/executions`,
      {
        startImmediately: false,
      },
    );
    expect(exec1Prep.status).toBe(200);
    const exec1Id = exec1Prep.json.data.execution.id;
    expect(exec1Prep.json.data.execution.lifecycleStatus).toBe('PREPARING');

    // Manual expert lists are rejected; starting without a dispatched task is not ready yet
    const manual = await reqJson(app, pmoToken, 'PATCH', `/executions/${exec1Id}`, {
      expertUserIds: [expFin.id],
    });
    expect(manual.status).toBe(400);
    const notReady = await reqJson(app, pmoToken, 'POST', `/executions/${exec1Id}/start`, {});
    expect(notReady.status).toBe(409);
    expect(notReady.json.code).toBe('EXECUTION_NOT_READY');

    // A dispatch plan that puts zhao_mfg (same industry IND_MFG) on the project is refused
    const reviewAId = reviewARes.json.data.review.id;
    const avoidanceErr = await reqJson(app, pmoToken, 'POST', '/tasks/dispatch/confirm', {
      plan: {
        sourceRef: { type: 'REVIEW', id: reviewAId },
        params: { expertsPerProject: 2, maxProjectsPerExpert: null },
        projectIds: [projectId],
        tasks: [
          { assigneeUserId: expMfg.id, projectIds: [projectId] },
          { assigneeUserId: expFin.id, projectIds: [projectId] },
        ],
      },
    });
    expect(avoidanceErr.status).toBe(409);
    expect(avoidanceErr.json.code).toBe('AVOIDANCE_CONFLICT');

    // Dispatch non-conflicting experts (expFin, expEng); the preparing execution picks them up at start
    await dispatchReview(app, pmoToken, reviewAId, [expFin.id, expEng.id, expMfg.id], 2);

    const start1 = await reqJson<any>(app, pmoToken, 'POST', `/executions/${exec1Id}/start`, {});
    expect(start1.status).toBe(200);
    expect(start1.json.data.lifecycleStatus).toBe('SCORING');

    // Blindness check during SCORING: PMO gets 403 SCORING_IN_PROGRESS on /result; /progress has NO scores
    const pmoBlockedRes = await reqJson(app, pmoToken, 'GET', `/executions/${exec1Id}/result`);
    expect(pmoBlockedRes.status).toBe(403);
    expect(pmoBlockedRes.json.code).toBe('SCORING_IN_PROGRESS');

    const progressRes = await reqJson<{ experts: any[] }>(
      app,
      pmoToken,
      'GET',
      `/executions/${exec1Id}/progress`,
    );
    expect(progressRes.status).toBe(200);
    expect(JSON.stringify(progressRes.json.data)).not.toContain('computedTotalScore');

    // expFin submits a failing pass item (sec_veto_01 = false), while the numerical score is high (92)
    const expFinSubmit = await reqJson<any>(
      app,
      expFinToken,
      'POST',
      `/executions/${exec1Id}/submissions/me/submit`,
      {
        overallComment: '存在高危未授权接口，安全项不通过。',
        items: [
          { itemId: 'arch_01', score: 28, comment: '' },
          { itemId: 'data_01', score: 28, comment: '' },
          { itemId: 'sec_veto_01', passed: false, comment: '接口 /debug/dump 未鉴权' },
          { itemId: 'del_score_01', score: 36, comment: '' },
          { itemId: 'design_risk_text', comment: '必须立即移除未鉴权调试接口。' },
        ],
      },
    );
    expect(expFinSubmit.status).toBe(200);

    // An expert who has already submitted cannot be replaced
    const replaceSubmitted = await reqJson(
      app,
      pmoToken,
      'POST',
      `/executions/${exec1Id}/experts/${expFin.id}/replace`,
      { newUserId: expGov.id, reason: '尝试替换已提交的专家' },
    );
    expect(replaceSubmitted.status).toBe(409);

    // Replace unsubmitted expEng with expGov
    const replaceRes = await reqJson(
      app,
      pmoToken,
      'POST',
      `/executions/${exec1Id}/experts/${expEng.id}/replace`,
      {
        newUserId: expGov.id,
        reason: '李雪梅临时出差，替换为王海涛专家',
      },
    );
    expect(replaceRes.status).toBe(200);

    const govItems = (riskComment: string) => [
      { itemId: 'arch_01', score: 27, comment: '' },
      { itemId: 'data_01', score: 27, comment: '' },
      { itemId: 'sec_veto_01', passed: true, comment: '' },
      { itemId: 'del_score_01', score: 36, comment: '' },
      { itemId: 'design_risk_text', comment: riskComment },
    ];
    const expGovSubmit = await reqJson<any>(
      app,
      expGovToken,
      'POST',
      `/executions/${exec1Id}/submissions/me/submit`,
      { overallComment: '架构规范良好。', items: govItems('监控面板待完善。') },
    );
    expect(expGovSubmit.status).toBe(200);

    // Before finalize, an expert may resubmit; the new score overwrites the old one
    const reSubmitGov = await reqJson<any>(
      app,
      expGovToken,
      'POST',
      `/executions/${exec1Id}/submissions/me/submit`,
      { overallComment: '已补充整改时限要求。', items: govItems('需在上线前 7 天补全监控面板。') },
    );
    expect(reSubmitGov.status).toBe(200);
    expect(reSubmitGov.json.data.id).toBe(expGovSubmit.json.data.id);
    expect(reSubmitGov.json.data.overallComment).toBe('已补充整改时限要求。');

    // Complete Execution #1 -> HYBRID fails due to veto -> FAILED_RETRYABLE
    const comp1 = await reqJson<{ execution: any; overallScore: any; activityStatus: string }>(
      app,
      pmoToken,
      'POST',
      `/executions/${exec1Id}/complete`,
      {},
    );
    expect(comp1.status).toBe(200);
    expect(comp1.json.data.overallScore.failedPassItemIds).toContain('sec_veto_01');
    expect(comp1.json.data.overallScore.outcome).toBe('FAILED_RETRYABLE');
    expect(comp1.json.data.overallScore.expertCount).toBe(2);
    expect(comp1.json.data.execution.outcome).toBe('FAILED_RETRYABLE');
    expect(comp1.json.data.activityStatus).toBe('FAILED_RETRYABLE');

    // After finalize, resubmitting is refused
    const lateSubmit = await reqJson(
      app,
      expGovToken,
      'POST',
      `/executions/${exec1Id}/submissions/me/submit`,
      { overallComment: '补交', items: govItems('补交') },
    );
    expect(lateSubmit.status).toBe(409);

    // Create & start Execution #2 (branch child with depth 2, scoreCap = 90), then abort/revoke in SCORING!
    const exec2Res = await reqJson<{ execution: any }>(
      app,
      pmoToken,
      'POST',
      `/activities/${actAId}/executions`,
      {
        startImmediately: true,
      },
    );
    expect(exec2Res.status).toBe(200);
    const exec2Id = exec2Res.json.data.execution.id;
    expect(exec2Res.json.data.execution.parentExecutionId).toBe(exec1Id);
    expect(exec2Res.json.data.execution.depth).toBe(2);
    expect(exec2Res.json.data.execution.scoreCap).toBe(90);

    // Revoking non-leaf exec1 while exec2 is active must return 409 NOT_LEAF_EXECUTION
    const revokeNonLeaf = await reqJson(app, pmoToken, 'POST', `/executions/${exec1Id}/revoke`, {
      reason: '尝试撤回非末端节点',
    });
    expect(revokeNonLeaf.status).toBe(409);
    expect(revokeNonLeaf.json.code).toBe('NOT_LEAF_EXECUTION');

    // Abort & revoke leaf exec2 while in SCORING -> Activity returns to FAILED_RETRYABLE & depth resets on next child
    const abort2 = await reqJson<{ mode: string; projectedActivityState: any }>(
      app,
      pmoToken,
      'POST',
      `/executions/${exec2Id}/revoke`,
      { reason: '评审材料版本有误，作废重来' },
    );
    expect(abort2.status).toBe(200);
    expect(abort2.json.data.mode).toBe('ABORT_AND_REVOKE');
    expect(abort2.json.data.projectedActivityState.status).toBe('FAILED_RETRYABLE');

    // Create Execution #3 off active main-chain tail exec1 -> depth=2, sequenceNo=3, scoreCap=90!
    const exec3Res = await reqJson<{ execution: any }>(
      app,
      pmoToken,
      'POST',
      `/activities/${actAId}/executions`,
      {
        startImmediately: true,
      },
    );
    expect(exec3Res.status).toBe(200);
    const exec3Id = exec3Res.json.data.execution.id;
    expect(exec3Res.json.data.execution.parentExecutionId).toBe(exec1Id);
    expect(exec3Res.json.data.execution.depth).toBe(2);
    expect(exec3Res.json.data.execution.sequenceNo).toBe(3);

    // Both experts submit passing responses (raw ~95 -> capped at 90!)
    for (const tk of [expFinToken, expGovToken]) {
      const subRes = await reqJson(
        app,
        tk,
        'POST',
        `/executions/${exec3Id}/submissions/me/submit`,
        {
          overallComment: '问题已整改完成，同意通过。',
          items: [
            { itemId: 'arch_01', score: 29, comment: '' },
            { itemId: 'data_01', score: 28, comment: '' },
            { itemId: 'sec_veto_01', passed: true, comment: '' },
            { itemId: 'del_score_01', score: 38, comment: '' },
            { itemId: 'design_risk_text', comment: '持续跟踪压测告警即可。' },
          ],
        },
      );
      expect(subRes.status).toBe(200);
    }

    const comp3 = await reqJson<{ execution: any; overallScore: any; activityStatus: string }>(
      app,
      pmoToken,
      'POST',
      `/executions/${exec3Id}/complete`,
      {},
    );
    expect(comp3.status).toBe(200);
    expect(comp3.json.data.overallScore.subjectiveScore).toBe(95);
    expect(comp3.json.data.overallScore.totalScore).toBe(95);
    expect(comp3.json.data.overallScore.finalScore).toBe(90);
    expect(comp3.json.data.overallScore.capped).toBe(true);
    expect(comp3.json.data.execution.totalScore).toBe(95);
    expect(comp3.json.data.execution.finalScore).toBe(90);
    expect(comp3.json.data.execution.isCapped).toBe(true);
    expect(comp3.json.data.execution.outcome).toBe('PASSED');
    expect(comp3.json.data.activityStatus).toBe('PASSED');

    // SYS_ADMIN must be blocked from viewing result & exporting xlsx, and audit logs must mask scores!
    const adminResultForbidden = await reqJson(
      app,
      adminToken,
      'GET',
      `/executions/${exec3Id}/result`,
    );
    expect(adminResultForbidden.status).toBe(403);
    const adminExportForbidden = await reqJson(
      app,
      adminToken,
      'GET',
      `/executions/${exec3Id}/export`,
    );
    expect(adminExportForbidden.status).toBe(403);

    const auditRes = await reqJson<{ items: any[] }>(
      app,
      adminToken,
      'GET',
      `/admin/audit-logs?targetId=${exec3Id}`,
    );
    expect(auditRes.status).toBe(200);
    const compAudit = auditRes.json.data.items.find((a) => a.action === 'EXECUTION_COMPLETED');
    expect(compAudit).toBeTruthy();
    expect(compAudit.diffSnapshot.finalScore).toBe('[MASKED_FOR_SYS_ADMIN]');

    // PMO exports .xlsx workbook and verifies readable Excel content
    const exportHttp = await app.request(
      `http://localhost:3000/api/v1/executions/${exec3Id}/export`,
      {
        headers: { Authorization: `Bearer ${pmoToken}` },
      },
    );
    expect(exportHttp.status).toBe(200);
    expect(exportHttp.headers.get('content-type')).toContain('spreadsheetml');
    const xlsxBytes = Buffer.from(await exportHttp.arrayBuffer());
    const parsedWb = new ExcelJS.Workbook();
    await parsedWb.xlsx.load(xlsxBytes);
    expect(parsedWb.worksheets.length).toBeGreaterThanOrEqual(1);

    // Dependency satisfied: now Activity B can start!
    const startBRes = await reqJson(app, pmoToken, 'POST', `/activities/${actBId}/executions`, {
      startImmediately: true,
    });
    expect(startBRes.status).toBe(200);
  });

  test('4. Multi-Sheet Enterprise Excel Compile (Banner Header, Sheet Deduplication, Dual Score+Veto) & Copilot Natural-Language Rule Edits', async () => {
    const { token: pmoToken } = await loginAs(app, 'pmo', 'Foliover@2026');

    // Build a realistic 4-sheet enterprise workbook (definition + roster + duplicate template + scored instance)
    const wb = new ExcelJS.Workbook();

    const wsRef = wb.addWorksheet('专家打分参考依据');
    wsRef.addRow(['行业数字平台研发项目评分参考']);
    wsRef.mergeCells('A1:H1');
    wsRef.addRow([
      '序号',
      '评审类别',
      '评审项',
      '评审内容',
      '评分标准',
      '总分值',
      '数据来源',
      '备注',
    ]);
    wsRef.addRow([
      1,
      '成果输出',
      '专利数量',
      '项目产出专利',
      '按立项要求达成',
      '通过/完成率',
      '成果清单',
      '完成率不低于85%，未完成项由专家评估是否能够通过终验评审。',
    ]);
    wsRef.addRow([
      2,
      '成果输出',
      '软著发表',
      '软件著作权',
      '按立项要求达成',
      '通过/完成率',
      '成果清单',
      '',
    ]);
    wsRef.addRow([
      3,
      '成果输出',
      '其他成果',
      '其他约定义务',
      '按立项要求达成',
      '通过/完成率',
      '成果清单',
      '',
    ]);
    wsRef.mergeCells('B3:B5');
    wsRef.mergeCells('H3:H5');
    wsRef.addRow([
      4,
      '专家评审',
      '客户试运行',
      '客户试运行验证',
      '运行稳定得12-15分',
      15,
      '试运行报告',
      '未提供客户试运行报告，则终验结果为“不通过”',
    ]);
    wsRef.addRow([
      5,
      '专家评审',
      '关键技术指标',
      '核心架构与性能',
      '指标全部达成得30-35分',
      35,
      '测试报告',
      '',
    ]);
    wsRef.addRow([
      6,
      '专家评审',
      '市场价值',
      '商业化前景',
      '得15-20分，每达成1项加1分',
      25,
      '合同清单',
      '',
    ]);
    wsRef.addRow([
      7,
      '专家评审',
      '交付及运营推广',
      '交付与推广',
      '全面落地得20-25分',
      25,
      '运维手册',
      '',
    ]);
    wsRef.mergeCells('B6:B9');
    wsRef.addRow(['小计：', '', '', '', '', 100, '', '']);

    const wsRoster = wb.addWorksheet('专家信息');
    wsRoster.addRow(['2025年研发项目终验评审专家']);
    wsRoster.mergeCells('A1:D1');
    wsRoster.addRow(['序号', '专家', '单位', '邮箱']);
    wsRoster.addRow([1, '专家A', '架构部', 'a@example.com']);
    wsRoster.addRow([2, '专家B', '安全部', 'b@example.com']);

    const wsDup = wb.addWorksheet('评分细则');
    wsDup.addRow(['行业数字平台研发项目终验评审表']);
    wsDup.mergeCells('A1:F1');
    wsDup.addRow(['序号', '评审类别', '评审项', '评审标准', '评审结果', '备注']);
    wsDup.addRow([1, '成果输出', '专利数量', '按立项要求达成', '通过/完成率', '完成率不低于85%']);
    wsDup.addRow([2, '成果输出', '软著发表', '按立项要求达成', '通过/完成率', '']);
    wsDup.addRow([3, '成果输出', '其他成果', '按立项要求达成', '通过/完成率', '']);
    wsDup.addRow([
      4,
      '专家评审',
      '客户试运行',
      '运行稳定得12-15分',
      15,
      '未提供客户试运行报告，则终验结果为“不通过”',
    ]);
    wsDup.addRow([5, '专家评审', '关键技术指标', '指标全部达成得30-35分', 35, '']);
    wsDup.addRow([6, '专家评审', '市场价值', '得15-20分', 25, '']);
    wsDup.addRow([7, '专家评审', '交付及运营推广', '全面落地得20-25分', 25, '']);

    const wsInst = wb.addWorksheet('14.产数平台');
    wsInst.addRow(['产数平台验收评分表（第一次终验）']);
    wsInst.mergeCells('A1:I1');
    wsInst.addRow([
      '序号',
      '评分项',
      '评价内容',
      '分值',
      '项目目标',
      '完成值',
      '专家A',
      '专家B',
      '最终得分',
    ]);
    wsInst.addRow([
      1,
      '成果输出',
      { formula: '评分细则!C3', result: '专利数量' },
      '通过/完成率',
      2,
      2,
      '',
      '',
      '通过',
    ]);
    wsInst.addRow(['专家意见：建议通过。专家签字：张三 日期：2026年12月10日']);
    wsInst.mergeCells('A4:I4');

    const wbBuf = Buffer.from(await wb.xlsx.writeBuffer());
    const entReview = await reqJson<any>(app, pmoToken, 'POST', '/reviews', {
      title: '企业多表终验评审',
      kindCode: 'INIT_REVIEW',
    });
    expect(entReview.status).toBe(200);
    const reviewId = entReview.json.data.review.id as string;

    const compileRes = await importReviewExcel(
      app,
      pmoToken,
      reviewId,
      '企业多表终验评分模型',
      wbBuf,
      'enterprise_final_review.xlsx',
    );
    expect(compileRes.status).toBe(200);
    const compJson = (await compileRes.json()) as ApiEnvelope<{ rubric: any; warnings: string[] }>;
    const rubric = compJson.data.rubric;

    // Non-xlsx upload returns 400 VALIDATION_ERROR cleanly instead of 500
    const badRes = await importReviewExcel(
      app,
      pmoToken,
      reviewId,
      '不是 Excel',
      Buffer.from('not a workbook'),
      'notes.txt',
    );
    expect(badRes.status).toBe(400);

    // Exactly 2 dimensions, 0 roster items, 0 duplicated sheets, score sum = 100, companion veto item created
    expect(rubric.schemaJson.dimensions.length).toBe(2);
    expect(rubric.schemaJson.dimensions[0].title).toBe('成果输出');
    expect(rubric.schemaJson.dimensions[0].items.length).toBe(3);
    expect(
      rubric.schemaJson.dimensions[0].items.every(
        (it: any) => it.scoring.method === 'OBJECTIVE' && it.scoring.formula === '完成率 >= 85',
      ),
    ).toBe(true);

    const expertDim = rubric.schemaJson.dimensions[1];
    expect(expertDim.title).toBe('专家评审');
    expect(expertDim.maxScore).toBe(100);
    expect(expertDim.items.find((it: any) => it.title === '市场价值')?.scoring.maxScore).toBe(25);
    expect(
      expertDim.items.some(
        (it: any) => it.scoring.method === 'EXPERT_PASS' && it.title.includes('客户试运行'),
      ),
    ).toBe(true);
    expect(rubric.schemaJson.schemaVersion).toBe('3.0');

    // Helper for Copilot SSE chat + persist：助手只给方案，页面经 PUT 保存到评审
    let currentSchema = rubric.schemaJson;
    let currentSop = rubric.sopMarkdown;
    let lastSaved = rubric.schemaJson;
    await takeRubricLock(app, pmoToken, reviewId);
    const runCopilot = async (message: string) => {
      const sseRes = await app.request(
        `http://localhost:3000/api/v1/reviews/${reviewId}/rubric/copilot/chat`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${pmoToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message,
            currentSchemaJson: currentSchema,
            currentSopMarkdown: currentSop,
          }),
        },
      );
      expect(sseRes.status).toBe(200);
      const sseText = await sseRes.text();
      const doneBlock = sseText.split(/\n\n+/).find((b) => b.includes('event: done'));
      expect(doneBlock).toBeTruthy();
      const dataLine = doneBlock!.split('\n').find((l) => l.startsWith('data:'));
      const done = JSON.parse(dataLine!.slice(5).trim());
      expect(done.status).toBe('SUCCEEDED');
      currentSchema = done.schemaJson;
      currentSop = done.sopMarkdown;
      // 助手没有写入
      const untouched = await reqJson<any>(app, pmoToken, 'GET', `/rubrics/${rubric.id}`);
      expect(untouched.json.data.schemaJson).toEqual(lastSaved);
      const saveRes = await reqJson<any>(app, pmoToken, 'PUT', `/reviews/${reviewId}/rubric`, {
        schemaJson: currentSchema,
        sopMarkdown: currentSop,
      });
      expect(saveRes.status).toBe(200);
      // 导入的版本归本评审修改，原地保存，不再生成新版本
      expect(saveRes.json.data.rubricId).toBe(rubric.id);
      expect(saveRes.json.data.version).toBe(1);
      const saved = await reqJson<any>(app, pmoToken, 'GET', `/rubrics/${rubric.id}`);
      lastSaved = saved.json.data.schemaJson;
      return saved.json.data;
    };

    // Modify item scores, compare-item target, delete item, verdict/retry policy
    let updated = await runCopilot('把市场价值改为30分，交付及运营推广改为20分');
    expect(updated.schemaJson.dimensions[1].maxScore).toBe(100);
    expect(
      updated.schemaJson.dimensions[1].items.find((i: any) => i.title === '市场价值')?.scoring
        .maxScore,
    ).toBe(30);
    expect(
      updated.schemaJson.dimensions[1].items.find((i: any) => i.title === '交付及运营推广')?.scoring
        .maxScore,
    ).toBe(20);

    updated = await runCopilot('把成果输出的完成率阈值改为90%');
    expect(
      updated.schemaJson.dimensions[0].items.every(
        (i: any) => i.scoring.formula === '完成率 >= 90',
      ),
    ).toBe(true);

    updated = await runCopilot('删除其他成果');
    expect(updated.schemaJson.dimensions[0].items.length).toBe(2);

    updated = await runCopilot('合格线改为85分，最多允许3次评审，第二次封顶90分，第三次封顶85分');
    expect(updated.schemaJson.verdictRule.passScore).toBe(85);
    expect(updated.schemaJson.defaultRetryPolicy.maxAttempts).toBe(3);
    expect(updated.schemaJson.defaultRetryPolicy.attemptScoreCaps).toEqual([100, 90, 85]);

    // 持有修改锁的业务管理员确认当前内容
    const confirmed = await confirmReviewRubric(app, pmoToken, reviewId);
    expect(confirmed.rubric.schemaJson.defaultRetryPolicy.maxAttempts).toBe(3);
  });
});
