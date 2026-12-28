import { describe, expect, test } from 'bun:test';
import type { HybridRubricSchemaDTO, RetryPolicyDTO } from '../../rubric-core/src/index.ts';
import {
  DomainError,
  assertActivityDependencySatisfied,
  assertCanReplaceExecutionExpert,
  assertCanStartExecution,
  assertCanViewExecutionScores,
  completeReviewExecution,
  planRevokeOrAbortExecution,
  validateExpertScoreSubmission,
  prepareNewExecution,
  projectReviewActivityState,
  sortActivitiesByStageAndOrder,
  validateMaterialRefs,
  validateOrderedStages,
  type Activity,
  type ExecutionExpertAssignment,
  type ExecutionSubmission,
  type ReviewExecution,
  type SkeletonProject,
  type UserRecord,
} from '../src/index.ts';

const baseRubric: HybridRubricSchemaDTO = {
  schemaVersion: '3.0',
  scoreStep: 0.5,
  requireOverallComment: true,
  verdictRule: { passScore: 80 },
  defaultRetryPolicy: {
    allowRetry: true,
    maxAttempts: 3,
    attemptScoreCaps: [100, 90, 85],
  },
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
          scoring: { method: 'EXPERT_SCORE', maxScore: 100, requireCommentBelowRatio: 0.8 },
        },
        {
          itemId: 'item_veto',
          title: '安全通过项',
          sopAnchor: 'item_veto',
          scoring: { method: 'EXPERT_PASS', voteRule: 'UNANIMOUS' },
        },
      ],
    },
  ],
};

/** 含客观项的评分模型：客观数据未录完时出分给出 422（开评前已校验，出分为兜底） */
const objectiveRubric: HybridRubricSchemaDTO = {
  ...baseRubric,
  dimensions: [
    {
      ...baseRubric.dimensions[0],
      items: [
        ...baseRubric.dimensions[0].items,
        {
          itemId: 'item_cov',
          title: '测试覆盖率',
          sopAnchor: 'item_cov',
          scoring: {
            method: 'OBJECTIVE',
            kind: 'PASS_FAIL',
            unit: '个',
            formula: '完成率 >= 80',
          },
        },
      ],
    },
  ],
};

function makeAssignment(executionId: string, userId: string): ExecutionExpertAssignment {
  return {
    id: `as_${userId}`,
    executionId,
    userId,
    assignMode: 'MANUAL',
    status: 'ASSIGNED',
    assignedBy: 'biz_1',
    assignedAt: '',
  };
}

function makeSubmission(
  executionId: string,
  expertId: string,
  score: number,
  passed: boolean,
): ExecutionSubmission {
  return {
    id: `sub_${expertId}`,
    executionId,
    expertId,
    score: {
      items: [
        { itemId: 'item_score', score, comment: score < 80 ? '扣分说明' : '' },
        { itemId: 'item_veto', passed, comment: passed ? '' : '存在高危漏洞' },
      ],
      overallComment: '评语',
    },
    overallComment: '评语',
    submittedAt: '2026-11-02T00:00:00Z',
  };
}

const noMembers: ReadonlySet<string> = new Set();

const project: SkeletonProject = {
  id: 'prj_1',
  projectCode: 'PRJ-V5-01',
  name: '研发治理平台重构',
  deptCode: 'DEPT_RD',
  industryCode: 'IND_FIN',
  ownerId: 'u_owner',
  currentStageCode: 'INITIATION',
  visibilityScope: 'PUBLIC_INTERNAL',
  projectSetId: 'set_1',
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
};

function makeExpert(id: string, industryCode = 'IND_TECH'): UserRecord {
  return {
    id,
    username: id,
    displayName: `专家_${id}`,
    deptCode: 'DEPT_ARCH',
    industryCode,
    isExpert: true,
    accountKind: 'PERSON',
    isLeader: false,
    isBizAdmin: false,
    status: 'ACTIVE',
    failedLoginAttempts: 0,
    mustChangePwd: false,
    createdAt: '2026-11-01T00:00:00Z',
  };
}

