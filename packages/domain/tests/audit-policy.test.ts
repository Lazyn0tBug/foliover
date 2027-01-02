import { describe, expect, test } from 'bun:test';
import {
  anonymizeActorLabel,
  hasStructuredFact,
  isScoreBlindSensitiveEvent,
  projectFactDetailForViewer,
} from '../src/common/audit-policy.ts';
import { AUDIT_TRANSLATOR_RULES } from '../src/common/audit-rules.ts';
import type { AuditLogItemRecord } from '../src/ports/audit.ts';

function sample(overrides: Partial<AuditLogItemRecord> = {}): AuditLogItemRecord {
  return {
    id: 1,
    traceId: 'tr-e2',
    actorId: 'u1',
    actorName: '张敏',
    actorRole: 'BIZ_ADMIN',
    action: 'REVIEW_CONFIRMED',
    targetType: 'REVIEW_EXECUTION',
    targetId: 'ex-1',
    ontologyAction: 'confirmReview',
    objectType: 'ReviewRound',
    projectSetId: 'ps-1',
    projectId: 'p-1',
    taskId: 't-1',
    reason: null,
    diffSnapshot: { result: 'PASSED', finalScore: 92 },
    fact: {
      public: { stageCode: 'INITIATION', basis: 'SCORE_RESULT' },
      sensitive: { result: 'PASSED', finalScore: 92 },
    },
    clientIp: null,
    createdAt: '2026-12-30T10:00:00.000Z',
    ...overrides,
  };
}

describe('audit-policy 统一权限与确定性脱敏策略内核', () => {
  test('按 { public, sensitive } 显式分区确定性裁剪，无需正则猜字段', () => {
    const entry = sample();
    const rule = AUDIT_TRANSLATOR_RULES.REVIEW_CONFIRMED!;
    expect(hasStructuredFact(entry.fact)).toBe(true);
    expect(isScoreBlindSensitiveEvent(entry, rule)).toBe(true);

    // 业务管理员看全量
    expect(projectFactDetailForViewer(entry, 'BIZ_ADMIN', { isScoreBlindSensitive: true })).toEqual(
      {
        stageCode: 'INITIATION',
        basis: 'SCORE_RESULT',
        result: 'PASSED',
        finalScore: 92,
      },
    );

    // 系统管理员确定性丢弃 sensitive 分区，仅保留 public（即使 isScoreBlindSensitive=false 也 fail-closed）
    expect(projectFactDetailForViewer(entry, 'SYS_ADMIN', { isScoreBlindSensitive: true })).toEqual(
      {
        stageCode: 'INITIATION',
        basis: 'SCORE_RESULT',
      },
    );
    expect(
      projectFactDetailForViewer(entry, 'SYS_ADMIN', { isScoreBlindSensitive: false }),
    ).toEqual({
      stageCode: 'INITIATION',
      basis: 'SCORE_RESULT',
    });

    // 项目人员与领导不返回原始明细
    expect(
      projectFactDetailForViewer(entry, 'PROJECT_MEMBER', { isScoreBlindSensitive: true }),
    ).toBeUndefined();
    expect(
      projectFactDetailForViewer(entry, 'LEADER', { isScoreBlindSensitive: true }),
    ).toBeUndefined();
  });

  test('复合角色专家匿名化策略', () => {
    const rule = AUDIT_TRANSLATOR_RULES.SUBMISSION_SUBMITTED!;
    const expertEntry = sample({
      action: 'SUBMISSION_SUBMITTED',
      actorName: '王教授',
      actorRole: 'EXPERT+MEMBER',
    });
    expect(anonymizeActorLabel(expertEntry, rule, 'BIZ_ADMIN')).toBe('王教授');
    expect(anonymizeActorLabel(expertEntry, rule, 'SYS_ADMIN')).toBe('评审专家');
    expect(anonymizeActorLabel(expertEntry, rule, 'PROJECT_MEMBER')).toBe('评审专家');
  });
});
