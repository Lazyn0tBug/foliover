import { describe, expect, test } from 'bun:test';
import {
  STAGES,
  currentStage,
  findStage,
  matchesProgressFilter,
  projectOutcome,
  projectProgressOf,
  projectRecordFromReviewItems,
  requireStage,
  type ProjectRecord,
  type StageReviewItemResult,
} from '../src/research/stages.ts';

const blank: ProjectRecord = {
  initiation: null,
  initiationTerminated: false,
  systemDesignPassed: false,
  initialTestConfirmed: false,
  initialReviewConfirmed: false,
  finalReviewConfirmed: false,
  deliveryCompleted: false,
  researchTerminated: false,
};

const progressOf = (
  items: StageReviewItemResult[],
  registered?: {
    researchTerminated?: boolean;
    initiation?: 'INITIATED' | 'NOT_INITIATED' | null;
    initiationTerminated?: boolean;
    initialTestConfirmed?: boolean;
  },
) => projectProgressOf(projectRecordFromReviewItems(items, registered));

describe('five fixed stages', () => {
  test('立项、日常管理、初验、终验、交付, in this order', () => {
    expect(STAGES.map((s) => s.name)).toEqual(['立项', '日常管理', '初验', '终验', '交付']);
    expect(STAGES.map((s) => s.sortOrder)).toEqual([1, 2, 3, 4, 5]);
  });

  test('an unknown stage code is rejected', () => {
    expect(findStage('DESIGN')).toBeUndefined();
    expect(requireStage('DAILY').name).toBe('日常管理');
    expect(() => requireStage('PRE_ACCEPTANCE')).toThrow();
  });
});

describe('current stage and outcome follow the confirmations', () => {
  test('each confirmation moves the project to the next stage', () => {
    expect(currentStage(blank)).toBe('INITIATION');
    const initiated = { ...blank, initiation: 'INITIATED' as const };
    expect(currentStage(initiated)).toBe('DAILY');
    const designed = { ...initiated, systemDesignPassed: true };
    expect(currentStage(designed)).toBe('INITIAL_ACCEPTANCE');
    const initialDone = {
      ...designed,
      initialTestConfirmed: true,
      initialReviewConfirmed: true,
    };
    expect(currentStage(initialDone)).toBe('FINAL_ACCEPTANCE');
    const finalDone = { ...initialDone, finalReviewConfirmed: true };
    expect(currentStage(finalDone)).toBe('DELIVERY');
    expect(projectOutcome(finalDone)).toBe('ONGOING');
  });

  test('the three outcomes: delivered, not initiated, terminated', () => {
    expect(projectOutcome({ ...blank, initiation: 'INITIATED', deliveryCompleted: true })).toBe(
      'DELIVERED',
    );
    expect(projectOutcome({ ...blank, initiation: 'NOT_INITIATED' })).toBe('NOT_INITIATED');
    expect(projectOutcome({ ...blank, initiationTerminated: true })).toBe('NOT_INITIATED');
    expect(projectOutcome({ ...blank, initiation: 'INITIATED', researchTerminated: true })).toBe(
      'TERMINATED',
    );
    expect(
      currentStage({ ...blank, initiation: 'INITIATED', researchTerminated: true }),
    ).toBeNull();
  });
});

