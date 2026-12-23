import { describe, expect, test } from 'bun:test';
import {
  checkAction,
  checkResearchInvariants,
  closeRetry,
  completeDeliverySummary,
  createProject,
  currentGateStage,
  isInDailyManagement,
  isStagePassed,
  revokeExecution,
  type ResearchSnapshot,
  type StageRef,
} from '../src/index.ts';

const stages: StageRef[] = [
  { stageCode: 'INITIATION', sortOrder: 1, stageType: 'GATE', exitRule: 'REQUIRED_REVIEWS' },
  { stageCode: 'DAILY', sortOrder: 2, stageType: 'CONTINUOUS', exitRule: 'NONE' },
  {
    stageCode: 'INITIAL_ACCEPTANCE',
    sortOrder: 3,
    stageType: 'GATE',
    exitRule: 'REQUIRED_REVIEWS',
  },
  { stageCode: 'FINAL_ACCEPTANCE', sortOrder: 4, stageType: 'GATE', exitRule: 'REQUIRED_REVIEWS' },
  { stageCode: 'DELIVERY', sortOrder: 5, stageType: 'GATE', exitRule: 'DELIVERY_SUMMARY' },
];

describe('环节通过与当前环节', () => {
  test('必需评审都「通过且结束」才通过；有一个没结束、或还没有必需评审，都不通过', () => {
    const stage = { exitRule: 'REQUIRED_REVIEWS' as const };
    const both = [
      { kindCode: 'SETUP_TECH', passedAndEnded: true },
      { kindCode: 'SETUP_BIZ', passedAndEnded: true },
    ];
    expect(isStagePassed({ stage, requiredReviews: both, deliverySummaryDone: false })).toBe(true);
    expect(
      isStagePassed({
        stage,
        requiredReviews: [both[0], { kindCode: 'SETUP_BIZ', passedAndEnded: false }],
        deliverySummaryDone: false,
      }),
    ).toBe(false);
    expect(isStagePassed({ stage, requiredReviews: [], deliverySummaryDone: false })).toBe(false);
  });

  test('交付以交付材料汇总完成为准；持续环节没有结束点', () => {
    expect(
      isStagePassed({
        stage: { exitRule: 'DELIVERY_SUMMARY' },
        requiredReviews: [],
        deliverySummaryDone: true,
      }),
    ).toBe(true);
    expect(
      isStagePassed({
        stage: { exitRule: 'NONE' },
        requiredReviews: [],
        deliverySummaryDone: true,
      }),
    ).toBe(false);
  });

  test('当前环节是第一个没通过的关口环节，日常管理不参与；全部通过为已交付', () => {
    expect(currentGateStage(stages, new Set())).toBe('INITIATION');
    expect(currentGateStage(stages, new Set(['INITIATION']))).toBe('INITIAL_ACCEPTANCE');
    expect(
      currentGateStage(stages, new Set(['INITIATION', 'INITIAL_ACCEPTANCE', 'FINAL_ACCEPTANCE'])),
    ).toBe('DELIVERY');
    expect(
      currentGateStage(
        stages,
        new Set(['INITIATION', 'INITIAL_ACCEPTANCE', 'FINAL_ACCEPTANCE', 'DELIVERY']),
      ),
    ).toBe('DELIVERED');
  });

  test('立项通过到终验通过之间处在日常管理中', () => {
    expect(isInDailyManagement({ initiationPassed: false, finalAcceptancePassed: false })).toBe(
      false,
    );
    expect(isInDailyManagement({ initiationPassed: true, finalAcceptancePassed: false })).toBe(
      true,
    );
    expect(isInDailyManagement({ initiationPassed: true, finalAcceptancePassed: true })).toBe(
      false,
    );
  });
});

describe('研发管理域的不变量', () => {
  const valid: ResearchSnapshot = {
    stages,
    projectSets: [{ id: 'set25a' }, { id: 'set25b' }],
    projects: [
      { id: 'p1', projectSetId: 'set25a' },
      { id: 'p9', projectSetId: 'set25b' },
    ],
    monthlyChecks: [
      { id: 'm1', projectSetId: 'set25a', month: '2026-11' },
      { id: 'm2', projectSetId: 'set25a', month: '2026-12' },
    ],
    monthlyReports: [{ id: 'r1', monthlyCheckId: 'm1', projectId: 'p1' }],
  };

  test('合法快照全部成立', () => {
    expect(checkResearchInvariants(valid)).toEqual([]);
  });

  test('逐条发现违反之处', () => {
    const found = checkResearchInvariants({
      stages: [
        ...stages,
        { stageCode: 'EXTRA', sortOrder: 5, stageType: 'CONTINUOUS', exitRule: 'REQUIRED_REVIEWS' },
      ],
      projectSets: valid.projectSets,
      projects: [...valid.projects, { id: 'p-orphan', projectSetId: 'gone' }],
      monthlyChecks: [
        ...valid.monthlyChecks,
        { id: 'm-dup', projectSetId: 'set25a', month: '2026-12' },
      ],
      monthlyReports: [
        ...valid.monthlyReports,
        { id: 'r-dup', monthlyCheckId: 'm1', projectId: 'p1' },
        { id: 'r-cross', monthlyCheckId: 'm1', projectId: 'p9' },
      ],
    }).map((x) => x.invariant);
    expect(new Set(found)).toEqual(
      new Set([
        'stagesStrictlyOrdered',
        'projectInOneSet',
        'monthlyCheckUniquePerSetAndMonth',
        'monthlyReportInCheckSet',
        'monthlyReportUniquePerCheckAndProject',
      ]),
    );
  });
});

describe('研发管理与评审的动作', () => {
  test('建立项目必须先有项目集', () => {
    const r = checkAction(createProject, {
      codeTaken: false,
      projectSetExists: false,
      ownerHasAccount: true,
    });
    expect(r.allowed).toBe(false);
    expect(r.blocked.map((b) => b.id)).toEqual(['setExists']);
  });

  test('初验、终验的评审活动不允许撤回', () => {
    const r = checkAction(revokeExecution, {
      activityAllowsRevoke: false,
      isMainChainLeaf: true,
      reasonGiven: true,
    });
    expect(r.blocked.map((b) => b.id)).toEqual(['revokeAllowed']);
  });

  test('终止再评只对未通过可再评的评审项，且要填原因', () => {
    expect(checkAction(closeRetry, { resultRetryable: true, reasonGiven: true }).allowed).toBe(
      true,
    );
    expect(
      checkAction(closeRetry, { resultRetryable: false, reasonGiven: false }).blocked.map(
        (b) => b.id,
      ),
    ).toEqual(['retryable', 'reasonGiven']);
  });

  test('交付材料汇总要求终验已通过；汇总不全只提示', () => {
    const r = checkAction(completeDeliverySummary, {
      finalAcceptancePassed: true,
      missingDeliveryItems: ['2026-11 月报'],
    });
    expect(r.allowed).toBe(true);
    expect(r.warnings.map((w) => w.id)).toEqual(['itemsComplete']);
  });
});
