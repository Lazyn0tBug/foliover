import { describe, expect, test } from 'bun:test';
import { getMySubmission, submitMySubmission } from '../src/executions/submission.ts';
import type {
  ExecutionExpertAssignment,
  ExecutionSubmission,
  ReviewExecution,
} from '../../domain/src/activities/review/types.ts';
import type { UserRecord } from '../../domain/src/common/types.ts';
import type { Activity, SkeletonProject } from '../../domain/src/skeleton/types.ts';
import type { HybridRubricSchemaDTO } from '../../rubric-core/src/index.ts';
import { expectDomainError, fakeUseCaseContext, fakeUser } from './support/fake-context.ts';

// 专家查看与提交本人评分：谁能进评分工作台、筹备期看不到客观数据、
// 最后一位专家第一次提交时提醒业务管理员出分（重新提交不重复提醒）。
// 评分内容本身的校验在领域层（validateExpertScoreSubmission）测。

const ADMIN = fakeUser({ id: 'admin', platformRole: 'SYS_ADMIN' });
const EXP_A = fakeUser({ id: 'exp-a', isExpert: true });
const EXP_B = fakeUser({ id: 'exp-b', isExpert: true });
const OUTSIDER = fakeUser({ id: 'outsider', isExpert: true });

const schema: HybridRubricSchemaDTO = {
  schemaVersion: '3.0',
  scoreStep: 1,
  requireOverallComment: false,
  verdictRule: { passScore: 60 },
  defaultRetryPolicy: { allowRetry: false, maxAttempts: 1, attemptScoreCaps: [100] },
  dimensions: [
    {
      dimensionId: 'dim_main',
      title: '核心评审',
      maxScore: 100,
      items: [
        {
          itemId: 'item_score',
          title: '综合方案评分',
          sopAnchor: 'item_score',
          scoring: { method: 'EXPERT_SCORE', maxScore: 100 },
        },
      ],
    },
  ],
};

const SCORE = { items: [{ itemId: 'item_score', score: 85, comment: '' }], overallComment: '' };