function makeActivity(overrides: Partial<Activity> = {}): Activity {
  return {
    id: 'act_1',
    projectId: 'prj_1',
    activityType: 'REVIEW',
    stageCode: 'INITIATION',
    stageName: '立项',
    stageOrder: 1,
    title: '立项技术评审',
    sortOrder: 1,
    materials: [{ id: 'm1', title: '会前可行性方案 V1.0', isOnline: false }],
    status: 'PENDING',
    currentExecutionId: null,
    createdBy: 'biz_1',
    createdAt: '2026-11-01T01:00:00Z',
    updatedAt: '2026-11-01T01:00:00Z',
    ...overrides,
  };
}

function makeExec(overrides: Partial<ReviewExecution>): ReviewExecution {
  return {
    id: 'exec_1',
    activityId: 'act_1',
    parentExecutionId: null,
    depth: 1,
    sequenceNo: 1,
    lifecycleStatus: 'COMPLETED',
    outcome: 'FAILED_RETRYABLE',
    isRevoked: false,
    rubricSnapshot: baseRubric,
    sopSnapshot: '',
    materialsSnapshot: [],
    createdBy: 'biz_1',
    createdAt: '2026-11-01T02:00:00Z',
    updatedAt: '2026-11-01T02:00:00Z',
    ...overrides,
  };
}

const SYS_ADMIN_VIEWER = {
  accountKind: 'ADMIN',
  isLeader: false,
  isBizAdmin: false,
  isExpert: false,
} as const;
const BIZ_ADMIN_VIEWER = {
  accountKind: 'PERSON',
  isLeader: false,
  isBizAdmin: true,
  isExpert: false,
} as const;

