import { describe, expect, test } from 'bun:test';
import {
  DomainError,
  assertCanConfirmNode,
  assertCanSubmitNode,
  assertCanVoidRound,
  assertExpertsSatisfyAvoidance,
  computeNodeReactionPlan,
  computeRoundCompletion,
  rankSuggestedExperts,
  type ProjectNodeRecord,
  type ProjectRecord,
  type ReviewRoundRecord,
  type UserRecord,
} from '../src/index.ts';

const baseProject: ProjectRecord = {
  id: 'p1',
  projectCode: 'PRJ-001',
  name: '智能制造孪生平台',
  deptCode: 'DEPT_RD',
  industryCode: 'IND_MFG',
  ownerId: 'u_owner',
  currentNodeId: 'n1',
  status: 'IN_PROGRESS',
  visibilityScope: 'PUBLIC_INTERNAL',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const nodes: ProjectNodeRecord[] = [
  {
    id: 'n1',
    projectId: 'p1',
    stageCode: 'INITIATION',
    stageName: '立项',
    stageOrder: 1,
    nodeStatus: 'IN_REVIEW',
  },
  {
    id: 'n2',
    projectId: 'p1',
    stageCode: 'DESIGN',
    stageName: '设计',
    stageOrder: 2,
    nodeStatus: 'NOT_STARTED',
  },
];

describe('@foliover/domain', () => {
  test('industry avoidance blocks same-industry experts', () => {
    const sameInd: UserRecord = {
      id: 'u2',
      username: 'exp1',
      displayName: '张工',
      deptCode: 'DEPT_ARCH',
      industryCode: 'IND_MFG',
      isExpert: true,
      platformRole: 'USER',
      status: 'ACTIVE',
      failedLoginAttempts: 0,
      mustChangePwd: false,
      createdAt: '2026-01-01T00:00:00Z',
    };
    expect(() => assertExpertsSatisfyAvoidance([sameInd], 'IND_MFG')).toThrow(DomainError);
  });

  test('rankSuggestedExperts prioritizes lowest pendingCount', () => {
    const ranked = rankSuggestedExperts(
      [
        {
          userId: 'e1',
          displayName: 'A',
          deptCode: 'D1',
          industryCode: 'IND_FIN',
          pendingCount: 4,
        },
        {
          userId: 'e2',
          displayName: 'B',
          deptCode: 'D1',
          industryCode: 'IND_ENERGY',
          pendingCount: 0,
        },
        {
          userId: 'e3',
          displayName: 'C',
          deptCode: 'D1',
          industryCode: 'IND_GOV',
          pendingCount: 1,
        },
      ],
      2,
    );
    expect(ranked.map((r) => r.userId)).toEqual(['e2', 'e3']);
  });

  test('computeRoundCompletion handles capping, pass, fail, and termination', () => {
    const round: ReviewRoundRecord = {
      id: 'r1',
      taskId: 't1',
      roundNo: 3,
      rubricPackageId: 's1',
      scoreCap: 85,
      passScore: 85,
      status: 'SCORING',
      createdBy: 'pmo',
      createdAt: '2026-01-01T00:00:00Z',
    };
    const res = computeRoundCompletion({
      round,
      assignments: [
        {
          id: 'a1',
          roundId: 'r1',
          userId: 'e1',
          assignMode: 'MANUAL',
          status: 'ASSIGNED',
          assignedBy: 'pmo',
          assignedAt: '',
        },
        {
          id: 'a2',
          roundId: 'r1',
          userId: 'e2',
          assignMode: 'MANUAL',
          status: 'ASSIGNED',
          assignedBy: 'pmo',
          assignedAt: '',
        },
      ],
      submissions: [
        {
          id: 's1',
          roundId: 'r1',
          reviewerType: 'HUMAN',
          reviewerId: 'e1',
          status: 'SUBMITTED',
          scoresJson: { dimensions: [] },
          totalScore: 80,
          overallComment: 'ok',
          evidenceRefs: [],
          returnCount: 0,
          updatedAt: '',
        },
        {
          id: 's2',
          roundId: 'r1',
          reviewerType: 'HUMAN',
          reviewerId: 'e2',
          status: 'SUBMITTED',
          scoresJson: { dimensions: [] },
          totalScore: 82,
          overallComment: 'ok',
          evidenceRefs: [],
          returnCount: 0,
          updatedAt: '',
        },
      ],
      maxRounds: 3,
    });
    expect(res.result.avgScore).toBe(81);
    expect(res.nextTaskStatus).toBe('TERMINATED');
  });

  test('computeNodeReactionPlan advances node, suspends on TERMINATED, and rolls back on void', () => {
    const advance = computeNodeReactionPlan(baseProject, nodes, 'n1', ['PASSED'], ['PASSED']);
    expect(advance.newNodeStatus).toBe('COMPLETED');
    expect(advance.newCurrentNodeId).toBe('n2');
    expect(advance.nextNodePatch?.newStatus).toBe('IN_PROGRESS');

    const suspend = computeNodeReactionPlan(
      baseProject,
      nodes,
      'n1',
      ['TERMINATED'],
      ['TERMINATED'],
    );
    expect(suspend.newProjectStatus).toBe('SUSPENDED');

    const resume = computeNodeReactionPlan(
      { ...baseProject, status: 'SUSPENDED' },
      nodes,
      'n1',
      ['FAILED'],
      ['FAILED'],
    );
    expect(resume.newProjectStatus).toBe('IN_PROGRESS');
  });

  test('SubmitNode and ConfirmNode enforce review attachment preconditions', () => {
    const nInProg: ProjectNodeRecord = { ...nodes[0], nodeStatus: 'IN_PROGRESS' };
    expect(() => assertCanSubmitNode(baseProject, nInProg, 0, 1)).toThrow(DomainError);
    expect(() => assertCanSubmitNode(baseProject, nInProg, 1, 0)).toThrow(DomainError);
    expect(() => assertCanConfirmNode(baseProject, nInProg, 1)).toThrow(DomainError);
    assertCanConfirmNode(baseProject, nInProg, 0);
  });

  test('VoidRound blocks withdrawal after next node submitted', () => {
    expect(() =>
      assertCanVoidRound({
        task: {
          id: 't1',
          projectId: 'p1',
          nodeId: 'n1',
          packageCode: 'INIT',
          displayName: '立项',
          sortOrder: 1,
          status: 'PASSED',
          currentRoundId: 'r1',
        },
        round: {
          id: 'r1',
          taskId: 't1',
          roundNo: 1,
          rubricPackageId: 'sk1',
          scoreCap: 100,
          passScore: 85,
          status: 'COMPLETED',
          isPassed: true,
          createdBy: 'pmo',
          createdAt: '',
        },
        node: { ...nodes[0], nodeStatus: 'COMPLETED' },
        nextNode: { ...nodes[1], nodeStatus: 'IN_REVIEW' },
        reason: '发现问题',
      }),
    ).toThrow(DomainError);
  });
});
