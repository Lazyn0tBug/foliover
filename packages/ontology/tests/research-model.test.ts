import { describe, expect, test } from 'bun:test';
import {
  checkResearchInvariants,
  currentStage,
  isInMonthlyCheck,
  isProjectSetEnded,
  isStageCompleted,
  projectOutcome,
  type ProjectRecord,
  type ResearchSnapshot,
} from '../src/index.ts';

const fresh: ProjectRecord = {
  initiation: null,
  initiationTerminated: false,
  researchTerminated: false,
  systemDesignPassed: false,
  initialTestConfirmed: false,
  initialReviewConfirmed: false,
  finalReviewConfirmed: false,
  deliveryCompleted: false,
};

describe('项目的环节与结局', () => {
  test('立项确认后进入日常管理；系统设计评审通过进入初验；初验两项确认都完成才进入终验', () => {
    expect(currentStage(fresh)).toBe('INITIATION');
    const initiated = { ...fresh, initiation: 'INITIATED' as const };
    expect(currentStage(initiated)).toBe('DAILY');
    const designed = { ...initiated, systemDesignPassed: true };
    expect(currentStage(designed)).toBe('INITIAL_ACCEPTANCE');
    expect(currentStage({ ...designed, initialTestConfirmed: true })).toBe('INITIAL_ACCEPTANCE');
    const accepted = { ...designed, initialTestConfirmed: true, initialReviewConfirmed: true };
    expect(currentStage(accepted)).toBe('FINAL_ACCEPTANCE');
    expect(currentStage({ ...accepted, finalReviewConfirmed: true })).toBe('DELIVERY');
  });

  test('结局：研发中止优先，其次未立项，再次已交付；有了结局就没有当前环节', () => {
    expect(projectOutcome(fresh)).toBe('ONGOING');
    expect(projectOutcome({ ...fresh, initiation: 'NOT_INITIATED' })).toBe('NOT_INITIATED');
    expect(projectOutcome({ ...fresh, initiationTerminated: true })).toBe('NOT_INITIATED');
    const delivered = { ...fresh, initiation: 'INITIATED' as const, deliveryCompleted: true };
    expect(projectOutcome(delivered)).toBe('DELIVERED');
    expect(projectOutcome({ ...delivered, researchTerminated: true })).toBe('TERMINATED');
    expect(currentStage({ ...fresh, researchTerminated: true })).toBeNull();
  });

  test('已立项且有效运行中即在月报检查范围内，交付或研发中止后结束', () => {
    expect(isInMonthlyCheck(fresh)).toBe(false);
    const initiated = { ...fresh, initiation: 'INITIATED' as const };
    expect(isInMonthlyCheck(initiated)).toBe(true);
    expect(isInMonthlyCheck({ ...initiated, finalReviewConfirmed: true })).toBe(true);
    expect(isInMonthlyCheck({ ...initiated, deliveryCompleted: true })).toBe(false);
    expect(isInMonthlyCheck({ ...initiated, researchTerminated: true })).toBe(false);
  });

  test('项目集在每个项目都有结局后结束；环节以结束点都完成为完成', () => {
    expect(isProjectSetEnded([])).toBe(false);
    expect(isProjectSetEnded(['DELIVERED', 'NOT_INITIATED', 'TERMINATED'])).toBe(true);
    expect(isProjectSetEnded(['DELIVERED', 'ONGOING'])).toBe(false);
    expect(isStageCompleted(['INIT_TEST', 'INIT_REVIEW'], new Set(['INIT_TEST']))).toBe(false);
    expect(
      isStageCompleted(['INIT_TEST', 'INIT_REVIEW'], new Set(['INIT_TEST', 'INIT_REVIEW'])),
    ).toBe(true);
    expect(isStageCompleted([], new Set(['X']))).toBe(false);
  });
});

describe('研发管理的不变量', () => {
  const valid: ResearchSnapshot = {
    projects: [
      { id: 'P1', projectSetId: 'S1', endedAt: null },
      { id: 'P2', projectSetId: 'S1', endedAt: '2026-06-01T00:00:00.000Z' },
    ],
    tasks: [{ id: 'N1', projectSetId: 'S1' }],
    taskItems: [
      { taskId: 'N1', projectId: 'P1', addedAt: '2026-07-01T00:00:00.000Z' },
      { taskId: 'N1', projectId: 'P2', addedAt: '2026-05-01T00:00:00.000Z' },
    ],
    confirmations: [
      { id: 'C1', targetId: 'I1', supersedesId: null },
      { id: 'C2', targetId: 'I1', supersedesId: 'C1' },
    ],
  };

  test('合法快照全部成立', () => {
    expect(checkResearchInvariants(valid)).toEqual([]);
  });

  test('逐条发现违反之处', () => {
    const rules = checkResearchInvariants({
      projects: [...valid.projects, { id: 'P3', projectSetId: 'S2', endedAt: null }],
      tasks: valid.tasks,
      taskItems: [
        ...valid.taskItems,
        { taskId: 'N1', projectId: 'P1', addedAt: '2026-07-02T00:00:00.000Z' },
        { taskId: 'N1', projectId: 'P2', addedAt: '2026-07-02T00:00:00.000Z' },
        { taskId: 'N1', projectId: 'P3', addedAt: '2026-07-02T00:00:00.000Z' },
      ],
      confirmations: [...valid.confirmations, { id: 'C3', targetId: 'I1', supersedesId: null }],
    }).map((v) => v.rule);
    expect(new Set(rules)).toEqual(
      new Set([
        'projectInOneSet',
        'taskItemUnique',
        'endedProjectNotScoped',
        'oneValidConfirmation',
      ]),
    );
  });
});