describe('until the confirmations exist, review item results stand in for them', () => {
  test('a new project is at 立项', () => {
    expect(progressOf([])).toEqual({ stageCode: 'INITIATION', outcome: 'ONGOING', label: '立项' });
  });

  test('a passed review item at a stage moves the project past it after initiation confirmation', () => {
    // 仅立项评审通过不进入日常管理，须以立项确认为准
    expect(progressOf([{ stageCode: 'INITIATION', status: 'PASSED' }]).stageCode).toBe(
      'INITIATION',
    );
    expect(progressOf([], { initiation: 'INITIATED' }).stageCode).toBe('DAILY');
    // 仅初验评审通过不进入终验，须同时完成初验测试确认
    expect(
      progressOf(
        [
          { stageCode: 'DAILY', status: 'PASSED' },
          { stageCode: 'INITIAL_ACCEPTANCE', status: 'PASSED' },
        ],
        { initiation: 'INITIATED' },
      ).stageCode,
    ).toBe('INITIAL_ACCEPTANCE');
    expect(
      progressOf(
        [
          { stageCode: 'DAILY', status: 'PASSED' },
          { stageCode: 'INITIAL_ACCEPTANCE', status: 'PASSED' },
        ],
        { initiation: 'INITIATED', initialTestConfirmed: true },
      ).stageCode,
    ).toBe('FINAL_ACCEPTANCE');
    expect(
      progressOf(
        [
          { stageCode: 'DAILY', status: 'PASSED' },
          { stageCode: 'INITIAL_ACCEPTANCE', status: 'PASSED' },
          { stageCode: 'FINAL_ACCEPTANCE', status: 'PASSED' },
        ],
        { initiation: 'INITIATED', initialTestConfirmed: true },
      ).label,
    ).toBe('交付');
    // 系统设计评审没有通过时，初验评审通过也不会越过日常管理
    expect(
      progressOf([{ stageCode: 'INITIAL_ACCEPTANCE', status: 'PASSED' }], {
        initiation: 'INITIATED',
      }).stageCode,
    ).toBe('DAILY');
  });

  test('review results never end initiation; the initiation task records a return or withdrawal', () => {
    // 立项评审次数用尽仍未通过，项目仍在立项环节
    expect(progressOf([{ stageCode: 'INITIATION', status: 'FAILED_FINAL' }])).toEqual({
      stageCode: 'INITIATION',
      outcome: 'ONGOING',
      label: '立项',
    });
    expect(
      progressOf([{ stageCode: 'INITIATION', status: 'FAILED_FINAL' }], {
        initiationTerminated: true,
      }),
    ).toEqual({
      stageCode: null,
      outcome: 'NOT_INITIATED',
      label: '未立项',
    });
  });

  test('advisory review items decide neither stage nor outcome', () => {
    // 建议性评审通过不算立项，也不影响结局
    expect(progressOf([{ stageCode: 'INITIATION', status: 'PASSED', advisory: true }])).toEqual({
      stageCode: 'INITIATION',
      outcome: 'ONGOING',
      label: '立项',
    });
    expect(
      progressOf([{ stageCode: 'DAILY', status: 'FAILED_FINAL', advisory: true }], {
        initiation: 'INITIATED',
      }).outcome,
    ).toBe('ONGOING');
  });

  test('rounds exhausted keeps the project at its stage; research termination is registered, not derived', () => {
    expect(
      progressOf(
        [
          { stageCode: 'DAILY', status: 'PASSED' },
          { stageCode: 'INITIAL_ACCEPTANCE', status: 'FAILED_FINAL' },
        ],
        { initiation: 'INITIATED' },
      ),
    ).toEqual({ stageCode: 'INITIAL_ACCEPTANCE', outcome: 'ONGOING', label: '初验' });
  });

  test('delivery is never derived from review items', () => {
    const p = progressOf(
      STAGES.map((s) => ({ stageCode: s.stageCode, status: 'PASSED' as const })),
      { initiation: 'INITIATED', initialTestConfirmed: true },
    );
    expect(p.outcome).toBe('ONGOING');
    expect(p.stageCode).toBe('DELIVERY');
  });
});

describe('progress filter', () => {
  test('a stage code matches ongoing projects at that stage; an outcome code matches that outcome', () => {
    const daily = progressOf([], { initiation: 'INITIATED' });
    const notInitiated = projectProgressOf({ ...blank, initiation: 'NOT_INITIATED' });
    expect(matchesProgressFilter(daily, 'DAILY')).toBe(true);
    expect(matchesProgressFilter(daily, 'INITIATION')).toBe(false);
    expect(matchesProgressFilter(notInitiated, 'NOT_INITIATED')).toBe(true);
    expect(matchesProgressFilter(notInitiated, 'INITIATION')).toBe(false);
    expect(matchesProgressFilter(daily, '')).toBe(true);
  });
});
