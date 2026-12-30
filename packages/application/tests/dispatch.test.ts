import { describe, expect, test } from 'bun:test';
import { confirmDispatch } from '../src/assignments/dispatch.ts';
import type { Review, ReviewExecution } from '../../domain/src/review/types.ts';
import type { UserRecord } from '../../domain/src/common/types.ts';
import type { Activity, SkeletonProject } from '../../domain/src/research/types.ts';
import type { ReviewAssignment } from '../../domain/src/review/assignments/types.ts';
import { expectDomainError, fakeUseCaseContext, fakeUser } from './support/fake-context.ts';

// 确认分派预案：未锁定任务里范围内的项目被拿掉（空了就取消），同一承办人的新项目并回他保留的任务，
// 已开评项目所在的任务锁定不动，且计入每个项目的人数；出错时一个任务也不改。
// 预案怎么排、回避规则与人数上限的判断在领域层（dispatch.ts、avoidance.ts）测。

const PMO = fakeUser({ id: 'pmo', isBizAdmin: true });
// 专家与项目的部门、行业都错开，不触发回避。
const expert = (id: string, patch: Partial<UserRecord> = {}) =>
  fakeUser({
    id,
    displayName: `专家${id}`,
    isExpert: true,
    deptCode: 'DEPT_QA',
    industryCode: 'IND_FIN',
    ...patch,
  });
const A = expert('A');
const B = expert('B');
const C = expert('C');
const D = expert('D');
const DISABLED = expert('X', { status: 'DISABLED' });

const PROJECT_IDS = ['P1', 'P2', 'P3'];

