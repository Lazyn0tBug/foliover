import { describe, expect, test } from 'bun:test';
import {
  type DashboardItemRow,
  groupDashboardItems,
  summarizeDashboardItems,
} from '../src/review/dashboard.ts';

const row = (patch: Partial<DashboardItemRow>): DashboardItemRow => ({
  activityId: 'a',
  reviewId: 'r1',
  stageCode: 'INITIATION',
  projectId: 'p1',
  projectCode: 'P1',
  projectName: '项目一',
  projectSetId: 'b1',
  status: 'PENDING',
  advisory: false,
  roundCount: 0,
  scoringAssigned: 0,
  scoringSubmitted: 0,
  ...patch,
});

describe('dashboard overview (pure)', () => {
  test('summarize counts results, retries and people-only progress', () => {
    const stats = summarizeDashboardItems([
      row({ activityId: 'a1', status: 'PASSED', roundCount: 1 }),
      row({ activityId: 'a2', projectId: 'p2', status: 'FAILED_RETRYABLE', roundCount: 2 }),
      row({
        activityId: 'a3',
        projectId: 'p2',
        status: 'IN_PROGRESS',
        roundCount: 3,
        scoringAssigned: 3,
        scoringSubmitted: 2,
      }),
      row({ activityId: 'a4', projectId: 'p3', status: 'FAILED_FINAL', roundCount: 1 }),
      row({ activityId: 'a5', projectId: 'p3' }),
    ]);
    expect(stats.itemCount).toBe(5);
    expect(stats.projectCount).toBe(3);
    expect(stats.distribution).toEqual({
      PASSED: 1,
      FAILED_RETRYABLE: 1,
      FAILED_FINAL: 1,
      IN_PROGRESS: 1,
      PENDING: 1,
      CLOSED: 0,
    });
    expect(stats.retriedItemCount).toBe(2);
    expect(stats.retryCount).toBe(3);
    expect(stats.scoringItemCount).toBe(1);
    expect(stats.scoringAssigned).toBe(3);
    expect(stats.scoringSubmitted).toBe(2);
  });

  test('empty input gives zeros', () => {
    const stats = summarizeDashboardItems([]);
    expect(stats.itemCount).toBe(0);
    expect(stats.projectCount).toBe(0);
    expect(Object.values(stats.distribution).every((n) => n === 0)).toBe(true);
  });

  test('group keeps the given order and puts unknown keys last', () => {
    const groups = groupDashboardItems(
      [
        row({ activityId: 'x', projectSetId: null }),
        row({ activityId: 'y', projectSetId: 'b2', status: 'PASSED' }),
        row({ activityId: 'z', projectSetId: 'b1' }),
        row({ activityId: 'w', projectSetId: 'b9' }),
      ],
      (r) => r.projectSetId,
      ['b1', 'b2', null],
    );
    expect(groups.map((g) => g.key)).toEqual(['b1', 'b2', null, 'b9']);
    expect(groups[1]!.stats.distribution.PASSED).toBe(1);
  });
});
