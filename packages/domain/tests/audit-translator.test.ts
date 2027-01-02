import { describe, expect, test } from 'bun:test';
import {
  filterAndTranslateAuditLogs,
  type AuditEntityLookup,
} from '../src/common/audit-translator.ts';
import type { AuditLogItemRecord } from '../src/ports/audit.ts';

const baseLookup: AuditEntityLookup = {
  projects: new Map([['p1', { name: '数字孪生底座', code: 'P-001' }]]),
  projectSets: new Map([['ps1', { name: '2026 核心研发项目集' }]]),
  reviews: new Map([['r1', { title: '立项评审', code: 'RV-2026-001' }]]),
  tasks: new Map(),
  confirmedExecutionIds: new Set(['ex-confirmed']),
};

function entry(overrides: Partial<AuditLogItemRecord>): AuditLogItemRecord {
  return {
    id: 1,
    traceId: 'tr-1',
    actorId: 'u1',
    actorName: '张敏',
    actorRole: 'BIZ_ADMIN',
    action: 'PROJECT_CREATED',
    targetType: 'PROJECT',
    targetId: 'p1',
    projectSetId: 'ps1',
    projectId: 'p1',
    reason: null,
    diffSnapshot: {},
    fact: {},
    clientIp: null,
    createdAt: '2026-12-30T10:00:00.000Z',
    ...overrides,
  };
}

