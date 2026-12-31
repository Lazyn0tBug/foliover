import { describe, expect, test } from 'bun:test';
import { evaluateReviewStartReadiness } from '../src/review/readiness.ts';
import { explainProjectStage, type ProjectRecord } from '../src/research/stages.ts';

function baseRecord(overrides: Partial<ProjectRecord> = {}): ProjectRecord {
  return {
    initiation: null,
    initiationTerminated: false,
    researchTerminated: false,
    systemDesignPassed: false,
    initialTestConfirmed: false,
    initialReviewConfirmed: false,
    finalReviewConfirmed: false,
    deliveryCompleted: false,
    ...overrides,
  };
}

describe('evaluateReviewStartReadiness', () => {
  test('returns ready when all prerequisites are satisfied', () => {
    const res = evaluateReviewStartReadiness({
      reviewStatus: 'PLANNING',
      hasReviewModel: true,
      reviewModelActive: true,
      hasBaseline: true,
      baselineConfirmed: true,
      expertCount: 2,
      hasOpenSchedule: true,
      objectiveTotal: 3,
      objectiveEntered: 3,
    });
    expect(res.ready).toBe(true);
    expect(res.blockers).toEqual([]);
  });

  test('reports structured blockers for each missing prerequisite', () => {
    const res = evaluateReviewStartReadiness({
      reviewStatus: 'PLANNING',
      hasReviewModel: false,
      reviewModelActive: false,
      hasBaseline: true,
      baselineConfirmed: false,
      expertCount: 0,
      hasOpenSchedule: false,
      objectiveTotal: 2,
      objectiveEntered: 1,
    });
    expect(res.ready).toBe(false);
    expect(res.blockers.map((b) => b.code)).toEqual([
      'REVIEW_MODEL_MISSING',
      'RUBRIC_NOT_CONFIRMED',
      'EXPERTS_NOT_DISPATCHED',
      'SESSION_NOT_SCHEDULED',
      'OBJECTIVE_DATA_INCOMPLETE',
    ]);
  });

  test('reports inactive review model only while planning and closed status when closed', () => {
    const inactive = evaluateReviewStartReadiness({
      reviewStatus: 'PLANNING',
      hasReviewModel: true,
      reviewModelActive: false,
      hasBaseline: true,
      baselineConfirmed: true,
      expertCount: 1,
      hasOpenSchedule: true,
    });
    expect(inactive.blockers.map((b) => b.code)).toEqual(['REVIEW_MODEL_INACTIVE']);

    const closed = evaluateReviewStartReadiness({
      reviewStatus: 'CLOSED',
      hasReviewModel: true,
      reviewModelActive: false,
      hasBaseline: true,
      baselineConfirmed: true,
      expertCount: 1,
      hasOpenSchedule: true,
    });
    expect(closed.blockers.map((b) => b.code)).toEqual(['REVIEW_CLOSED']);
  });
});

describe('explainProjectStage', () => {
  test('explains all five active stages and their next gates', () => {
    expect(explainProjectStage(baseRecord())).toMatchObject({
      stageCode: 'INITIATION',
      nextGate: '立项确认',
    });
    expect(explainProjectStage(baseRecord({ initiation: 'INITIATED' }))).toMatchObject({
      stageCode: 'DAILY',
      nextGate: '系统设计评审确认',
    });
    expect(
      explainProjectStage(
        baseRecord({
          initiation: 'INITIATED',
          systemDesignPassed: true,
          initialTestConfirmed: true,
        }),
      ),
    ).toMatchObject({
      stageCode: 'INITIAL_ACCEPTANCE',
      nextGate: '初验评审确认',
    });
    expect(
      explainProjectStage(
        baseRecord({
          initiation: 'INITIATED',
          systemDesignPassed: true,
          initialTestConfirmed: true,
          initialReviewConfirmed: true,
        }),
      ),
    ).toMatchObject({
      stageCode: 'FINAL_ACCEPTANCE',
      nextGate: '终验评审确认',
    });
    expect(
      explainProjectStage(
        baseRecord({
          initiation: 'INITIATED',
          systemDesignPassed: true,
          initialTestConfirmed: true,
          initialReviewConfirmed: true,
          finalReviewConfirmed: true,
        }),
      ),
    ).toMatchObject({
      stageCode: 'DELIVERY',
      nextGate: '交付确认',
    });
  });

  test('explains terminal outcomes with null nextGate', () => {
    expect(explainProjectStage(baseRecord({ researchTerminated: true }))).toMatchObject({
      outcome: 'TERMINATED',
      stageCode: null,
      nextGate: null,
    });
    expect(explainProjectStage(baseRecord({ initiationTerminated: true }))).toMatchObject({
      outcome: 'NOT_INITIATED',
      stageCode: null,
      nextGate: null,
    });
    expect(
      explainProjectStage(baseRecord({ initiation: 'INITIATED', deliveryCompleted: true })),
    ).toMatchObject({
      outcome: 'DELIVERED',
      stageCode: null,
      nextGate: null,
    });
  });
});
