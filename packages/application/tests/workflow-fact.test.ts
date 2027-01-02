import { describe, expect, test } from 'bun:test';
import { emitWorkflowFact } from '../src/workflow-fact.ts';
import { fakeUseCaseContext, fakeUser } from './support/fake-context.ts';

describe('emitWorkflowFact 统一本体事务事实发射器', () => {
  test('单次发射原子写入本体审计事实并挂靠同源 eventId 通知（去重且排除操作人）', async () => {
    const { ctx, recorded } = fakeUseCaseContext({
      actor: fakeUser({ id: 'pmo-1', isBizAdmin: true }),
    });

    const eventId = await emitWorkflowFact(ctx.repos, ctx, {
      ontologyAction: 'confirmReview',
      objectType: 'ReviewRound',
      objectId: 'ex-100',
      action: 'REVIEW_CONFIRMED',
      coordinates: { projectSetId: 'ps-1', projectId: 'p-1', taskId: 't-1' },
      publicFact: { stageCode: 'INITIATION' },
      sensitiveFact: { result: 'PASSED', finalScore: 90 },
      notify: {
        recipientIds: ['pmo-1', 'dev-1', 'dev-1', 'dev-2'],
        category: 'EXECUTION_COMPLETED',
        title: '立项评审已确认',
        content: '项目立项评审已确认通过',
        targetUrl: '/projects/p-1',
      },
    });

    expect(eventId).toBe(1);
    expect(recorded.audits).toHaveLength(1);
    expect(recorded.audits[0]).toMatchObject({
      ontologyAction: 'confirmReview',
      objectType: 'ReviewRound',
      targetId: 'ex-100',
      projectSetId: 'ps-1',
      projectId: 'p-1',
      taskId: 't-1',
      fact: {
        public: { stageCode: 'INITIATION' },
        sensitive: { result: 'PASSED', finalScore: 90 },
      },
    });

    // 排除操作人 pmo-1，去重 dev-1，所有通知挂靠同一 eventId
    expect(recorded.notifications).toHaveLength(2);
    expect(recorded.notifications.map((n) => n.recipientId)).toEqual(['dev-1', 'dev-2']);
    expect(recorded.notifications.every((n) => n.eventId === eventId)).toBe(true);
  });
});
