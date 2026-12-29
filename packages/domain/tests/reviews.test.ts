import { describe, expect, test } from 'bun:test';
import type {
  Activity,
  Review,
  ReviewExecution,
  ReviewKind,
  RubricBaseline,
  RubricModel,
} from '../src/index.ts';
import {
  assertBaselineSelectable,
  assertCanCloseReview,
  assertExecutionKeepsReviewRubric,
  assertReviewRubricEditable,
  assertReviewRubricReady,
  assertRubricNotBound,
  formatReviewCode,
  hasReviewItemStarted,
  isBaselineConfirmed,
  normalizeReviewTitle,
  planReviewProjects,
} from '../src/index.ts';

const review = (over: Partial<Review> = {}): Review => ({
  id: 'rv1',
  reviewCode: 'RV-2026-001',
  title: '第一批立项评审',
  kindCode: 'INIT_REVIEW',
  stageCode: 'INITIATION',
  derivedFromReviewId: null,
  materials: [],
  dispatchParams: null,
  status: 'PLANNING',
  createdBy: 'u1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});

const baseline = (over: Partial<RubricBaseline> = {}): RubricBaseline => ({
  id: 'b1',
  rubricId: 'r1',
  code: 'RB-1',
  name: '立项评分表',
  kind: 'REVIEW',
  reviewId: 'rv1',
  frozenAt: null,
  revision: 2,
  confirmedBy: null,
  confirmedAt: null,
  confirmedRevision: null,
  copiedFromBaselineId: null,
  sourceType: 'CLONE',
  sourceMetaJson: {},
  schemaJson: { dimensions: [], verdictRule: {} } as unknown as RubricBaseline['schemaJson'],
  sopMarkdown: '',
  createdBy: 'u1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});

const kind = (over: Partial<ReviewKind> = {}): ReviewKind => ({
  kindCode: 'INIT_REVIEW',
  name: '立项评审',
  stageCode: 'INITIATION',
  allowLateJoin: true,
  sortOrder: 1,
  isActive: true,
  defaultReviewModelId: null,
  defaultRubricId: null,
  ...over,
});

const item = (id: string, projectId: string, status: Activity['status'] = 'PENDING') =>
  ({ id, projectId, title: `项 ${id}`, status }) as Activity;

const exec = (lifecycleStatus: ReviewExecution['lifecycleStatus']) =>
  ({ id: 'e', lifecycleStatus }) as ReviewExecution;

describe('review basics', () => {
  test('codes are the year and a three-digit sequence from the counter', () => {
    expect(formatReviewCode(2026, 1)).toBe('RV-2026-001');
    expect(formatReviewCode(2026, 8)).toBe('RV-2026-008');
    expect(formatReviewCode(2027, 1234)).toBe('RV-2027-1234');
    expect(() => formatReviewCode(2026, 0)).toThrow();
    expect(() => formatReviewCode(2026, 1.5)).toThrow();
  });

  test('titles are trimmed and limited to 100 characters', () => {
    expect(normalizeReviewTitle('  设计评审 ')).toBe('设计评审');
    expect(() => normalizeReviewTitle(' ')).toThrow();
    expect(() => normalizeReviewTitle('x'.repeat(101))).toThrow();
  });

  test('an item has started once any execution leaves preparing', () => {
    expect(hasReviewItemStarted([])).toBe(false);
    expect(hasReviewItemStarted([exec('PREPARING')])).toBe(false);
    expect(hasReviewItemStarted([exec('PREPARING'), exec('SCORING')])).toBe(true);
  });
});

describe('review rules', () => {
  test('the rubric changes only while planning', () => {
    expect(() => assertReviewRubricEditable(review())).not.toThrow();
    expect(() => assertReviewRubricEditable(review({ status: 'IN_PROGRESS' }))).toThrow('已开评');
    expect(() => assertReviewRubricEditable(review({ status: 'CLOSED' }))).toThrow();
  });

  test('only initial or frozen baselines can be selected', () => {
    expect(() =>
      assertBaselineSelectable(baseline({ kind: 'INITIAL', reviewId: null })),
    ).not.toThrow();
    expect(() =>
      assertBaselineSelectable(baseline({ frozenAt: '2026-02-01T00:00:00Z' })),
    ).not.toThrow();
    expect(() => assertBaselineSelectable(baseline())).toThrow('临时基线');
  });

  test('a confirmation holds only for the revision it confirmed', () => {
    expect(isBaselineConfirmed(baseline())).toBe(false);
    expect(isBaselineConfirmed(baseline({ confirmedRevision: 2 }))).toBe(true);
    expect(isBaselineConfirmed(baseline({ confirmedRevision: 1 }))).toBe(false);
    expect(() => assertReviewRubricReady(review(), baseline({ confirmedRevision: 1 }))).toThrow(
      '尚未确认',
    );
    expect(() => assertReviewRubricReady(review(), undefined)).toThrow('还没有选用');
    expect(() => assertReviewRubricReady(undefined, undefined)).not.toThrow();
  });

  test('a model bound to a review is read-only', () => {
    const model: RubricModel = {
      id: 'r1',
      code: 'RB-1',
      name: '立项评分表',
      boundReviewId: null,
      createdBy: 'u1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    expect(() => assertRubricNotBound(model)).not.toThrow();
    expect(() => assertRubricNotBound({ ...model, boundReviewId: 'rv1' })).toThrow('绑定');
  });

  test('executions keep the review rubric', () => {
    expect(() => assertExecutionKeepsReviewRubric('b1', {})).not.toThrow();
    expect(() => assertExecutionKeepsReviewRubric('b1', { baselineId: 'b1' })).not.toThrow();
    expect(() => assertExecutionKeepsReviewRubric('b1', { baselineId: 'b2' })).toThrow();
    expect(() => assertExecutionKeepsReviewRubric('b1', { rubricSnapshot: {} })).toThrow();
  });

  test('close needs every item finished', () => {
    const r = review({ status: 'IN_PROGRESS' });
    expect(() =>
      assertCanCloseReview(r, [item('a', 'p1', 'PASSED'), item('b', 'p2', 'FAILED_RETRYABLE')]),
    ).toThrow('1 个');
    expect(() =>
      assertCanCloseReview(r, [item('a', 'p1', 'PASSED'), item('b', 'p2', 'FAILED_FINAL')]),
    ).not.toThrow();
  });
});

describe('review projects', () => {
  const items = [item('a', 'p1'), item('b', 'p2')];

  test('plans additions and removals against the target list', () => {
    const plan = planReviewProjects({
      review: review(),
      kind: kind(),
      items,
      executionsByItem: new Map([['b', [exec('PREPARING')]]]),
      targetProjectIds: ['p1', 'p3'],
    });
    expect(plan.addProjectIds).toEqual(['p3']);
    expect(plan.removeItems.map((i) => i.id)).toEqual(['b']);
  });

  test('a started item cannot be removed', () => {
    expect(() =>
      planReviewProjects({
        review: review({ status: 'IN_PROGRESS' }),
        kind: kind(),
        items,
        executionsByItem: new Map([['b', [exec('SCORING')]]]),
        targetProjectIds: ['p1'],
      }),
    ).toThrow('已开评');
  });

  test('late join follows the review kind', () => {
    const base = {
      review: review({ status: 'IN_PROGRESS' }),
      items,
      executionsByItem: new Map(),
      targetProjectIds: ['p1', 'p2', 'p3'],
    };
    expect(planReviewProjects({ ...base, kind: kind() }).addProjectIds).toEqual(['p3']);
    expect(() =>
      planReviewProjects({
        ...base,
        kind: kind({ kindCode: 'DESIGN_REVIEW', name: '设计评审', allowLateJoin: false }),
      }),
    ).toThrow('不允许中途加入');
  });
});