function setup(
  options: {
    tasks?: Array<Pick<ReviewAssignment, 'id' | 'assigneeId' | 'projectIds'>>;
    startedProjects?: string[];
  } = {},
) {
  const review: Review = {
    id: 'rv-1',
    reviewCode: 'RV-1',
    title: '立项评审',
    kindCode: 'INIT_REVIEW',
    stageCode: 'INITIATION',
    taskId: null,
    derivedFromReviewId: null,
    reviewModelId: null,
    reviewRule: null,
    expertGroupId: null,
    materials: [],
    status: 'PLANNING',
    dispatchParams: null,
    createdBy: 'pmo',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  const activities = PROJECT_IDS.map(
    (projectId) =>
      ({
        id: `act-${projectId}`,
        projectId,
        title: `评审项 ${projectId}`,
        status: 'PENDING',
        currentExecutionId: null,
      }) as Activity,
  );
  const executions = (options.startedProjects ?? []).map(
    (projectId) =>
      ({
        id: `ex-${projectId}`,
        activityId: `act-${projectId}`,
        lifecycleStatus: 'SCORING',
      }) as ReviewExecution,
  );
  const projects = new Map(
    PROJECT_IDS.map((id) => [
      id,
      {
        id,
        projectCode: id,
        name: `项目 ${id}`,
        deptCode: 'DEPT_RD',
        industryCode: 'IND_MFG',
        ownerId: 'owner',
      } as SkeletonProject,
    ]),
  );
  const users = new Map([PMO, A, B, C, D, DISABLED].map((u) => [u.id, u]));
  let seq = 0;
  const tasks = new Map<string, ReviewAssignment>(
    (options.tasks ?? []).map((t) => [
      t.id,
      {
        ...t,
        taskType: 'REVIEW',
        title: 'RV-1 立项评审',
        assigneeRole: 'EXPERT',
        sourceType: 'REVIEW',
        sourceId: review.id,
        status: 'OPEN',
        createdBy: 'pmo',
        createdAt: `2026-12-01T00:00:0${seq++}.000Z`,
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ]),
  );
  const writes: string[] = [];

  const { ctx, recorded } = fakeUseCaseContext({
    actor: PMO,
    repos: {
      reviews: {
        findReviewById: async () => review,
        findReviewByIdForUpdate: async () => review,
        findReviewsByIds: async (ids) => (ids.includes(review.id) ? [review] : []),
        updateReview: async (_id, patch) => {
          writes.push(`review:${JSON.stringify(patch)}`);
        },
      },
      activities: { listActivitiesByReview: async () => activities },
      executions: {
        listExecutionSummariesByActivityIds: async () => executions,
        listActiveAssignmentsByExecutionIds: async () => [],
        listSubmissionsByExecutionIds: async () => [],
      },
      projects: {
        findProjectById: async (id) => projects.get(id),
        findProjectsByIds: async (ids) => ids.map((id) => projects.get(id)!).filter(Boolean),
        getProjectMemberIds: async () => ['owner'],
        listProjectMemberIdsByProjectIds: async (ids) =>
          ids.map((projectId) => ({ projectId, userId: 'owner' })),
      },
      users: {
        findUserById: async (id) => users.get(id),
        findUsersByIds: async (ids) => ids.map((id) => users.get(id)!).filter(Boolean),
      },
      reviewAssignments: {
        listTasks: async (filter) =>
          [...tasks.values()]
            .filter((t) => !filter.statuses || filter.statuses.includes(t.status))
            .filter((t) => !filter.projectId || t.projectIds.includes(filter.projectId))
            .map((t) => ({ ...t, projectIds: [...t.projectIds] })),
        setTaskProjects: async (id, projectIds) => {
          writes.push(`projects:${id}=${projectIds.join(',')}`);
          tasks.get(id)!.projectIds = [...projectIds];
        },
        updateTask: async (id, patch) => {
          writes.push(`task:${id}=${patch.status}`);
          Object.assign(tasks.get(id)!, patch);
        },
        createTask: async (input) => {
          writes.push(`create:${input.assigneeId}=${input.projectIds.join(',')}`);
          tasks.set(input.id, {
            ...input,
            status: 'OPEN',
            createdAt: `2026-12-02T00:00:0${seq++}.000Z`,
            updatedAt: '2026-12-02T00:00:00.000Z',
          });
        },
      },
    },
  });
  return { ctx, recorded, tasks, writes };
}

function plan(projectIds: string[], tasks: Array<[string, string[]]>, expertsPerProject = 2) {
  return {
    plan: {
      sourceRef: { type: 'REVIEW', id: 'rv-1' },
      params: { expertsPerProject, maxProjectsPerExpert: null },
      projectIds,
      tasks: tasks.map(([assigneeUserId, ids]) => ({ assigneeUserId, projectIds: ids })),
    },
  } as never;
}

const byAssignee = (tasks: Map<string, ReviewAssignment>) =>
  Object.fromEntries(
    [...tasks.values()]
      .filter((t) => t.status !== 'CANCELLED')
      .map((t) => [t.assigneeId, t.projectIds]),
  );

describe('confirmDispatch', () => {
  test('首次分派：每位承办人一个新任务并收到通知，记下分派参数与审计', async () => {
    const s = setup();
    const result = await confirmDispatch(s.ctx, {
      body: plan(PROJECT_IDS, [
        ['A', ['P1', 'P2', 'P3']],
        ['B', ['P1', 'P2', 'P3']],
      ]),
    });
    expect(byAssignee(s.tasks)).toEqual({ A: ['P1', 'P2', 'P3'], B: ['P1', 'P2', 'P3'] });
    expect(result.taskIds).toHaveLength(2);
    expect(result.cancelledTaskCount).toBe(0);
    expect(s.recorded.notifications.map((n) => n.recipientId)).toEqual(['A', 'B']);
    expect(s.writes).toContain(
      'review:{"dispatchParams":{"expertsPerProject":2,"maxProjectsPerExpert":null}}',
    );
    expect(s.recorded.audits.map((a) => a.action)).toEqual(['TASK_DISPATCHED']);
  });

  test('只重新分派其中一个项目：原任务保留范围外项目，同一承办人并回原任务，新人建新任务', async () => {
    const s = setup({
      tasks: [
        { id: 't-A', assigneeId: 'A', projectIds: ['P1', 'P2'] },
        { id: 't-B', assigneeId: 'B', projectIds: ['P1', 'P2'] },
      ],
    });
    const result = await confirmDispatch(s.ctx, {
      body: plan(
        ['P2'],
        [
          ['A', ['P2']],
          ['C', ['P2']],
        ],
      ),
    });
    expect(byAssignee(s.tasks)).toEqual({ A: ['P1', 'P2'], B: ['P1'], C: ['P2'] });
    expect(result.taskIds[0]).toBe('t-A'); // A 没有新任务，项目并回 t-A
    expect(s.writes.filter((w) => w.startsWith('create:'))).toEqual(['create:C=P2']);
    expect(result.cancelledTaskCount).toBe(0);
  });

  test('任务的项目全部被分走：任务取消，计入取消数', async () => {
    const s = setup({ tasks: [{ id: 't-B', assigneeId: 'B', projectIds: ['P2'] }] });
    const result = await confirmDispatch(s.ctx, {
      body: plan(
        ['P2'],
        [
          ['A', ['P2']],
          ['C', ['P2']],
        ],
      ),
    });
    expect(s.tasks.get('t-B')!.status).toBe('CANCELLED');
    expect(result.cancelledTaskCount).toBe(1);
    expect(s.recorded.audits[0].diffSnapshot.cancelledTaskCount).toBe(1);
  });

  test('已开评项目所在的任务锁定：不被调整，承办人计入该项目人数', async () => {
    const s = setup({
      tasks: [{ id: 't-D', assigneeId: 'D', projectIds: ['P1', 'P3'] }],
      startedProjects: ['P3'],
    });
    // D 已在锁定任务中承办 P1，不能再分派给他
    await expectDomainError(
      confirmDispatch(s.ctx, { body: plan(['P1'], [['D', ['P1']]]) }),
      'VALIDATION_ERROR',
    );
    // P1 每项目 2 人：锁定的 D 占 1 个名额，再分 2 人就超员
    await expectDomainError(
      confirmDispatch(s.ctx, {
        body: plan(
          ['P1'],
          [
            ['A', ['P1']],
            ['B', ['P1']],
          ],
        ),
      }),
      'VALIDATION_ERROR',
    );
    expect(s.writes).toEqual([]);

    await confirmDispatch(s.ctx, { body: plan(['P1'], [['A', ['P1']]]) });
    expect(s.tasks.get('t-D')!.projectIds).toEqual(['P1', 'P3']);
    expect(s.writes.some((w) => w.includes('t-D'))).toBe(false);
  });

  test('范围里有已开评项目：INVALID_STATE_TRANSITION', async () => {
    const s = setup({ startedProjects: ['P3'] });
    await expectDomainError(
      confirmDispatch(s.ctx, { body: plan(['P3'], [['A', ['P3']]]) }),
      'INVALID_STATE_TRANSITION',
    );
    expect(s.writes).toEqual([]);
  });

  test('承办人已停用：VALIDATION_ERROR，一个任务也不改', async () => {
    const s = setup({ tasks: [{ id: 't-B', assigneeId: 'B', projectIds: ['P2'] }] });
    const err = await expectDomainError(
      confirmDispatch(s.ctx, { body: plan(['P2'], [['X', ['P2']]]) }),
      'VALIDATION_ERROR',
    );
    expect(err.message).toContain('已禁用');
    expect(s.writes).toEqual([]);
    expect(s.recorded.notifications).toEqual([]);
  });

  test('非评审来源或范围为空：在进入事务前拒绝', async () => {
    const s = setup();
    const notReview = plan(PROJECT_IDS, [['A', ['P1']]]) as {
      plan: { sourceRef: { type: string } };
    };
    notReview.plan.sourceRef.type = 'PROJECT';
    await expectDomainError(
      confirmDispatch(s.ctx, { body: notReview as never }),
      'VALIDATION_ERROR',
    );
    await expectDomainError(confirmDispatch(s.ctx, { body: plan([], []) }), 'VALIDATION_ERROR');
    expect(s.recorded.transactions).toBe(0);
  });
});