describe('skeleton and branching review executions', () => {
  test('skeleton enforces ordered stages, non-blocking advisory activities, explicit dependsOn, and isOnline materials', () => {
    const stages = validateOrderedStages(
      [
        { stageCode: 'ACCEPTANCE', name: '初验', sortOrder: 3, isActive: true },
        { stageCode: 'INITIATION', name: '立项', sortOrder: 1, isActive: true },
        { stageCode: 'DESIGN', name: '架构设计', sortOrder: 2, isActive: true },
      ],
      new Set(['INITIATION']),
    );
    expect(stages.map((s) => s.stageCode)).toEqual(['INITIATION', 'DESIGN', 'ACCEPTANCE']);

    expect(() =>
      validateOrderedStages([
        { stageCode: 'INITIATION', name: '立项', sortOrder: 1, isActive: true },
        { stageCode: 'DESIGN', name: '设计', sortOrder: 1, isActive: true },
      ]),
    ).toThrow(DomainError);

    const aInit = makeActivity({
      id: 'act_init',
      stageCode: 'INITIATION',
      stageOrder: 1,
      status: 'PENDING',
    });
    const aAccept = makeActivity({
      id: 'act_acc',
      stageCode: 'ACCEPTANCE',
      stageOrder: 3,
      sortOrder: 1,
      status: 'PENDING',
    });
    // Later stage activity with NO explicit dependsOnActivityId can start independently!
    const sorted = sortActivitiesByStageAndOrder([aAccept, aInit]);
    expect(sorted.map((a) => a.id)).toEqual(['act_init', 'act_acc']);
    assertActivityDependencySatisfied(aAccept);

    // Explicit dependsOnActivityId DOES enforce PASSED prerequisite
    const aBlocked = makeActivity({ id: 'act_b', dependsOnActivityId: 'act_init' });
    expect(() => assertActivityDependencySatisfied(aBlocked, aInit)).toThrow(DomainError);
    assertActivityDependencySatisfied(aBlocked, { ...aInit, status: 'PASSED' });

    // MaterialRef: empty materials allowed; isOnline=false strips online links; isOnline=true keeps preview metadata
    expect(validateMaterialRefs([])).toEqual([]);
    const mats = validateMaterialRefs([
      { id: 'm1', title: '线下传阅材料', isOnline: false, onlineUrl: 'https://ignored.local' },
      {
        id: 'm2',
        title: '线上架构图',
        isOnline: true,
        onlineUrl: 'https://wiki.internal/arch',
        artifactId: 'art_1',
      },
    ]);
    expect(mats[0].onlineUrl).toBeUndefined();
    expect(mats[1].onlineUrl).toBe('https://wiki.internal/arch');
    expect(mats[1].artifactId).toBe('art_1');
  });

  test('Topology 1: linear retries until maxAttempts=3 -> FAILED_FINAL blocks further executions', () => {
    const policy: RetryPolicyDTO = {
      allowRetry: true,
      maxAttempts: 3,
      attemptScoreCaps: [100, 90, 85],
    };
    const e1 = makeExec({
      id: 'e1',
      parentExecutionId: null,
      depth: 1,
      sequenceNo: 1,
      outcome: 'FAILED_RETRYABLE',
    });
    const e2 = makeExec({
      id: 'e2',
      parentExecutionId: 'e1',
      depth: 2,
      sequenceNo: 2,
      outcome: 'FAILED_RETRYABLE',
    });
    const e3 = makeExec({
      id: 'e3',
      parentExecutionId: 'e2',
      depth: 3,
      sequenceNo: 3,
      outcome: 'FAILED_FINAL',
    });

    expect(projectReviewActivityState([e1, e2], policy)).toEqual({
      status: 'FAILED_RETRYABLE',
      currentExecutionId: 'e2',
    });
    expect(projectReviewActivityState([e1, e2, e3], policy)).toEqual({
      status: 'FAILED_FINAL',
      currentExecutionId: 'e3',
    });

    // Cannot create new execution once FAILED_FINAL
    expect(() =>
      prepareNewExecution({
        project,
        activity: makeActivity(),
        retryPolicy: policy,
        existingExecutions: [e1, e2, e3],
        rubricSnapshot: baseRubric,
        experts: [makeExpert('u1')],
        projectMemberIds: noMembers,
        startImmediately: true,
      }),
    ).toThrow(DomainError);
  });

  test('Topology 2: Leaf-only Revoke on tail E3a unlocks parent E2 without consuming retry quota, allowing E3b PASSED', () => {
    const policy: RetryPolicyDTO = {
      allowRetry: true,
      maxAttempts: 3,
      attemptScoreCaps: [100, 90, 85],
    };
    const e1 = makeExec({
      id: 'e1',
      parentExecutionId: null,
      depth: 1,
      sequenceNo: 1,
      outcome: 'FAILED_RETRYABLE',
    });
    const e2 = makeExec({
      id: 'e2',
      parentExecutionId: 'e1',
      depth: 2,
      sequenceNo: 2,
      outcome: 'FAILED_RETRYABLE',
    });
    const e3a = makeExec({
      id: 'e3a',
      parentExecutionId: 'e2',
      depth: 3,
      sequenceNo: 3,
      outcome: 'FAILED_FINAL',
    });

    // Non-leaf revoke on E1 or E2 must fail with NOT_LEAF_EXECUTION (409)
    try {
      planRevokeOrAbortExecution({
        target: e2,
        allExecutions: [e1, e2, e3a],
        retryPolicy: policy,
        reason: '尝试越级撤回中间节点',
      });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(DomainError);
      expect((err as DomainError).code).toBe('NOT_LEAF_EXECUTION');
    }

    // Revoke leaf E3a -> COMPLETED stays COMPLETED, isRevoked=true, activity rolls back to E2 FAILED_RETRYABLE
    const revokePlan = planRevokeOrAbortExecution({
      target: e3a,
      allExecutions: [e1, e2, e3a],
      retryPolicy: policy,
      reason: 'E3a 错用旧版材料',
    });
    expect(revokePlan.mode).toBe('REVOKE_COMPLETED');
    expect(revokePlan.lifecycleStatus).toBe('COMPLETED');
    expect(revokePlan.outcome).toBe('FAILED_FINAL');
    expect(revokePlan.isRevoked).toBe(true);
    expect(revokePlan.projectedActivityState).toEqual({
      status: 'FAILED_RETRYABLE',
      currentExecutionId: 'e2',
    });

    const e3aRevoked = { ...e3a, isRevoked: true, revokeReason: 'E3a 错用旧版材料' };
    // Create E3b under E2: inherits depth=3, sequenceNo=4, cap=85
    const prep3b = prepareNewExecution({
      project,
      activity: makeActivity(),
      retryPolicy: policy,
      existingExecutions: [e1, e2, e3aRevoked],
      rubricSnapshot: baseRubric,
      experts: [makeExpert('exp1')],
      projectMemberIds: noMembers,
      startImmediately: true,
    });
    expect(prep3b.parentExecutionId).toBe('e2');
    expect(prep3b.depth).toBe(3);
    expect(prep3b.sequenceNo).toBe(4);
    expect(prep3b.scoreCap).toBe(85);

    const e3bScoring = makeExec({
      id: 'e3b',
      parentExecutionId: 'e2',
      depth: 3,
      sequenceNo: 4,
      lifecycleStatus: 'SCORING',
      outcome: null,
      scoreCap: 85,
    });
    const completed3b = completeReviewExecution({
      execution: e3bScoring,
      allExecutions: [e1, e2, e3aRevoked, e3bScoring],
      retryPolicy: policy,
      assignments: [makeAssignment('e3b', 'exp1')],
      submissions: [makeSubmission('e3b', 'exp1', 92, true)],
      objectiveValues: [],
    });
    expect(completed3b.outcome).toBe('PASSED');
    expect(completed3b.overallScore.capped).toBe(true);
    expect(completed3b.overallScore.totalScore).toBe(92);
    expect(completed3b.overallScore.finalScore).toBe(85);
    expect(completed3b.overallScore.subjectiveScore).toBe(92);
    expect(completed3b.projectedActivityState).toEqual({
      status: 'PASSED',
      currentExecutionId: 'e3b',
    });
  });

  test('Topology 3: multiple revoked siblings E2a/E2b alongside active E2c -> E3', () => {
    const policy: RetryPolicyDTO = { allowRetry: true, maxAttempts: 3 };
    const e1 = makeExec({
      id: 'e1',
      parentExecutionId: null,
      depth: 1,
      sequenceNo: 1,
      outcome: 'FAILED_RETRYABLE',
    });
    const e2a = makeExec({
      id: 'e2a',
      parentExecutionId: 'e1',
      depth: 2,
      sequenceNo: 2,
      outcome: 'FAILED_RETRYABLE',
      isRevoked: true,
      revokeReason: 'r1',
    });
    const e2b = makeExec({
      id: 'e2b',
      parentExecutionId: 'e1',
      depth: 2,
      sequenceNo: 3,
      outcome: 'FAILED_RETRYABLE',
      isRevoked: true,
      revokeReason: 'r2',
    });
    const e2c = makeExec({
      id: 'e2c',
      parentExecutionId: 'e1',
      depth: 2,
      sequenceNo: 4,
      outcome: 'FAILED_RETRYABLE',
      isRevoked: false,
    });
    const e3 = makeExec({
      id: 'e3',
      parentExecutionId: 'e2c',
      depth: 3,
      sequenceNo: 5,
      outcome: 'FAILED_FINAL',
      isRevoked: false,
    });

    expect(projectReviewActivityState([e1, e2a, e2b, e2c], policy)).toEqual({
      status: 'FAILED_RETRYABLE',
      currentExecutionId: 'e2c',
    });
    expect(projectReviewActivityState([e1, e2a, e2b, e2c, e3], policy)).toEqual({
      status: 'FAILED_FINAL',
      currentExecutionId: 'e3',
    });
  });

  test('AbortAndRevokeExecution settles in-flight SCORING cleanly and allows restart even when allowRetry=false', () => {
    const strictPolicy: RetryPolicyDTO = { allowRetry: false, maxAttempts: 1 };
    const e1Scoring = makeExec({
      id: 'e1',
      parentExecutionId: null,
      depth: 1,
      sequenceNo: 1,
      lifecycleStatus: 'SCORING',
      outcome: null,
      isRevoked: false,
    });

    // While SCORING, SYS_ADMIN and normal score viewing are blocked
    expect(() => assertCanViewExecutionScores(SYS_ADMIN_VIEWER, e1Scoring)).toThrow(DomainError);
    expect(() => assertCanViewExecutionScores(BIZ_ADMIN_VIEWER, e1Scoring)).toThrow(DomainError);

    const abortPlan = planRevokeOrAbortExecution({
      target: e1Scoring,
      allExecutions: [e1Scoring],
      retryPolicy: strictPolicy,
      reason: '打分中发现评分表维度配错，中止作废',
    });
    expect(abortPlan.mode).toBe('ABORT_AND_REVOKE');
    if (abortPlan.mode === 'ABORT_AND_REVOKE') {
      expect(abortPlan.lifecycleStatus).toBe('COMPLETED');
      expect(abortPlan.outcome).toBe('FAILED_RETRYABLE');
      expect(abortPlan.isRevoked).toBe(true);
      expect(abortPlan.submittedExpertCount).toBe(0);
      expect(abortPlan.overallScore).toEqual({ abortedBeforeCompletion: true, items: [] });
      expect(abortPlan.projectedActivityState).toEqual({
        status: 'PENDING',
        currentExecutionId: null,
      });
    }

    const e1Aborted = makeExec({
      id: 'e1',
      parentExecutionId: null,
      depth: 1,
      sequenceNo: 1,
      lifecycleStatus: 'COMPLETED',
      outcome: 'FAILED_RETRYABLE',
      isRevoked: true,
      overallScore: { abortedBeforeCompletion: true, items: [] },
    });

    // Revoked execution is viewable read-only by BIZ_ADMIN (still blocked for SYS_ADMIN)
    assertCanViewExecutionScores(BIZ_ADMIN_VIEWER, e1Aborted);
    expect(() => assertCanViewExecutionScores(SYS_ADMIN_VIEWER, e1Aborted)).toThrow(DomainError);

    // Even with allowRetry=false, restarting after abort creates a fresh root execution (depth=1, seq=2)
    const restartPrep = prepareNewExecution({
      project,
      activity: makeActivity(),
      retryPolicy: strictPolicy,
      existingExecutions: [e1Aborted],
      rubricSnapshot: baseRubric,
      experts: [makeExpert('exp1')],
      projectMemberIds: noMembers,
      startImmediately: false,
    });
    expect(restartPrep.parentExecutionId).toBeNull();
    expect(restartPrep.depth).toBe(1);
    expect(restartPrep.sequenceNo).toBe(2);
    expect(restartPrep.initialLifecycleStatus).toBe('PREPARING');
  });

  test('parallel preparation (start guard), industry avoidance, and expert replacement guards', () => {
    const preparingExec = makeExec({
      id: 'e_prep',
      lifecycleStatus: 'PREPARING',
      outcome: null,
    });
    // Cannot start with 0 experts
    expect(() =>
      assertCanStartExecution({
        project,
        activity: makeActivity(),
        execution: preparingExec,
        experts: [],
        projectMemberIds: noMembers,
      }),
    ).toThrow(DomainError);

    // Same-industry expert rejected by avoidance
    expect(() =>
      assertCanStartExecution({
        project,
        activity: makeActivity(),
        execution: preparingExec,
        experts: [makeExpert('e_same', 'IND_FIN')],
        projectMemberIds: noMembers,
      }),
    ).toThrow(DomainError);

    // Different-industry expert succeeds
    assertCanStartExecution({
      project,
      activity: makeActivity(),
      execution: preparingExec,
      experts: [makeExpert('e_ok', 'IND_TECH')],
      projectMemberIds: noMembers,
    });

    // 已提交评分的专家不能更换；未提交的可以换成不同行业的专家
    const scoringExec = makeExec({ id: 'e_sc', lifecycleStatus: 'SCORING', outcome: null });
    const oldAssign = {
      id: 'a1',
      executionId: 'e_sc',
      userId: 'e_ok',
      assignMode: 'MANUAL' as const,
      status: 'ASSIGNED' as const,
      assignedBy: 'biz_1',
      assignedAt: '',
    };
    expect(() =>
      assertCanReplaceExecutionExpert({
        execution: scoringExec,
        oldAssignment: oldAssign,
        oldSubmission: makeSubmission('e_sc', 'e_ok', 90, true),
        newExpert: makeExpert('e_new', 'IND_ENERGY'),
        project,
        projectMemberIds: noMembers,
        activeExpertIds: new Set(['e_ok']),
        reason: '更换测试',
      }),
    ).toThrow(DomainError);

    assertCanReplaceExecutionExpert({
      execution: scoringExec,
      oldAssignment: oldAssign,
      oldSubmission: undefined,
      newExpert: makeExpert('e_new', 'IND_ENERGY'),
      project,
      projectMemberIds: noMembers,
      activeExpertIds: new Set(['e_ok']),
      reason: '原专家出差无法参评',
    });
  });

  test('submit: resubmit before finalize is allowed, 409 after finalize or revoke', () => {
    const scoring = makeExec({ id: 'e_s', lifecycleStatus: 'SCORING', outcome: null });
    const assignment = makeAssignment('e_s', 'exp1');
    const score = makeSubmission('e_s', 'exp1', 90, true).score;

    // 首次提交与出分前重新提交走同一校验
    const first = validateExpertScoreSubmission({ execution: scoring, assignment, score });
    expect(first.items.find((i) => i.itemId === 'item_score')?.score).toBe(90);
    const again = validateExpertScoreSubmission({
      execution: scoring,
      assignment,
      score: makeSubmission('e_s', 'exp1', 70, true).score,
    });
    expect(again.items.find((i) => i.itemId === 'item_score')?.score).toBe(70);

    // 低于说明线没写说明：拒绝
    expect(() =>
      validateExpertScoreSubmission({
        execution: scoring,
        assignment,
        score: {
          items: [
            { itemId: 'item_score', score: 50, comment: '' },
            { itemId: 'item_veto', passed: true, comment: '' },
          ],
          overallComment: '评语',
        },
      }),
    ).toThrow(DomainError);

    // 出分后、撤回后都不能再提交
    for (const exec of [
      makeExec({ id: 'e_s', lifecycleStatus: 'COMPLETED', outcome: 'PASSED' }),
      makeExec({ id: 'e_s', lifecycleStatus: 'SCORING', outcome: null, isRevoked: true }),
    ]) {
      try {
        validateExpertScoreSubmission({ execution: exec, assignment, score });
        throw new Error('should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(DomainError);
        expect((err as DomainError).code).toBe('INVALID_STATE_TRANSITION');
        expect((err as DomainError).httpStatus).toBe(409);
      }
    }

    // 不是本次评审的有效专家
    expect(() =>
      validateExpertScoreSubmission({ execution: scoring, assignment: undefined, score }),
    ).toThrow(DomainError);
  });

  test('finalize: subjective mean, failed pass item fails the review, missing submissions and objective data', () => {
    const policy: RetryPolicyDTO = { allowRetry: true, maxAttempts: 3 };
    const scoring = makeExec({
      id: 'e_f',
      lifecycleStatus: 'SCORING',
      outcome: null,
      scoreCap: null,
    });
    const assignments = [makeAssignment('e_f', 'exp1'), makeAssignment('e_f', 'exp2')];

    // 主观得分取平均：(90 + 85) / 2 = 87.5
    const ok = completeReviewExecution({
      execution: scoring,
      allExecutions: [scoring],
      retryPolicy: policy,
      assignments,
      submissions: [
        makeSubmission('e_f', 'exp1', 90, true),
        makeSubmission('e_f', 'exp2', 85, true),
      ],
      objectiveValues: [],
    });
    expect(ok.outcome).toBe('PASSED');
    expect(ok.overallScore.subjectiveScore).toBe(87.5);
    expect(ok.overallScore.finalScore).toBe(87.5);
    expect(ok.overallScore.expertCount).toBe(2);
    expect(ok.submittedExpertCount).toBe(2);
    const veto = ok.overallScore.items.find((i) => i.itemId === 'item_veto');
    expect(veto?.votes).toEqual({ passed: 2, total: 2 });

    // 全票通过的通过项有一票不通过：分数够也不通过
    const failed = completeReviewExecution({
      execution: scoring,
      allExecutions: [scoring],
      retryPolicy: policy,
      assignments,
      submissions: [
        makeSubmission('e_f', 'exp1', 95, true),
        makeSubmission('e_f', 'exp2', 95, false),
      ],
      objectiveValues: [],
    });
    expect(failed.outcome).toBe('FAILED_RETRYABLE');
    expect(failed.overallScore.failedPassItemIds).toEqual(['item_veto']);

    // 有专家未提交
    try {
      completeReviewExecution({
        execution: scoring,
        allExecutions: [scoring],
        retryPolicy: policy,
        assignments,
        submissions: [makeSubmission('e_f', 'exp1', 90, true)],
        objectiveValues: [],
      });
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as DomainError).code).toBe('NOT_ALL_SUBMITTED');
    }

    // 含客观项但未录入：422 OBJECTIVE_DATA_INCOMPLETE
    const objExec = makeExec({
      id: 'e_o',
      lifecycleStatus: 'SCORING',
      outcome: null,
      rubricSnapshot: objectiveRubric,
    });
    try {
      completeReviewExecution({
        execution: objExec,
        allExecutions: [objExec],
        retryPolicy: policy,
        assignments: [makeAssignment('e_o', 'exp1')],
        submissions: [makeSubmission('e_o', 'exp1', 90, true)],
        objectiveValues: [],
      });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(DomainError);
      expect((err as DomainError).code).toBe('OBJECTIVE_DATA_INCOMPLETE');
      expect((err as DomainError).httpStatus).toBe(422);
    }
  });
});
