import { describe, expect, test } from 'bun:test';
import {
  DomainError,
  assertExpertsSatisfyAvoidance,
  excludeConflictingCandidates,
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
  accountKind: 'PERSON',
  isLeader: false,
  isBizAdmin: false,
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
  const project = { deptCode: 'DEPT_RD', industryCode: 'IND_MFG', ownerId: 'owner' };
  const noMembers = { projectMemberIds: new Set<string>() };

  test('avoidance blocks same industry, same dept, project members, disabled and non-experts', () => {
    const conflicts = [
      expert({ industryCode: 'IND_MFG' }),
      expert({ deptCode: 'DEPT_RD' }),
      expert({ id: 'owner' }),
      expert({ status: 'DISABLED' }),
      expert({ isExpert: false }),
    ];
    for (const e of conflicts) {
      expect(() => assertExpertsSatisfyAvoidance([e], project, noMembers)).toThrow(DomainError);
    }
    expect(() =>
      assertExpertsSatisfyAvoidance([expert({})], project, { projectMemberIds: new Set(['u2']) }),
    ).toThrow(DomainError);
    expect(() => assertExpertsSatisfyAvoidance([], project, noMembers)).toThrow(DomainError);
    expect(() => assertExpertsSatisfyAvoidance([expert({})], project, noMembers)).not.toThrow();
  });

  test('avoidance error names every rule the expert hits', () => {
    try {
      assertExpertsSatisfyAvoidance(
        [expert({ industryCode: 'IND_MFG', deptCode: 'DEPT_RD' })],
        project,
        noMembers,
      );
      throw new Error('expected avoidance conflict');
    } catch (err) {
      expect(err).toBeInstanceOf(DomainError);
      expect((err as DomainError).code).toBe('EXPERT_AVOIDANCE_CONFLICT');
      expect((err as DomainError).message).toContain('同行业、同部门');
      expect((err as DomainError).details).toEqual(['SAME_INDUSTRY', 'SAME_DEPT']);
    }
  });

  test('excludeConflictingCandidates drops candidates that hit any rule', () => {
    const pool: ExpertCandidateDTO[] = [
      { ...candidate('ok', '甲', 0), deptCode: 'DEPT_QA', industryCode: 'IND_FIN' },
      { ...candidate('dept', '乙', 0), deptCode: 'DEPT_RD', industryCode: 'IND_FIN' },
      { ...candidate('ind', '丙', 0), deptCode: 'DEPT_QA', industryCode: 'IND_MFG' },
      { ...candidate('mem', '丁', 0), deptCode: 'DEPT_QA', industryCode: 'IND_FIN' },
    ];
    const kept = excludeConflictingCandidates(pool, project, {
      projectMemberIds: new Set(['mem']),
    });
    expect(kept.map((c) => c.userId)).toEqual(['ok']);
  });
});