describe('业务进展审计日志翻译引擎与权限过滤管道', () => {
  test('项目人员视角：过滤未确认出分、专家打分与治理操作，且不返回 rawDetail', () => {
    const logs: AuditLogItemRecord[] = [
      entry({ id: 10, action: 'PROJECT_CREATED' }),
      entry({
        id: 9,
        action: 'EXECUTION_COMPLETED',
        targetType: 'REVIEW_EXECUTION',
        targetId: 'ex-unconfirmed',
        diffSnapshot: { outcome: 'PASSED', score: 92 },
      }),
      entry({
        id: 8,
        action: 'EXECUTION_COMPLETED',
        targetType: 'REVIEW_EXECUTION',
        targetId: 'ex-confirmed',
        diffSnapshot: { outcome: 'PASSED', score: 88 },
      }),
      entry({
        id: 7,
        action: 'SUBMISSION_SUBMITTED',
        actorId: 'exp-1',
        actorName: '王教授',
        actorRole: 'EXPERT',
        targetType: 'REVIEW_SUBMISSION',
        targetId: 'sub-1',
      }),
      entry({
        id: 6,
        action: 'CONFIG_CHANGED',
        targetType: 'SYS_CONFIG',
        targetId: 'k1',
        projectId: null,
        projectSetId: null,
      }),
    ];

    const out = filterAndTranslateAuditLogs(logs, 'PROJECT_MEMBER', baseLookup);
    expect(out.map((x) => x.id)).toEqual([10, 8]);
    expect(out[0]?.headline).toContain('数字孪生底座');
    expect(out[0]?.target).toEqual({ label: '数字孪生底座', route: '/projects/p1' });
    expect(out[0]?.rawDetail).toBeUndefined();
    expect(out[1]?.headline).toContain('通过');
    expect(out[1]?.rawDetail).toBeUndefined();
  });

  test('专家身份匿名化与系统管理员分数盲视脱敏', () => {
    const logs: AuditLogItemRecord[] = [
      entry({
        id: 20,
        action: 'SUBMISSION_SUBMITTED',
        actorId: 'exp-1',
        actorName: '王教授',
        actorRole: 'EXPERT',
        targetType: 'REVIEW_SUBMISSION',
        targetId: 'sub-1',
        diffSnapshot: { totalScore: 95, comment: '优秀' },
      }),
      entry({
        id: 19,
        action: 'EXECUTION_COMPLETED',
        targetType: 'REVIEW_EXECUTION',
        targetId: 'ex-confirmed',
        diffSnapshot: { outcome: 'PASSED', overallScore: 91 },
      }),
    ];

    const forAdmin = filterAndTranslateAuditLogs(logs, 'BIZ_ADMIN', baseLookup);
    expect(forAdmin[0]?.actorLabel).toBe('王教授');
    expect(forAdmin[0]?.rawDetail).toEqual({ totalScore: 95, comment: '优秀' });
    expect(forAdmin[1]?.headline).toContain('通过');

    const forSysAdmin = filterAndTranslateAuditLogs(logs, 'SYS_ADMIN', baseLookup, {
      redactScoreDetail: () => ({ redacted: true }),
    });
    expect(forSysAdmin[0]?.actorLabel).toBe('评审专家');
    expect(forSysAdmin[0]?.rawDetail).toEqual({ redacted: true });
    expect(forSysAdmin[1]?.headline).not.toContain('通过');

    // 未传 redactScoreDetail 时 SYS_ADMIN 默认不返回评审敏感 rawDetail 与 summary
    const safeDefault = filterAndTranslateAuditLogs(
      [
        entry({
          id: 21,
          action: 'REVIEW_CONFIRMED',
          actorRole: 'EXPERT+MEMBER',
          actorName: '李专家',
          targetType: 'REVIEW_ROUND',
          targetId: 'ex-confirmed',
          reason: '总分 92 分通过',
          diffSnapshot: { result: 'PASSED' },
        }),
      ],
      'SYS_ADMIN',
      baseLookup,
    );
    expect(safeDefault[0]?.actorLabel).toBe('评审专家');
    expect(safeDefault[0]?.summary).toBeNull();
    expect(safeDefault[0]?.rawDetail).toBeUndefined();

    // LEADER 不得看到未确认出分与专家打分提交
    const forLeader = filterAndTranslateAuditLogs(
      [
        entry({
          id: 22,
          action: 'EXECUTION_COMPLETED',
          targetType: 'REVIEW_EXECUTION',
          targetId: 'ex-unconfirmed',
        }),
        entry({
          id: 23,
          action: 'SUBMISSION_SUBMITTED',
          actorRole: 'EXPERT+MEMBER',
          actorName: '王教授',
          targetType: 'REVIEW_SUBMISSION',
          targetId: 'sub-1',
        }),
        entry({
          id: 24,
          action: 'PROJECT_SET_CREATED',
          targetType: 'PROJECT_SET',
          targetId: 'ps1',
          projectId: null,
        }),
      ],
      'LEADER',
      baseLookup,
    );
    expect(forLeader.map((x) => x.id)).toEqual([24]);
  });

  test('按事件级别（tier）筛选与未知动作兜底翻译', () => {
    const logs: AuditLogItemRecord[] = [
      entry({ id: 30, action: 'PROJECT_CREATED' }),
      entry({ id: 29, action: 'MATERIAL_PROVIDED', diffSnapshot: { title: '系统设计书' } }),
      entry({ id: 28, action: 'LEGACY_CUSTOM_ACTION', targetType: 'PROJECT', targetId: 'p1' }),
    ];

    const milestones = filterAndTranslateAuditLogs(logs, 'BIZ_ADMIN', baseLookup, {
      tier: 'MILESTONE',
    });
    expect(milestones.map((x) => x.id)).toEqual([30]);

    const all = filterAndTranslateAuditLogs(logs, 'BIZ_ADMIN', baseLookup);
    expect(all[1]?.headline).toContain('系统设计书');
    expect(all[2]?.headline).toContain('LEGACY_CUSTOM_ACTION');

    // 评审会通知对项目人员可见，检查结论对 SYS_ADMIN 脱敏，治理动作翻译为中文
    const sessionAndCheck: AuditLogItemRecord[] = [
      entry({
        id: 31,
        action: 'REVIEW_SESSION_NOTICE_SENT',
        targetType: 'REVIEW_SESSION',
        targetId: 's1',
      }),
      entry({
        id: 32,
        action: 'CHECK_CONFIRMED',
        targetType: 'CHECK_ROUND',
        targetId: 'cr1',
        reason: '全部通过',
        diffSnapshot: { result: 'PASSED' },
      }),
      entry({
        id: 33,
        action: 'CONFIG_CHANGED',
        targetType: 'SYS_CONFIG',
        targetId: 'k1',
        projectId: null,
      }),
    ];
    const memberView = filterAndTranslateAuditLogs(sessionAndCheck, 'PROJECT_MEMBER', baseLookup);
    expect(memberView.map((x) => x.id)).toEqual([31, 32]);
    expect(memberView[0]?.headline).toContain('发出评审会通知');

    const sysView = filterAndTranslateAuditLogs(sessionAndCheck, 'SYS_ADMIN', baseLookup);
    expect(sysView.find((x) => x.id === 32)?.summary).toBeNull();
    expect(sysView.find((x) => x.id === 32)?.rawDetail).toBeUndefined();
    expect(sysView.find((x) => x.id === 33)?.headline).toBe('更新系统参数');
  });
});
