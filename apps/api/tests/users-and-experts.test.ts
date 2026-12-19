import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import ExcelJS from 'exceljs';
import {
  API_BASE,
  createApiHarness,
  type ApiEnvelope,
  type ApiHarness,
} from './support/api-harness.ts';
import { ARGON2_HEAVY_TIMEOUT_MS } from '../../../packages/infrastructure/tests/support/timeouts.ts';

// 本文件的用例多次登录、改密，Argon2id 每次约 0.2 秒，单独放宽超时
setDefaultTimeout(ARGON2_HEAVY_TIMEOUT_MS);

describe('users, roles and the expert pool', () => {
  let api: ApiHarness;

  beforeAll(async () => {
    api = await createApiHarness('users-and-experts');
  });

  afterAll(() => api.close());

  test('User CRUD, xlsx import, Roles overview, Expert Pool, Disable & Password Reset session kick', async () => {
    const { token: adminToken } = await api.loginSession('admin');
    const { token: pmoToken } = await api.loginSession('pmo');

    // Roles overview returns built-in roles with user counts & scoreBlind metadata
    const rolesRes = await api.call<any[]>(adminToken, 'GET', '/admin/roles');
    expect(rolesRes.status).toBe(200);
    const sysRole = rolesRes.json.data.find((r) => r.role === 'SYS_ADMIN');
    expect(sysRole.scoreBlind).toBe(true);
    expect(sysRole.userCount).toBeGreaterThanOrEqual(1);

    // Create a new user via POST /admin/users
    const createRes = await api.call<any>(adminToken, 'POST', '/admin/users', {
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
    const { token: newUserToken } = await api.loginSession('new_exp_fin', 'InitPass@2026');
    const blockedBeforePwdChange = await api.call(newUserToken, 'GET', '/projects');
    expect(blockedBeforePwdChange.status).toBe(403);
    expect(blockedBeforePwdChange.json.code).toBe('MUST_CHANGE_PASSWORD');

    const chPwd = await api.call(newUserToken, 'POST', '/auth/change-password', {
      oldPassword: 'InitPass@2026',
      newPassword: 'ChangedPass@2026',
    });
    expect(chPwd.status).toBe(200);
    const afterPwdChange = await api.call(newUserToken, 'GET', '/projects');
    expect(afterPwdChange.status).toBe(200);

    // PMO grants expert qualification via PUT /experts/:userId
    const grantExp = await api.call<any>(pmoToken, 'PUT', `/experts/${newUserId}`, {
      isExpert: true,
    });
    expect(grantExp.status).toBe(200);
    expect(grantExp.json.data.isExpert).toBe(true);

    // GET /experts lists qualified experts filtered by industryCode
    const expPoolRes = await api.call<any[]>(pmoToken, 'GET', '/experts?industryCode=IND_FIN');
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
    // 与上一行同一个初始口令：同一次导入只算一次哈希，两人都应能用它登录
    usersWs.addRow([
      'xlsx_user_02',
      '郑一',
      'E3012',
      'DEPT_QA',
      'IND_ENERGY',
      'USER',
      'false',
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
    // 初始口令太短（单元格是数字 1234）：与单个新建一样要求至少 8 位，这一行导入失败
    usersWs.addRow([
      'xlsx_user_03',
      '王短',
      'E3013',
      'DEPT_QA',
      'IND_ENERGY',
      'USER',
      'false',
      1234,
    ]);
    const usersXlsx = Buffer.from(await usersWb.xlsx.writeBuffer());
    const importForm = new FormData();
    importForm.set('file', new File([usersXlsx], 'users.xlsx'));
    const importHttpRes = await api.app.request(`${API_BASE}/admin/users/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: importForm,
    });
    expect(importHttpRes.status).toBe(200);
    const importJson = (await importHttpRes.json()) as ApiEnvelope<{
      imported: number;
      failedRows: any[];
    }>;
    expect(importJson.data.imported).toBe(2);
    expect(importJson.data.failedRows).toMatchObject([
      { username: 'new_exp_fin', reason: '账号已存在' },
      { username: 'xlsx_user_03', reason: '初始密码至少 8 位' },
    ]);
    for (const username of ['xlsx_user_01', 'xlsx_user_02']) {
      const session = await api.loginSession(username, 'XlsxPass@2026');
      expect(session.user.username).toBe(username);
    }
    const importedUsers = await api.call<{ items: any[] }>(
      adminToken,
      'GET',
      '/admin/users?keyword=xlsx_user_01',
    );
    expect(importedUsers.json.data.items[0]?.displayName).toBe('吴敏敏, "小吴"');

    // .csv 被拒绝
    const csvForm = new FormData();
    csvForm.set('file', new File([Buffer.from('username\nx', 'utf8')], 'users.csv'));
    const csvRes = await api.app.request(`${API_BASE}/admin/users/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: csvForm,
    });
    expect(csvRes.status).toBe(400);

    // Reset password kicks active sessions & re-arms mustChangePwd
    const resetRes = await api.call(
      adminToken,
      'POST',
      `/admin/users/${newUserId}/reset-password`,
      {
        newPassword: 'ResetPass@2026',
      },
    );
    expect(resetRes.status).toBe(200);
    const kickedCheck = await api.call(newUserToken, 'GET', '/auth/me');
    expect(kickedCheck.status).toBe(401);

    // Disable user also kicks sessions
    const { token: reloginToken } = await api.loginSession('new_exp_fin', 'ResetPass@2026');
    const disableRes = await api.call(adminToken, 'PATCH', `/admin/users/${newUserId}`, {
      status: 'DISABLED',
    });
    expect(disableRes.status).toBe(200);
    const disabledCheck = await api.call(reloginToken, 'GET', '/auth/me');
    expect(disabledCheck.status).toBe(401);
  });

  test('SYS_ADMIN cannot hold expert qualification and rubric access is restricted to BIZ_ADMIN and experts', async () => {
    const { token: adminToken, user: adminUser } = await api.loginSession('admin');
    const { token: pmoToken } = await api.loginSession('pmo');
    const { token: expertToken } = await api.loginSession('zhang_arch');
    const { token: memberToken } = await api.loginSession('chen_dev');

    // Creating a SYS_ADMIN with isExpert: true is rejected
    const badCreate = await api.call(adminToken, 'POST', '/admin/users', {
      username: 'sys_exp_blocked',
      displayName: '违规系统管理员',
      empNo: 'E3901',
      deptCode: 'DEPT_PMO',
      industryCode: 'IND_FIN',
      platformRole: 'SYS_ADMIN',
      isExpert: true,
      initPassword: 'InitPass@2026',
    });
    expect(badCreate.status).toBe(400);
    expect(badCreate.json.message).toContain('评审专家');

    // Granting expert qualification to an existing SYS_ADMIN via expert pool is rejected
    const badPoolGrant = await api.call(pmoToken, 'PUT', `/experts/${adminUser.id}`, {
      isExpert: true,
    });
    expect(badPoolGrant.status).toBe(400);
    expect(badPoolGrant.json.message).toContain('评审专家');

    // Promoting an existing expert to SYS_ADMIN without clearing isExpert is rejected
    const expCreate = await api.call<any>(adminToken, 'POST', '/admin/users', {
      username: 'promote_exp_test',
      displayName: '待升权专家',
      empNo: 'E3902',
      deptCode: 'DEPT_ARCH',
      industryCode: 'IND_FIN',
      platformRole: 'USER',
      isExpert: true,
      initPassword: 'InitPass@2026',
    });
    expect(expCreate.status).toBe(200);
    const expUserId = expCreate.json.data.id;

    const badPromote = await api.call(adminToken, 'PATCH', `/admin/users/${expUserId}`, {
      platformRole: 'SYS_ADMIN',
    });
    expect(badPromote.status).toBe(400);
    expect(badPromote.json.message).toContain('专家资格');

    // Bulk import rejects SYS_ADMIN with isExpert: true in failedRows
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('人员');
    ws.addRow([
      'username',
      'displayName',
      'empNo',
      'deptCode',
      'industryCode',
      'platformRole',
      'isExpert',
      'initPassword',
    ]);
    ws.addRow([
      'xlsx_sys_exp',
      '导入违规管理员',
      'E3903',
      'DEPT_PMO',
      'IND_FIN',
      'SYS_ADMIN',
      'true',
      'XlsxPass@2026',
    ]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const form = new FormData();
    form.set('file', new File([buf], 'sys-exp.xlsx'));
    const impRes = await api.app.request(`${API_BASE}/admin/users/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: form,
    });
    expect(impRes.status).toBe(200);
    const impJson = (await impRes.json()) as ApiEnvelope<{
      imported: number;
      failedRows: { username: string; reason: string }[];
    }>;
    expect(impJson.data.imported).toBe(0);
    expect(impJson.data.failedRows[0]?.username).toBe('xlsx_sys_exp');
    expect(impJson.data.failedRows[0]?.reason).toContain('评审专家');

    // Rubric viewing: BIZ_ADMIN and expert allowed; regular USER and SYS_ADMIN forbidden
    const pmoRubrics = await api.call<{
      items: { id: string; initialBaseline: { baselineId: string } | null }[];
    }>(pmoToken, 'GET', '/rubrics');
    expect(pmoRubrics.status).toBe(200);
    const expRubrics = await api.call<{ items: { id: string }[] }>(expertToken, 'GET', '/rubrics');
    expect(expRubrics.status).toBe(200);
    const memberRubrics = await api.call(memberToken, 'GET', '/rubrics');
    expect(memberRubrics.status).toBe(403);
    const sysRubrics = await api.call(adminToken, 'GET', '/rubrics');
    expect(sysRubrics.status).toBe(403);

    // Rubric simulate is management-only (expert cannot call)
    const firstBaselineId = pmoRubrics.json.data.items[0]?.initialBaseline?.baselineId;
    expect(firstBaselineId).toBeTruthy();
    const expSimulate = await api.call(
      expertToken,
      'POST',
      `/rubric-baselines/${firstBaselineId}/simulate`,
      {},
    );
    expect(expSimulate.status).toBe(403);
  });
});
