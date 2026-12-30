import { describe, expect, test } from 'bun:test';
import {
  assertCanSchedule,
  normalizeSessionFields,
  planCancelItem,
  requireOpenItem,
  sessionItemStatus,
  sessionStatus,
  type ReviewSessionItem,
} from '../src/review/sessions.ts';

const item = (patch: Partial<ReviewSessionItem> = {}): ReviewSessionItem => ({
  id: 'i1',
  sessionId: 's1',
  activityId: 'a1',
  plannedAt: null,
  executionId: null,
  startedAt: null,
  cancelledAt: null,
  cancelledBy: null,
  cancelReason: null,
  createdBy: 'u1',
  createdAt: '2026-12-30T00:00:00.000Z',
  ...patch,
});

describe('评审会与日程的状态', () => {
  test('日程：取消、等开评、打分中、出分后（作废照旧）', () => {
    expect(sessionItemStatus(item({ cancelledAt: 'x' }), undefined)).toBe('CANCELLED');
    expect(sessionItemStatus(item(), undefined)).toBe('SCHEDULED');
    expect(sessionItemStatus(item({ executionId: 'e' }), { lifecycleStatus: 'SCORING' })).toBe(
      'IN_PROGRESS',
    );
    expect(sessionItemStatus(item({ executionId: 'e' }), { lifecycleStatus: 'COMPLETED' })).toBe(
      'DONE',
    );
  });

  test('一场：未取消的都完成才完成；全部取消或空的仍是已安排', () => {
    expect(sessionStatus(['DONE', 'CANCELLED', 'DONE'])).toBe('DONE');
    expect(sessionStatus(['DONE', 'SCHEDULED'])).toBe('IN_PROGRESS');
    expect(sessionStatus(['SCHEDULED', 'CANCELLED'])).toBe('SCHEDULED');
    expect(sessionStatus(['CANCELLED'])).toBe('SCHEDULED');
    expect(sessionStatus([])).toBe('SCHEDULED');
  });
});

describe('排日程、取消与开评', () => {
  const base = {
    sessionStatus: 'SCHEDULED' as const,
    activity: { id: 'a1', reviewId: 'r1', status: 'PENDING' },
    reviewId: 'r1',
    openItemElsewhere: false,
    hasScoringRound: false,
  };
  test('别的评审的、已完成的一场、有结论的、在等开评的、打分中的都不能排', () => {
    expect(() => assertCanSchedule(base)).not.toThrow();
    expect(() => assertCanSchedule({ ...base, reviewId: 'r2' })).toThrow('本评审');
    expect(() => assertCanSchedule({ ...base, sessionStatus: 'DONE' })).toThrow('已完成');
    expect(() =>
      assertCanSchedule({ ...base, activity: { ...base.activity, status: 'PASSED' } }),
    ).toThrow('结论');
    expect(() => assertCanSchedule({ ...base, openItemElsewhere: true })).toThrow('取消那条');
    expect(() => assertCanSchedule({ ...base, hasScoringRound: true })).toThrow('打分');
  });

  test('取消须填原因；已开评、已取消的不能取消', () => {
    expect(planCancelItem(item(), ' 改期 ')).toEqual({ reason: '改期' });
    expect(() => planCancelItem(item(), '')).toThrow('取消原因');
    expect(() => planCancelItem(item({ executionId: 'e' }), '改期')).toThrow('已经开评');
    expect(() => planCancelItem(item({ cancelledAt: 'x' }), '改期')).toThrow('已经取消');
  });

  test('开评要有等开评的日程', () => {
    expect(() => requireOpenItem([item({ executionId: 'e' }), item({ cancelledAt: 'x' })])).toThrow(
      '评审会',
    );
    expect(requireOpenItem([item({ executionId: 'e' }), item({ id: 'i2' })]).id).toBe('i2');
  });

  test('评审会各项：名称必填，时间整理成 ISO，方式只认线下线上', () => {
    expect(
      normalizeSessionFields({ title: ' 首场 ', scheduledAt: '2027-01-10T10:00:00+09:00' }),
    ).toEqual({ title: '首场', scheduledAt: '2027-01-10T01:00:00.000Z' });
    expect(() => normalizeSessionFields({ title: '' })).toThrow('评审会名称');
    expect(() => normalizeSessionFields({ scheduledAt: '明天' })).toThrow('时间');
    expect(() => normalizeSessionFields({ mode: 'PHONE' })).toThrow('线下或线上');
    expect(normalizeSessionFields({ mode: '' })).toEqual({ mode: null });
  });
});
