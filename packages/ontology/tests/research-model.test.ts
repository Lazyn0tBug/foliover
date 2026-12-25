import { describe, expect, test } from 'bun:test';
import {
  checkResearchInvariants,
  currentGateStage,
  isInDailyManagement,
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
  initialTestConfirmed: false,
  initialReviewConfirmed: false,
  finalReviewConfirmed: false,
  deliveryConfirmed: false,
};

describe('项目的环节与结局', () => {
  test('立项确认后进入初验；初验两项确认都完成才进入终验', () => {
    expect(currentGateStage(fresh)).toBe('INITIATION');
    const initiated = { ...fresh, initiation: 'INITIATED' as const };
    expect(currentGateStage(initiated)).toBe('INITIAL_ACCEPTANCE');
    expect(currentGateStage({ ...initiated, initialTestConfirmed: true })).toBe(
      'INITIAL_ACCEPTANCE',
    );
    const accepted = { ...initiated, initialTestConfirmed: true, initialReviewConfirmed: true };
    expect(currentGateStage(accepted)).toBe('FINAL_ACCEPTANCE');
    expect(currentGateStage({ ...accepted, finalReviewConfirmed: true })).toBe('DELIVERY');
  });

  test('结局：研发中止优先，其次未立项，再次已交付；有了结局就没有当前环节', () => {
    expect(projectOutcome(fresh)).toBe('ONGOING');
    expect(projectOutcome({ ...fresh, initiation: 'NOT_INITIATED' })).toBe('NOT_INITIATED');
    expect(projectOutcome({ ...fresh, initiationTerminated: true })).toBe('NOT_INITIATED');
    const delivered = { ...fresh, initiation: 'INITIATED' as const, deliveryConfirmed: true };
    expect(projectOutcome(delivered)).toBe('DELIVERED');
    expect(projectOutcome({ ...delivered, researchTerminated: true })).toBe('TERMINATED');
    expect(currentGateStage({ ...fresh, researchTerminated: true })).toBeNull();
  });

  test('已立项到终验评审确认之间在日常管理中，研发中止后不在', () => {
    expect(isInDailyManagement(fresh)).toBe(false);
    const initiated = { ...fresh, initiation: 'INITIATED' as const };
    expect(isInDailyManagement(initiated)).toBe(true);
    expect(isInDailyManagement({ ...initiated, finalReviewConfirmed: true })).toBe(false);
    expect(isInDailyManagement({ ...initiated, researchTerminated: true })).toBe(false);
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
    nodes: [{ id: 'N1', projectSetId: 'S1' }],
    nodeItems: [
      { nodeId: 'N1', projectId: 'P1', addedAt: '2026-07-01T00:00:00.000Z' },
      { nodeId: 'N1', projectId: 'P2', addedAt: '2026-05-01T00:00:00.000Z' },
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
      nodes: valid.nodes,
      nodeItems: [
        ...valid.nodeItems,
        { nodeId: 'N1', projectId: 'P1', addedAt: '2026-07-02T00:00:00.000Z' },
        { nodeId: 'N1', projectId: 'P2', addedAt: '2026-07-02T00:00:00.000Z' },
        { nodeId: 'N1', projectId: 'P3', addedAt: '2026-07-02T00:00:00.000Z' },
      ],
      confirmations: [...valid.confirmations, { id: 'C3', targetId: 'I1', supersedesId: null }],
    }).map((v) => v.rule);
    expect(new Set(rules)).toEqual(
      new Set([
        'projectInOneSet',
        'nodeItemUnique',
        'endedProjectNotScoped',
        'oneValidConfirmation',
      ]),
    );
  });
});
