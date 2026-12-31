import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { SEED_PROJ1_ID, SEED_PROJECT_SET1_ID, SEED_USER_IDS } from './support/seed.ts';
import {
  findCapability,
  listCapabilities,
} from '../../../packages/application/src/capability-registry.ts';
import { ARGON2_HEAVY_TIMEOUT_MS } from '../../../packages/infrastructure/tests/support/timeouts.ts';

setDefaultTimeout(ARGON2_HEAVY_TIMEOUT_MS);

describe('semantic views and capability registry', () => {
  let api: ApiHarness;
  let pmoToken = '';
  let chenToken = '';
  let leaderToken = '';
  let adminToken = '';

  beforeAll(async () => {
    api = await createApiHarness('semantic-views');
    pmoToken = await api.login('pmo');
    chenToken = await api.login('chen_dev');
    leaderToken = await api.login('zhou_lead');
    adminToken = await api.login('admin');
  });

  afterAll(async () => {
    await api.close();
  });

  test('workspace summary adapts by role and keeps sys_admin strictly score-blind', async () => {
    const pmoRes = await api.call<any>(pmoToken, 'GET', '/workspace/summary');
    expect(pmoRes.status).toBe(200);
    expect(pmoRes.json.data.roleMode).toBe('BIZ_ADMIN');
    expect(pmoRes.json.data.projectSetSnapshots.length).toBeGreaterThanOrEqual(1);
    expect(pmoRes.json.data.opsSummary).toBeNull();

    const leaderRes = await api.call<any>(leaderToken, 'GET', '/workspace/summary');
    expect(leaderRes.status).toBe(200);
    expect(leaderRes.json.data.roleMode).toBe('LEADER');

    const ownerRes = await api.call<any>(chenToken, 'GET', '/workspace/summary');
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.json.data.roleMode).toBe('MEMBER');
    expect(ownerRes.json.data.myProjects.some((p: any) => p.id === SEED_PROJ1_ID)).toBe(true);
    expect(ownerRes.json.data.myProjects[0].reason).toBeTruthy();

    const adminRes = await api.call<any>(adminToken, 'GET', '/workspace/summary');
    expect(adminRes.status).toBe(200);
    expect(adminRes.json.data.roleMode).toBe('SYS_ADMIN');
    expect(adminRes.json.data.projectSetSnapshots).toEqual([]);
    expect(adminRes.json.data.pendingConfirmations).toEqual([]);
    expect(adminRes.json.data.opsSummary.totalModels).toBeGreaterThanOrEqual(1);
  });

  test('project overview returns stage explanation, five stages, and review session info', async () => {
    const res = await api.call<any>(pmoToken, 'GET', `/projects/${SEED_PROJ1_ID}/overview`);
    expect(res.status).toBe(200);
    expect(res.json.data.project.id).toBe(SEED_PROJ1_ID);
    expect(res.json.data.stageExplanation.stageCode).toBe('DAILY');
    expect(res.json.data.stageExplanation.nextGate).toBe('系统设计评审确认');
    expect(res.json.data.stages).toHaveLength(5);
    const initStage = res.json.data.stages.find((s: any) => s.stageCode === 'INITIATION');
    expect(initStage.reviews.length).toBeGreaterThanOrEqual(1);
    expect(initStage.reviews[0].session?.title).toBe('第 1 场');
  });

  test('task context returns breadcrumb siblings, steps, and blocks sys_admin', async () => {
    const treeRes = await api.call<any>(
      pmoToken,
      'GET',
      `/project-sets/${SEED_PROJECT_SET1_ID}/tasks`,
    );
    expect(treeRes.status).toBe(200);
    const reviewTask = (treeRes.json.data.tasks as any[]).find((t) => t.taskKind === 'REVIEW');
    expect(reviewTask).toBeTruthy();

    const ctxRes = await api.call<any>(pmoToken, 'GET', `/tasks/${reviewTask.id}/context`);
    expect(ctxRes.status).toBe(200);
    expect(ctxRes.json.data.breadcrumb.projectSet.id).toBe(SEED_PROJECT_SET1_ID);
    expect(ctxRes.json.data.breadcrumb.siblingTasks.length).toBeGreaterThanOrEqual(1);
    expect(ctxRes.json.data.task.id).toBe(reviewTask.id);
    expect(ctxRes.json.data.executorSummary.type).toBe('REVIEW');

    const adminCtx = await api.call<any>(adminToken, 'GET', `/tasks/${reviewTask.id}/context`);
    expect(adminCtx.status).toBe(403);
  });

  test('quick search respects visibility and score blindness', async () => {
    const pmoSearch = await api.call<any>(pmoToken, 'GET', '/search/quick?q=PRJ-2026-001');
    expect(pmoSearch.status).toBe(200);
    expect(
      pmoSearch.json.data.items.some(
        (i: any) => i.entityType === 'PROJECT' && i.id === SEED_PROJ1_ID,
      ),
    ).toBe(true);

    const adminSearch = await api.call<any>(adminToken, 'GET', '/search/quick?q=PRJ-2026-001');
    expect(adminSearch.status).toBe(200);
    expect(adminSearch.json.data.items).toEqual([]);
  });

  test('capability registry exposes descriptors filtered by kind and actor score blindness', () => {
    expect(findCapability('workspace.summary')?.kind).toBe('query');
    const allQueries = listCapabilities({ kind: 'query' });
    expect(allQueries.length).toBeGreaterThanOrEqual(4);

    const adminActor = {
      id: SEED_USER_IDS.admin,
      username: 'admin',
      displayName: '系统管理员',
      empNo: null,
      deptCode: 'DEPT_IT',
      industryCode: 'IND_IT',
      jobGrade: null,
      accountKind: 'ADMIN' as const,
      isLeader: false,
      isBizAdmin: false,
      isExpert: false,
      passwordHash: '',
      status: 'ACTIVE' as const,
      failedLoginAttempts: 0,
      lockedUntil: null,
      mustChangePwd: false,
      lastLoginAt: null,
      createdAt: '',
      updatedAt: '',
    };
    const adminCaps = listCapabilities({ actor: adminActor });
    expect(adminCaps.every((c) => c.scoreBlindSafe)).toBe(true);
    expect(adminCaps.some((c) => c.id === 'task.context')).toBe(false);
  });
});
