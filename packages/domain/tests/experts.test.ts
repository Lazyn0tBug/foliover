import { describe, expect, test } from 'bun:test';
import {
  DomainError,
  assertExpertsSatisfyAvoidance,
  rankSuggestedExperts,
  type ExpertCandidateDTO,
  type UserRecord,
} from '../src/index.ts';

const expert = (patch: Partial<UserRecord>): UserRecord => ({
  id: 'u2',
  username: 'exp1',
  displayName: '张工',
  deptCode: 'DEPT_ARCH',
  industryCode: 'IND_FIN',
  isExpert: true,
  platformRole: 'USER',
  status: 'ACTIVE',
  failedLoginAttempts: 0,
  mustChangePwd: false,
  createdAt: '2026-01-01T00:00:00Z',
  ...patch,
});

const candidate = (
  userId: string,
  displayName: string,
  pendingCount: number,
): ExpertCandidateDTO => ({
  userId,
  displayName,
  deptCode: 'D1',
  industryCode: 'IND_FIN',
  pendingCount,
});

describe('review experts', () => {
  test('industry avoidance blocks same-industry, disabled and non-expert users', () => {
    expect(() =>
      assertExpertsSatisfyAvoidance([expert({ industryCode: 'IND_MFG' })], 'IND_MFG'),
    ).toThrow(DomainError);
    expect(() =>
      assertExpertsSatisfyAvoidance([expert({ status: 'DISABLED' })], 'IND_MFG'),
    ).toThrow(DomainError);
    expect(() => assertExpertsSatisfyAvoidance([expert({ isExpert: false })], 'IND_MFG')).toThrow(
      DomainError,
    );
    expect(() => assertExpertsSatisfyAvoidance([], 'IND_MFG')).toThrow(DomainError);
    expect(() => assertExpertsSatisfyAvoidance([expert({})], 'IND_MFG')).not.toThrow();
  });

  test('rankSuggestedExperts prefers lowest pending count with a stable tie-break', () => {
    const pool = [
      candidate('e1', '甲', 4),
      candidate('e2', '乙', 0),
      candidate('e3', '丙', 1),
      candidate('e4', '丁', 0),
    ];
    const first = rankSuggestedExperts(pool, 3).map((r) => r.userId);
    expect(first.slice(0, 2).sort()).toEqual(['e2', 'e4']);
    expect(first[2]).toBe('e3');
    expect(rankSuggestedExperts([...pool].reverse(), 3).map((r) => r.userId)).toEqual(first);
  });

  test('rankSuggestedExperts honours exclusions and returns what is available', () => {
    const pool = [candidate('e1', '甲', 0), candidate('e2', '乙', 1)];
    expect(rankSuggestedExperts(pool, 5, new Set(['e1'])).map((r) => r.userId)).toEqual(['e2']);
    expect(() => rankSuggestedExperts(pool, 0)).toThrow(DomainError);
  });
});
