import { describe, expect, test } from 'bun:test';
import { DomainError } from '../src/common/errors.ts';
import {
  CAPABILITY_LABELS,
  PLATFORM_ROLES,
  ROLE_DEFINITIONS,
  assertCan,
  can,
  isScoreBlind,
  parsePlatformRole,
  type GateCapability,
} from '../src/common/permissions.ts';
import type { PlatformRole } from '../src/common/types.ts';

// 每项闸门能力对应哪些角色。改为按能力放行时，每条路由原来的角色集合都与这里一致；
// 改这张表等于改权限，测试会提醒同时检查路由与页面。
const EXPECTED_ROLES: Record<GateCapability, PlatformRole[]> = {
  USER_MANAGE: ['SYS_ADMIN'],
  USER_IMPORT: ['SYS_ADMIN'],
  DICT_MANAGE: ['SYS_ADMIN'],
  MODEL_MANAGE: ['SYS_ADMIN'],
  SYSTEM_CONFIG: ['SYS_ADMIN'],
  SYSTEM_MONITOR: ['SYS_ADMIN'],
  BACKUP_TRIGGER: ['SYS_ADMIN'],
  USER_VIEW: ['SYS_ADMIN', 'BIZ_ADMIN'],
  ROLE_VIEW: ['SYS_ADMIN', 'BIZ_ADMIN'],
  EXPERT_POOL_MANAGE: ['SYS_ADMIN', 'BIZ_ADMIN'],
  AUDIT_VIEW: ['SYS_ADMIN', 'BIZ_ADMIN'],
  PROJECT_VIEW_ALL: ['SYS_ADMIN', 'BIZ_ADMIN'],
  STAGE_MANAGE: ['BIZ_ADMIN'],
  RUBRIC_MANAGE: ['BIZ_ADMIN'],
  RUBRIC_COMPILE_EXCEL: ['BIZ_ADMIN'],
  PROJECT_MANAGE: ['BIZ_ADMIN'],
  TASK_MANAGE: ['BIZ_ADMIN'],
  ACTIVITY_MANAGE: ['BIZ_ADMIN'],
  EXECUTION_ORCHESTRATE: ['BIZ_ADMIN'],
  REVIEW_MANAGE: ['BIZ_ADMIN'],
  DASHBOARD_VIEW: ['BIZ_ADMIN'],
  DASHBOARD_ANALYZE: ['BIZ_ADMIN'],
};

describe('permissions', () => {
  test('each gate capability belongs to exactly the expected roles', () => {
    for (const [capability, roles] of Object.entries(EXPECTED_ROLES) as Array<
      [GateCapability, PlatformRole[]]
    >) {
      const granted = PLATFORM_ROLES.filter((role) => can(role, capability));
      expect({ capability, granted }).toEqual({ capability, granted: roles });
    }
  });

  test('every capability shown in the role catalogue has a label', () => {
    for (const d of ROLE_DEFINITIONS) {
      for (const capability of d.capabilities) {
        expect(CAPABILITY_LABELS[capability]).toBeTruthy();
      }
    }
    expect(ROLE_DEFINITIONS.map((d) => d.role)).toEqual(['SYS_ADMIN', 'BIZ_ADMIN', 'USER']);
  });

  test('can accepts a role or a user record', () => {
    expect(can({ platformRole: 'BIZ_ADMIN' }, 'PROJECT_MANAGE')).toBe(true);
    expect(can('USER', 'PROJECT_MANAGE')).toBe(false);
    expect(can('NOT_A_ROLE' as PlatformRole, 'USER_VIEW')).toBe(false);
  });

  test('assertCan throws FORBIDDEN_ROLE with the caller’s message', () => {
    expect(() => assertCan('BIZ_ADMIN', 'RUBRIC_MANAGE', '不会抛出')).not.toThrow();
    let err: unknown;
    try {
      assertCan({ platformRole: 'USER' }, 'RUBRIC_MANAGE', '仅业务管理员可修改评审的评分模型');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe('FORBIDDEN_ROLE');
    expect((err as DomainError).message).toBe('仅业务管理员可修改评审的评分模型');
  });

  test('only the system administrator is score-blind; unknown roles are treated as blind', () => {
    expect(PLATFORM_ROLES.filter((role) => isScoreBlind(role))).toEqual(['SYS_ADMIN']);
    expect(isScoreBlind('NOT_A_ROLE' as PlatformRole)).toBe(true);
  });

  test('parsePlatformRole keeps known roles and maps anything else to USER', () => {
    expect(parsePlatformRole('BIZ_ADMIN')).toBe('BIZ_ADMIN');
    expect(parsePlatformRole('SYS_ADMIN')).toBe('SYS_ADMIN');
    expect(parsePlatformRole('USER')).toBe('USER');
    expect(parsePlatformRole('ROOT')).toBe('USER');
    expect(parsePlatformRole(undefined)).toBe('USER');
  });
});
