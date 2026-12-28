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

  test('People CRUD, xlsx import, Roles overview, Expert Pool, account status & password reset session kick', async () => {
    const { token: adminToken } = await api.loginSession('admin');
    const { token: pmoToken } = await api.loginSession('pmo');

    // Roles overview returns built-in roles with user counts & scoreBlind metadata
    const rolesRes = await api.call<any[]>(adminToken, 'GET', '/admin/roles');
    expect(rolesRes.status).toBe(200);
    const sysRole = rolesRes.json.data.find((r) => r.role === 'SYS_ADMIN');
    expect(sysRole.scoreBlind).toBe(true);
    expect(sysRole.userCount).toBeGreaterThanOrEqual(1);

    // 人员由业务管理员维护；系统管理员不维护人员库
    const personBody = {
      username: 'new_exp_fin',
      displayName: '孙建军（新晋金融专家）',
      empNo: 'E3001',
      deptCode: 'DEPT_ARCH',
      industryCode: 'IND_FIN',
      isLeader: false,
      isExpert: false,
      initPassword: 'InitPass@2026',
    };
    const sysCreate = await api.call(adminToken, 'POST', '/admin/users', personBody);
    expect(sysCreate.status).toBe(403);
    const createRes = await api.call<any>(pmoToken, 'POST', '/admin/users', personBody);
    expect(createRes.status).toBe(200);
    expect(createRes.json.data.accountKind).toBe('PERSON');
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
      'isLeader',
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
      'false',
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
      'false',
      'false',
      'XlsxPass@2026',
    ]);
    usersWs.addRow([
      'new_exp_fin',
      '重复账号',
      'E3011',
      'DEPT_QA',
      'IND_FIN',
      'false',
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
      'false',
      'false',
      1234,
    ]);
    const usersXlsx = Buffer.from(await usersWb.xlsx.writeBuffer());
    const importForm = new FormData();
    importForm.set('file', new File([usersXlsx], 'users.xlsx'));
    const sysImport = await api.app.request(`${API_BASE}/admin/users/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: importForm,
    });
    expect(sysImport.status).toBe(403);
    const importHttpRes = await api.app.request(`${API_BASE}/admin/users/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pmoToken}` },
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
      pmoToken,
      'GET',
      '/admin/users?keyword=xlsx_user_01',
    );
    expect(importedUsers.json.data.items[0]?.displayName).toBe('吴敏敏, "小吴"');

    // .csv 被拒绝
    const csvForm = new FormData();
    csvForm.set('file', new File([Buffer.from('username\nx', 'utf8')], 'users.csv'));
    const csvRes = await api.app.request(`${API_BASE}/admin/users/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pmoToken}` },
      body: csvForm,
    });
    expect(csvRes.status).toBe(400);

    // 重置口令与启用、停用账号由系统管理员处理，业务管理员不能
    const pmoReset = await api.call(pmoToken, 'POST', `/admin/users/${newUserId}/reset-password`, {
      newPassword: 'ResetPass@2026',
    });
    expect(pmoReset.status).toBe(403);
    const pmoDisable = await api.call(pmoToken, 'PUT', `/admin/users/${newUserId}/status`, {
      status: 'DISABLED',
    });
    expect(pmoDisable.status).toBe(403);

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
    const disableRes = await api.call(adminToken, 'PUT', `/admin/users/${newUserId}/status`, {
      status: 'DISABLED',
    });
    expect(disableRes.status).toBe(200);
    const disabledCheck = await api.call(reloginToken, 'GET', '/auth/me');
    expect(disabledCheck.status).toBe(401);
    // 不能停用当前登录的账号
    const { user: adminUser } = await api.loginSession('admin');
    const selfDisable = await api.call(adminToken, 'PUT', `/admin/users/${adminUser.id}/status`, {
      status: 'DISABLED',
    });
    expect(selfDisable.status).toBe(403);
  });

  test('the system administrator grants business administrators and keeps separate admin accounts', async () => {
    const { token: adminToken } = await api.loginSession('admin');
    const { token: pmoToken } = await api.loginSession('pmo');

    const created = await api.call<any>(pmoToken, 'POST', '/admin/users', {
      username: 'biz_candidate',
      displayName: '吕方（待授权）',
      empNo: 'E3201',
      deptCode: 'DEPT_PMO',
      industryCode: 'IND_GOV',
      isExpert: true,
      initPassword: 'InitPass@2026',
    });
    expect(created.status).toBe(200);
    const personId = created.json.data.id;

    // 业务管理员不能授权业务管理员；系统管理员可以，业务管理员与专家可以兼任
    const pmoGrant = await api.call(pmoToken, 'PUT', `/admin/users/${personId}/biz-admin`, {
      granted: true,
    });
    expect(pmoGrant.status).toBe(403);
    const grant = await api.call<any>(adminToken, 'PUT', `/admin/users/${personId}/biz-admin`, {
      granted: true,
    });
    expect(grant.status).toBe(200);
    expect(grant.json.data).toMatchObject({ isBizAdmin: true, isExpert: true });
    const bizList = await api.call<{ items: any[] }>(
      adminToken,
      'GET',
      '/admin/users?role=BIZ_ADMIN&pageSize=100',
    );
    expect(bizList.json.data.items.map((u) => u.id)).toContain(personId);
    const revoke = await api.call<any>(adminToken, 'PUT', `/admin/users/${personId}/biz-admin`, {
      granted: false,
    });
    expect(revoke.json.data.isBizAdmin).toBe(false);

    // 管理账号：不在人员库中，没有业务角色，只能由系统管理员维护
    const pmoAccounts = await api.call(pmoToken, 'GET', '/admin/admin-accounts');
    expect(pmoAccounts.status).toBe(403);
    const ops = await api.call<any>(adminToken, 'POST', '/admin/admin-accounts', {
      username: 'ops_duty',
      displayName: '运维值班',
      initPassword: 'InitPass@2026',
    });
    expect(ops.status).toBe(200);
    expect(ops.json.data).toMatchObject({
      accountKind: 'ADMIN',
      isLeader: false,
      isBizAdmin: false,
      isExpert: false,
      mustChangePwd: true,
    });
    const opsId = ops.json.data.id;
    const accounts = await api.call<{ items: any[] }>(adminToken, 'GET', '/admin/admin-accounts');
    expect(accounts.json.data.items.map((u) => u.username)).toEqual(
      expect.arrayContaining(['admin', 'ops_duty']),
    );
    expect(accounts.json.data.items.every((u) => u.accountKind === 'ADMIN')).toBe(true);
    const people = await api.call<{ items: any[] }>(
      pmoToken,
      'GET',
      '/admin/users?accountKind=PERSON&pageSize=100',
    );
    expect(people.json.data.items.some((u) => u.id === opsId)).toBe(false);
    const renamed = await api.call<any>(adminToken, 'PATCH', `/admin/admin-accounts/${opsId}`, {
      displayName: '运维值班（夜间）',
    });
    expect(renamed.json.data.displayName).toBe('运维值班（夜间）');
    // 管理账号不能当人员编辑，也不能授权为业务管理员；人员不能当管理账号改名
    const editAsPerson = await api.call(pmoToken, 'PATCH', `/admin/users/${opsId}`, {
      isExpert: true,
    });
    expect(editAsPerson.status).toBe(400);
    const grantAdmin = await api.call(adminToken, 'PUT', `/admin/users/${opsId}/biz-admin`, {
      granted: true,
    });
    expect(grantAdmin.status).toBe(400);
    const renamePerson = await api.call(adminToken, 'PATCH', `/admin/admin-accounts/${personId}`, {
      displayName: 'x',
    });
    expect(renamePerson.status).toBe(400);

    // 新角色出现在角色目录里，人数按角色统计
    const roles = await api.call<any[]>(adminToken, 'GET', '/admin/roles');
    expect(roles.json.data.map((r) => r.role)).toEqual([
      'SYS_ADMIN',
      'LEADER',
      'BIZ_ADMIN',
      'EXPERT',
      'MEMBER',
    ]);
    const countOf = (role: string) => roles.json.data.find((r) => r.role === role).userCount;
    expect(countOf('SYS_ADMIN')).toBeGreaterThanOrEqual(2);
    expect(countOf('BIZ_ADMIN')).toBeGreaterThanOrEqual(1);
    expect(countOf('LEADER')).toBeGreaterThanOrEqual(1);
  });

  test('a leader sees every project and the dashboard but changes nothing', async () => {
    const { token: leaderToken, user } = await api.loginSession('zhou_lead');
    expect(user).toMatchObject({ accountKind: 'PERSON', isLeader: true, isBizAdmin: false });
    const { token: pmoToken } = await api.loginSession('pmo');
    const projects = await api.call<unknown[]>(leaderToken, 'GET', '/projects');
    expect(projects.status).toBe(200);
    const all = await api.call<unknown[]>(pmoToken, 'GET', '/projects');
    expect(projects.json.data.length).toBe(all.json.data.length);
    expect(projects.json.data.length).toBeGreaterThan(0);
    expect((await api.call(leaderToken, 'GET', '/dashboard/overview')).status).toBe(200);
    expect((await api.call(leaderToken, 'POST', '/projects', {})).status).toBe(403);
    expect((await api.call(leaderToken, 'GET', '/reviews')).status).toBe(403);
    expect((await api.call(leaderToken, 'GET', '/experts')).status).toBe(403);
    expect((await api.call(leaderToken, 'GET', '/admin/audit-logs')).status).toBe(403);
  });

  test('role conflicts are rejected and rubric access is restricted to BIZ_ADMIN and experts', async () => {
    const { token: adminToken, user: adminUser } = await api.loginSession('admin');
    const { token: pmoToken } = await api.loginSession('pmo');
    const { token: expertToken } = await api.loginSession('zhang_arch');
    const { token: memberToken } = await api.loginSession('chen_dev');

    // 领导不兼任专家：新增时同时勾选被拒绝
    const badCreate = await api.call(pmoToken, 'POST', '/admin/users', {
      username: 'leader_exp_blocked',
      displayName: '违规领导',
      empNo: 'E3901',
      deptCode: 'DEPT_PMO',
      industryCode: 'IND_FIN',
      isLeader: true,
      isExpert: true,
      initPassword: 'InitPass@2026',
    });
    expect(badCreate.status).toBe(400);
    expect(badCreate.json.message).toContain('领导');

    // 管理账号没有业务角色：不能经专家库纳入专家
    const badPoolGrant = await api.call(pmoToken, 'PUT', `/experts/${adminUser.id}`, {
      isExpert: true,
    });
    expect(badPoolGrant.status).toBe(400);
    expect(badPoolGrant.json.message).toContain('管理账号');

    // 已是专家的人员不能再设为领导
    const expCreate = await api.call<any>(pmoToken, 'POST', '/admin/users', {
      username: 'promote_exp_test',
      displayName: '待升任领导的专家',
      empNo: 'E3902',
      deptCode: 'DEPT_ARCH',
      industryCode: 'IND_FIN',
      isExpert: true,
      initPassword: 'InitPass@2026',
    });
    expect(expCreate.status).toBe(200);
    const expUserId = expCreate.json.data.id;

    const badPromote = await api.call(pmoToken, 'PATCH', `/admin/users/${expUserId}`, {
      isLeader: true,
    });
    expect(badPromote.status).toBe(400);
    expect(badPromote.json.message).toContain('领导');

    // 领导不能被授权为业务管理员
    const leaderCreate = await api.call<any>(pmoToken, 'POST', '/admin/users', {
      username: 'leader_only',
      displayName: '项目集领导',
      empNo: 'E3904',
      deptCode: 'DEPT_PMO',
      industryCode: 'IND_FIN',
      isLeader: true,
      initPassword: 'InitPass@2026',
    });
    expect(leaderCreate.status).toBe(200);
    const badGrant = await api.call(
      adminToken,
      'PUT',
      `/admin/users/${leaderCreate.json.data.id}/biz-admin`,
      { granted: true },
    );
    expect(badGrant.status).toBe(400);
    expect(badGrant.json.message).toContain('领导');

    // 批量导入：领导兼任专家的行进入 failedRows
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('人员');
    ws.addRow([
      'username',
      'displayName',
      'empNo',
      'deptCode',
      'industryCode',
      'isLeader',
      'isExpert',
      'initPassword',
    ]);
    ws.addRow([
      'xlsx_leader_exp',
      '导入违规领导',
      'E3903',
      'DEPT_PMO',
      'IND_FIN',
      'true',
      'true',
      'XlsxPass@2026',
    ]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const form = new FormData();
    form.set('file', new File([buf], 'leader-exp.xlsx'));
    const impRes = await api.app.request(`${API_BASE}/admin/users/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pmoToken}` },
      body: form,
    });
    expect(impRes.status).toBe(200);
    const impJson = (await impRes.json()) as ApiEnvelope<{
      imported: number;
      failedRows: { username: string; reason: string }[];
    }>;
    expect(impJson.data.imported).toBe(0);
    expect(impJson.data.failedRows[0]?.username).toBe('xlsx_leader_exp');
    expect(impJson.data.failedRows[0]?.reason).toContain('领导');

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
