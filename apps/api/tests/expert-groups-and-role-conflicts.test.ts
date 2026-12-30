import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import {
  SEED_BASELINE_DESIGN_ID,
  SEED_BASELINE_INIT_ID,
  SEED_EXPERT_IDS,
  SEED_PROJECT_SET1_ID,
  SEED_USER_IDS,
} from './support/seed.ts';
import { createReview } from './support/review-tasks.ts';
import { scheduleItem } from './support/review-steps.ts';

describe('expert groups, formal meeting selection, and role conflicts', () => {
  let api: ApiHarness;
  let admin: string;
  let pmo: string;

  beforeAll(async () => {
    api = await createApiHarness('expert-groups-conflicts');
    admin = await api.login('admin');
    pmo = await api.login('pmo');
  });

  afterAll(async () => {
    await api.close();
  });

  const makeProject = async (
    code: string,
    industryCode: string,
    opts?: { ownerId?: string; memberIds?: string[] },
  ) => {
    const res = await api.call(pmo, 'POST', '/projects', {
      projectCode: code,
      projectSetId: SEED_PROJECT_SET1_ID,
      name: `测试项目 ${code}`,
      deptCode: 'DEPT_RD',
      industryCode,
      ownerId: opts?.ownerId ?? SEED_USER_IDS.chen_dev,
      visibilityScope: 'PUBLIC_INTERNAL',
      memberIds: opts?.memberIds ?? [],
    });
    expect(res.status).toBe(200);
    return res.json.data.id as string;
  };

  test('expert group CRUD enforces expert role and restricts EXPERT_GROUP review dispatch', async () => {
    // 非专家不能加入专家组
    const bad = await api.call(pmo, 'POST', '/expert-groups', {
      name: '非法组',
      memberIds: [SEED_EXPERT_IDS.zhang_arch, SEED_USER_IDS.chen_dev],
    });
    expect(bad.status).toBe(400);

    // 新建专家组：仅包含 zhang_arch 与 li_sec
    const created = await api.call(pmo, 'POST', '/expert-groups', {
      name: '核心架构组',
      description: '系统设计评审专用',
      memberIds: [SEED_EXPERT_IDS.zhang_arch, SEED_EXPERT_IDS.li_sec],
    });
    expect(created.status).toBe(200);
    const groupId = created.json.data.expertGroup.id as string;
    expect(created.json.data.expertGroup.members).toHaveLength(2);

    // 创建专家组评审（DESIGN_REVIEW 默认用 DOCUMENT_REVIEW = EXPERT_GROUP）
    const proj = await makeProject('PRJ-EG-1', 'IND_MFG');
    const rev = await createReview(api, pmo, {
      title: '专家组系统设计评审',
      kindCode: 'DESIGN_REVIEW',
      baselineId: SEED_BASELINE_DESIGN_ID,
      projectIds: [proj],
    });
    expect(rev.status).toBe(200);
    const reviewId = rev.json.data.review.id as string;
    const activityId = rev.json.data.items[0].activity.id as string;
    await api.confirmReviewRubric(pmo, reviewId);

    // 专家组评审未选定专家组时拒绝生成预案
    const noGroup = await api.call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      params: { expertsPerProject: 2, maxProjectsPerExpert: null },
    });
    expect(noGroup.status).toBe(400);

    // 指定专家组生成预案：候选人仅限该专家组成员
    const preview = await api.call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      expertGroupId: groupId,
      params: { expertsPerProject: 2, maxProjectsPerExpert: null },
    });
    expect(preview.status).toBe(200);
    expect(preview.json.data.reviewMode).toBe('EXPERT_GROUP');
    expect(preview.json.data.candidates.map((c: any) => c.userId).sort()).toEqual(
      [SEED_EXPERT_IDS.zhang_arch, SEED_EXPERT_IDS.li_sec].sort(),
    );

    // 确认时硬塞不在专家组中的专家（wang_qa）会被拒绝
    const outside = await api.call(pmo, 'POST', '/tasks/dispatch/confirm', {
      plan: {
        sourceRef: { type: 'REVIEW', id: reviewId },
        expertGroupId: groupId,
        params: { expertsPerProject: 2, maxProjectsPerExpert: null },
        projectIds: [proj],
        tasks: [
          { assigneeUserId: SEED_EXPERT_IDS.zhang_arch, projectIds: [proj] },
          { assigneeUserId: SEED_EXPERT_IDS.wang_qa, projectIds: [proj] },
        ],
      },
    });
    expect(outside.status).toBe(400);

    // 正常确认组内专家
    const ok = await api.call(pmo, 'POST', '/tasks/dispatch/confirm', {
      plan: {
        sourceRef: { type: 'REVIEW', id: reviewId },
        expertGroupId: groupId,
        params: { expertsPerProject: 2, maxProjectsPerExpert: null },
        projectIds: [proj],
        tasks: [
          { assigneeUserId: SEED_EXPERT_IDS.zhang_arch, projectIds: [proj] },
          { assigneeUserId: SEED_EXPERT_IDS.li_sec, projectIds: [proj] },
        ],
      },
    });
    expect(ok.status).toBe(200);

    // 排进评审会后开评成功
    await scheduleItem(api, pmo, { activityId });
    const started = await api.call(pmo, 'POST', `/activities/${activityId}/executions`, {
      startImmediately: true,
    });
    expect(started.status).toBe(200);

    // 停用与重新启用专家组
    const disabled = await api.call(pmo, 'PATCH', `/expert-groups/${groupId}`, { isActive: false });
    expect(disabled.status).toBe(200);
    expect(disabled.json.data.expertGroup.isActive).toBe(false);
    const activeOnly = await api.call(pmo, 'GET', '/expert-groups');
    expect(activeOnly.json.data.expertGroups.some((g: any) => g.id === groupId)).toBe(false);
  });

  test('formal meeting selects experts for all projects, skips industry avoidance, but blocks role conflicts', async () => {
    // proj1 为 IND_MFG（与 zhao_mfg 同行业），proj2 把 wang_qa 设为项目成员
    const proj1 = await makeProject('PRJ-FM-1', 'IND_MFG');
    const proj2 = await makeProject('PRJ-FM-2', 'IND_HEALTH', {
      memberIds: [SEED_EXPERT_IDS.wang_qa],
    });

    // INIT_REVIEW 默认用 ACCEPTANCE_REVIEW = FORMAL_MEETING
    const rev = await createReview(api, pmo, {
      title: '正式评审会测试',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [proj1, proj2],
    });
    expect(rev.status).toBe(200);
    const reviewId = rev.json.data.review.id as string;
    const item1 = (rev.json.data.items as any[]).find((i) => i.project.id === proj1);
    await api.confirmReviewRubric(pmo, reviewId);

    // 1. 参评项目的项目人员（wang_qa）不能被选为正式评审会专家
    const memberConflict = await api.call(pmo, 'POST', `/reviews/${reviewId}/select-experts`, {
      expertIds: [SEED_EXPERT_IDS.zhang_arch, SEED_EXPERT_IDS.wang_qa],
    });
    expect(memberConflict.status).toBe(409);
    expect(memberConflict.json.code).toBe('AVOIDANCE_CONFLICT');

    // 2. 给 pmo 临时加上专家角色：组织评审的业务管理员不能担任该评审的专家
    const grantExp = await api.call(pmo, 'PATCH', `/admin/users/${SEED_USER_IDS.pmo}`, {
      isExpert: true,
    });
    expect(grantExp.status).toBe(200);
    try {
      const orgConflict = await api.call(pmo, 'POST', `/reviews/${reviewId}/select-experts`, {
        expertIds: [SEED_USER_IDS.pmo, SEED_EXPERT_IDS.zhang_arch],
      });
      expect(orgConflict.status).toBe(409);
      expect(orgConflict.json.code).toBe('AVOIDANCE_CONFLICT');
    } finally {
      await api.call(pmo, 'PATCH', `/admin/users/${SEED_USER_IDS.pmo}`, { isExpert: false });
    }

    // 3. 正式评审会允许同行业专家 zhao_mfg 参与 IND_MFG 项目，且全体专家评全部项目
    const selected = await api.call(pmo, 'POST', `/reviews/${reviewId}/select-experts`, {
      expertIds: [SEED_EXPERT_IDS.zhao_mfg, SEED_EXPERT_IDS.zhang_arch],
    });
    expect(selected.status).toBe(200);
    expect(selected.json.data.tasks).toHaveLength(2);
    for (const t of selected.json.data.tasks) {
      expect(t.task.projectIds.slice().sort()).toEqual([proj1, proj2].sort());
    }

    // 排进评审会后开评成功（不会因 zhao_mfg 与 proj1 同行业被拦）
    await scheduleItem(api, pmo, { activityId: item1.activity.id });
    const started = await api.call(pmo, 'POST', `/activities/${item1.activity.id}/executions`, {
      startImmediately: true,
    });
    expect(started.status).toBe(200);
  });

  test('leader cannot be project member; project member cannot act as biz admin in same project set', async () => {
    // 1. 领导（zhou_lead）不能担任项目负责人或成员
    const badOwner = await api.call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-LEAD-1',
      projectSetId: SEED_PROJECT_SET1_ID,
      name: '领导项目测试',
      deptCode: 'DEPT_RD',
      industryCode: 'IND_GOV',
      ownerId: SEED_USER_IDS.zhou_lead,
      visibilityScope: 'PUBLIC_INTERNAL',
      memberIds: [],
    });
    expect(badOwner.status).toBe(400);

    // 2. 已是项目成员的 chen_dev 不能被设为领导
    const badLeader = await api.call(pmo, 'PATCH', `/admin/users/${SEED_USER_IDS.chen_dev}`, {
      isLeader: true,
    });
    expect(badLeader.status).toBe(400);

    // 3. 同一项目集中，项目人员（chen_dev）即使被授予业务管理员角色，也不能操作该项目集的评审
    const granted = await api.call(
      admin,
      'PUT',
      `/admin/users/${SEED_USER_IDS.chen_dev}/biz-admin`,
      {
        granted: true,
      },
    );
    expect(granted.status).toBe(200);
    try {
      const chenToken = await api.login('chen_dev');
      const proj = await makeProject('PRJ-CONFLICT-1', 'IND_HEALTH');
      const rev = await createReview(api, pmo, {
        title: '同项目集兼任冲突测试',
        kindCode: 'INIT_REVIEW',
        baselineId: SEED_BASELINE_INIT_ID,
        projectIds: [proj],
      });
      const reviewId = rev.json.data.review.id as string;

      const blocked = await api.call(chenToken, 'POST', `/reviews/${reviewId}/select-experts`, {
        expertIds: [SEED_EXPERT_IDS.zhang_arch],
      });
      expect(blocked.status).toBe(403);
      expect(blocked.json.code).toBe('FORBIDDEN_ROLE');
    } finally {
      await api.call(admin, 'PUT', `/admin/users/${SEED_USER_IDS.chen_dev}/biz-admin`, {
        granted: false,
      });
    }
  });
});
