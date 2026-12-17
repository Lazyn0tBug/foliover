import { describe, expect, test } from 'bun:test';
import type { Activity, Review, ReviewExecution, ReviewKind } from '../src/index.ts';
import {
  activeRubricLockHolder,
  assertCanCloseReview,
  assertExecutionKeepsReviewRubric,
  assertReviewRubricEditable,
  assertRubricEditLockHeld,
  canTakeRubricEditLock,
  formatReviewCode,
  hasReviewItemStarted,
  normalizeReviewTitle,
  planReviewProjects,
  rubricEditLockExpiry,
} from '../src/index.ts';

const review = (over: Partial<Review> = {}): Review => ({
  id: 'rv1',
  reviewCode: 'RV-2026-001',
  title: '第一批立项评审',
  kindCode: 'INIT_REVIEW',
  stageCode: 'INITIATION',
  rubricId: 'r1',
  rubricOwned: false,
  rubricConfirmedBy: null,
  rubricConfirmedAt: null,
  derivedFromReviewId: null,
  rubricLockUserId: null,
  rubricLockExpiresAt: null,
  materials: [],
  dispatchParams: null,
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

  test('the edit lock: free, held, expired, and the same user in several pages', () => {
    const now = new Date('2026-12-16T10:00:00Z');
    const held = review({
      rubricLockUserId: 'u1',
      rubricLockExpiresAt: rubricEditLockExpiry(new Date('2026-12-16T09:45:00Z')),
    });
    const expired = review({
      rubricLockUserId: 'u1',
      rubricLockExpiresAt: '2026-12-16T09:59:59.000Z',
    });
    expect(rubricEditLockExpiry(now)).toBe('2026-12-16T10:30:00.000Z');

    expect(activeRubricLockHolder(review(), now)).toBeNull();
    expect(canTakeRubricEditLock(review(), 'u2', now)).toBe(true);
    expect(() => assertRubricEditLockHeld(review(), 'u1', now)).toThrow('未取得');

    expect(activeRubricLockHolder(held, now)).toBe('u1');
    expect(canTakeRubricEditLock(held, 'u1', now)).toBe(true);
    expect(canTakeRubricEditLock(held, 'u2', now)).toBe(false);
    expect(() => assertRubricEditLockHeld(held, 'u1', now)).not.toThrow();
    expect(() => assertRubricEditLockHeld(held, 'u2', now)).toThrow('正在修改');

    expect(activeRubricLockHolder(expired, now)).toBeNull();
    expect(canTakeRubricEditLock(expired, 'u2', now)).toBe(true);
    expect(() => assertRubricEditLockHeld(expired, 'u1', now)).toThrow();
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
