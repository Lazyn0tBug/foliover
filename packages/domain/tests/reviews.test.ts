import { describe, expect, test } from 'bun:test';
import type { Activity, Review, ReviewExecution, ReviewKind } from '../src/index.ts';
import {
  assertCanChangeReviewRules,
  assertCanCloseReview,
  assertExecutionKeepsReviewRubric,
  hasReviewItemStarted,
  nextReviewCode,
  normalizeReviewTitle,
  planReviewProjects,
} from '../src/index.ts';

const review = (over: Partial<Review> = {}): Review => ({
  id: 'rv1',
  reviewCode: 'RV-2026-001',
  title: '第一批立项评审',
  kindCode: 'INIT_REVIEW',
  stageCode: 'INITIATION',
  rubricId: 'r1',
  retryPolicy: { allowRetry: true, maxAttempts: 3, attemptScoreCaps: [] },
  materials: [],
  status: 'PLANNING',
  createdBy: 'u1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});

const kind = (over: Partial<ReviewKind> = {}): ReviewKind => ({
  kindCode: 'INIT_REVIEW',
  name: '立项评审',
  stageCode: 'INITIATION',
  defaultRetryPolicy: { allowRetry: true, maxAttempts: 3, attemptScoreCaps: [] },
  allowLateJoin: true,
  sortOrder: 1,
  isActive: true,
  revision: 1,
  ...over,
});

const item = (id: string, projectId: string, status: Activity['status'] = 'PENDING') =>
  ({ id, projectId, title: `项 ${id}`, status }) as Activity;

const exec = (lifecycleStatus: ReviewExecution['lifecycleStatus']) =>
  ({ id: 'e', lifecycleStatus }) as ReviewExecution;

describe('review basics', () => {
  test('codes count up within the year and restart in a new year', () => {
    expect(nextReviewCode([], 2026)).toBe('RV-2026-001');
    expect(nextReviewCode(['RV-2026-001', 'RV-2026-007', 'RV-2025-020'], 2026)).toBe('RV-2026-008');
    expect(nextReviewCode(['RV-2026-003'], 2027)).toBe('RV-2027-001');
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
  test('rubric and retry change only while planning', () => {
    expect(() => assertCanChangeReviewRules(review())).not.toThrow();
    expect(() => assertCanChangeReviewRules(review({ status: 'IN_PROGRESS' }))).toThrow('已开评');
    expect(() => assertCanChangeReviewRules(review({ status: 'CLOSED' }))).toThrow('已关闭');
  });

  test('executions keep the review rubric', () => {
    const r = review();
    expect(() => assertExecutionKeepsReviewRubric(r, {})).not.toThrow();
    expect(() => assertExecutionKeepsReviewRubric(r, { rubricId: 'r1' })).not.toThrow();
    expect(() => assertExecutionKeepsReviewRubric(r, { rubricId: 'r2' })).toThrow();
    expect(() => assertExecutionKeepsReviewRubric(r, { rubricSnapshot: {} })).toThrow();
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