function setup(options: {
  actor: UserRecord;
  lifecycleStatus?: ReviewExecution['lifecycleStatus'];
}) {
  const exec: ReviewExecution = {
    id: 'ex-1',
    activityId: 'act-1',
    parentExecutionId: null,
    depth: 1,
    sequenceNo: 1,
    lifecycleStatus: options.lifecycleStatus ?? 'SCORING',
    outcome: null,
    isRevoked: false,
    rubricSnapshot: schema,
    sopSnapshot: '',
    materialsSnapshot: [],
    createdBy: 'pmo',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  const assignments: ExecutionExpertAssignment[] = [EXP_A, EXP_B].map((u) => ({
    id: `as-${u.id}`,
    executionId: 'ex-1',
    userId: u.id,
    assignMode: 'TASK',
    status: 'ASSIGNED',
    assignedBy: 'pmo',
    assignedAt: '2026-12-01T00:00:00.000Z',
  }));
  const submissions = new Map<string, ExecutionSubmission>();
  const reads = { objectiveValues: 0 };
  const activity = { id: 'act-1', projectId: 'p-1', title: '立项评审' } as Activity;
  const project = { id: 'p-1', name: '智能质检平台' } as SkeletonProject;

  const { ctx, recorded } = fakeUseCaseContext({
    actor: options.actor,
    repos: {
      executions: {
        findExecutionById: async (id) => (id === exec.id ? exec : undefined),
        findExecutionByIdForUpdate: async (id) => (id === exec.id ? exec : undefined),
        findActiveExecutionAssignment: async (_execId, userId) =>
          assignments.find((a) => a.userId === userId && a.status === 'ASSIGNED'),
        findExecutionSubmission: async (_execId, expertId) => submissions.get(expertId),
        upsertExecutionSubmission: async (input) => {
          submissions.set(input.expertId, {
            id: input.id,
            executionId: input.executionId,
            expertId: input.expertId,
            score: input.score,
            overallComment: input.overallComment,
            submittedAt: new Date().toISOString(),
          });
        },
        listExecutionAssignments: async () => assignments,
        listExecutionSubmissions: async () => [...submissions.values()],
        listExecutionObjectiveValues: async () => {
          reads.objectiveValues += 1;
          return [];
        },
      },
      activities: { findActivityById: async (id) => (id === activity.id ? activity : undefined) },
      projects: {
        findProjectById: async (id) => (id === project.id ? project : undefined),
        listActiveBizAdminIds: async () => ['pmo', 'pmo2'],
      },
    },
  });
  return { ctx, recorded, exec, submissions, reads };
}

describe('getMySubmission', () => {
  test('系统管理员受盲评隔离，不能进评分工作台', async () => {
    const s = setup({ actor: ADMIN });
    await expectDomainError(getMySubmission(s.ctx, { execId: 'ex-1' }), 'FORBIDDEN_ROLE');
  });

  test('不是本次评审的有效专家：FORBIDDEN_ROLE', async () => {
    const s = setup({ actor: OUTSIDER });
    await expectDomainError(getMySubmission(s.ctx, { execId: 'ex-1' }), 'FORBIDDEN_ROLE');
  });

  test('筹备期不读、不给客观数据；打分中给出只读的客观项', async () => {
    const preparing = setup({ actor: EXP_A, lifecycleStatus: 'PREPARING' });
    const view = await getMySubmission(preparing.ctx, { execId: 'ex-1' });
    expect(view.objectiveItems).toEqual([]);
    expect(view.submission).toBeNull();
    expect(preparing.reads.objectiveValues).toBe(0);

    const scoring = setup({ actor: EXP_A });
    await getMySubmission(scoring.ctx, { execId: 'ex-1' });
    expect(scoring.reads.objectiveValues).toBe(1);
  });
});

describe('submitMySubmission', () => {
  test('还有专家没交：只保存本人评分，不提醒出分', async () => {
    const s = setup({ actor: EXP_A });
    const saved = await submitMySubmission(s.ctx, { execId: 'ex-1', body: SCORE as never });
    expect(saved.expertId).toBe('exp-a');
    expect(s.recorded.notifications).toEqual([]);
    expect(s.recorded.audits.map((a) => [a.action, a.diffSnapshot.allSubmitted])).toEqual([
      ['SUBMISSION_SUBMITTED', false],
    ]);
  });

  test('最后一位专家第一次提交：给每位在职业务管理员发出分提醒', async () => {
    const s = setup({ actor: EXP_A });
    await submitMySubmission(s.ctx, { execId: 'ex-1', body: SCORE as never });
    const b = setup({ actor: EXP_B });
    b.submissions.set('exp-a', s.submissions.get('exp-a')!);
    await submitMySubmission(b.ctx, { execId: 'ex-1', body: SCORE as never });
    expect(b.recorded.notifications.map((n) => [n.recipientId, n.category])).toEqual([
      ['pmo', 'TODO_COMPLETE'],
      ['pmo2', 'TODO_COMPLETE'],
    ]);
    expect(b.recorded.notifications[0].title).toBe('待出分：智能质检平台 · 立项评审（第 1 次）');
    expect(b.recorded.audits[0].diffSnapshot.allSubmitted).toBe(true);
  });

  test('出分前重新提交：覆盖本人评分、沿用原编号，记为重新提交，不再提醒', async () => {
    const s = setup({ actor: EXP_B });
    await submitMySubmission(s.ctx, { execId: 'ex-1', body: SCORE as never });
    s.submissions.set('exp-a', { ...s.submissions.get('exp-b')!, id: 'sub-a', expertId: 'exp-a' });
    const firstId = s.submissions.get('exp-b')!.id;
    s.recorded.notifications.length = 0;
    s.recorded.audits.length = 0;

    const again = { items: [{ itemId: 'item_score', score: 90, comment: '' }], overallComment: '' };
    const saved = await submitMySubmission(s.ctx, { execId: 'ex-1', body: again as never });
    expect(saved.id).toBe(firstId);
    expect(saved.score.items[0].score).toBe(90);
    expect(s.recorded.notifications).toEqual([]);
    expect(s.recorded.audits.map((a) => a.action)).toEqual(['SUBMISSION_RESUBMITTED']);
  });

  test('已出分或筹备中：不能提交，什么也不写', async () => {
    for (const lifecycleStatus of ['COMPLETED', 'PREPARING'] as const) {
      const s = setup({ actor: EXP_A, lifecycleStatus });
      await expectDomainError(
        submitMySubmission(s.ctx, { execId: 'ex-1', body: SCORE as never }),
        'INVALID_STATE_TRANSITION',
      );
      expect(s.submissions.size).toBe(0);
      expect(s.recorded.audits).toEqual([]);
    }
  });

  test('不是有效专家：FORBIDDEN_ROLE，不保存', async () => {
    const s = setup({ actor: OUTSIDER });
    await expectDomainError(
      submitMySubmission(s.ctx, { execId: 'ex-1', body: SCORE as never }),
      'FORBIDDEN_ROLE',
    );
    expect(s.submissions.size).toBe(0);
  });
});
