import { describe, expect, test } from 'bun:test';
import { DomainError } from '../src/common/errors.ts';
import {
  CAPABILITY_LABELS,
  ROLE_DEFINITIONS,
  ROLE_IDS,
  actorRoleOf,
  assertCan,
  assertNoRoleConflict,
  can,
  isAdminAccount,
  isScoreBlind,
  parseAccountKind,
  roleConflictOf,
  rolesOf,
  type GateCapability,
  type RoleFacts,
  type RoleId,
} from '../src/common/permissions.ts';

// 每项闸门能力对应哪些角色。改这张表等于改权限，测试会提醒同时检查路由与页面。
const EXPECTED_ROLES: Record<GateCapability, RoleId[]> = {
  ACCOUNT_MANAGE: ['SYS_ADMIN'],
  BIZ_ADMIN_GRANT: ['SYS_ADMIN'],
  ADMIN_ACCOUNT_MANAGE: ['SYS_ADMIN'],
  DICT_MANAGE: ['SYS_ADMIN'],
  MODEL_MANAGE: ['SYS_ADMIN'],
  SYSTEM_CONFIG: ['SYS_ADMIN'],
  SYSTEM_MONITOR: ['SYS_ADMIN'],
  BACKUP_TRIGGER: ['SYS_ADMIN'],
  USER_VIEW: ['SYS_ADMIN', 'LEADER', 'BIZ_ADMIN'],
  ROLE_VIEW: ['SYS_ADMIN', 'LEADER', 'BIZ_ADMIN'],
  AUDIT_VIEW: ['SYS_ADMIN', 'BIZ_ADMIN'],
  PROJECT_VIEW_ALL: ['SYS_ADMIN', 'LEADER', 'BIZ_ADMIN'],
  DASHBOARD_VIEW: ['LEADER', 'BIZ_ADMIN'],
  PERSON_MANAGE: ['BIZ_ADMIN'],
  PERSON_IMPORT: ['BIZ_ADMIN'],
  EXPERT_POOL_MANAGE: ['BIZ_ADMIN'],
  RUBRIC_MANAGE: ['BIZ_ADMIN'],
  RUBRIC_COMPILE_EXCEL: ['BIZ_ADMIN'],
  TEMPLATE_MANAGE: ['BIZ_ADMIN'],
  PROJECT_MANAGE: ['BIZ_ADMIN'],
  TASK_MANAGE: ['BIZ_ADMIN'],
  ACTIVITY_MANAGE: ['BIZ_ADMIN'],
  EXECUTION_ORCHESTRATE: ['BIZ_ADMIN'],
  REVIEW_MANAGE: ['BIZ_ADMIN'],
  DASHBOARD_ANALYZE: ['BIZ_ADMIN'],
};

const person = (patch: Partial<RoleFacts> = {}): RoleFacts => ({
  accountKind: 'PERSON',
  isLeader: false,
  isBizAdmin: false,
  isExpert: false,
  ...patch,
});
const adminAccount = (patch: Partial<RoleFacts> = {}): RoleFacts => ({
  ...person(),
  accountKind: 'ADMIN',
  ...patch,
});

describe('permissions', () => {
  test('each gate capability belongs to exactly the expected roles', () => {
    for (const [capability, roles] of Object.entries(EXPECTED_ROLES) as Array<
      [GateCapability, RoleId[]]
    >) {
      const granted = ROLE_IDS.filter((role) => can(role, capability));
      expect({ capability, granted }).toEqual({ capability, granted: roles });
    }
  });

  test('every capability shown in the role catalogue has a label', () => {
    for (const d of ROLE_DEFINITIONS) {
      for (const capability of d.capabilities) {
        expect(CAPABILITY_LABELS[capability]).toBeTruthy();
      }
    }
    expect(ROLE_DEFINITIONS.map((d) => d.role)).toEqual([...ROLE_IDS]);
  });

  test('an admin account has only the system administrator role, whatever its flags say', () => {
    expect(rolesOf(adminAccount())).toEqual(['SYS_ADMIN']);
    expect(rolesOf(adminAccount({ isExpert: true, isBizAdmin: true }))).toEqual(['SYS_ADMIN']);
    expect(isAdminAccount(adminAccount())).toBe(true);
    expect(isAdminAccount(person())).toBe(false);
  });

  test('a person always has the member role, plus each role they hold', () => {
    expect(rolesOf(person())).toEqual(['MEMBER']);
    expect(rolesOf(person({ isBizAdmin: true, isExpert: true }))).toEqual([
      'BIZ_ADMIN',
      'EXPERT',
      'MEMBER',
    ]);
    expect(rolesOf(person({ isLeader: true }))).toEqual(['LEADER', 'MEMBER']);
    expect(actorRoleOf(person({ isBizAdmin: true, isExpert: true }))).toBe(
      'BIZ_ADMIN+EXPERT+MEMBER',
    );
    expect(actorRoleOf(adminAccount())).toBe('SYS_ADMIN');
  });

  test('capabilities are the union of the roles a person holds', () => {
    const bizExpert = person({ isBizAdmin: true, isExpert: true });
    expect(can(bizExpert, 'PROJECT_MANAGE')).toBe(true);
    expect(can(bizExpert, 'PERSON_MANAGE')).toBe(true);
    expect(can(person({ isExpert: true }), 'PROJECT_MANAGE')).toBe(false);
    expect(can(person({ isLeader: true }), 'DASHBOARD_VIEW')).toBe(true);
    expect(can(person({ isLeader: true }), 'PROJECT_MANAGE')).toBe(false);
    expect(can(person(), 'PROJECT_VIEW_ALL')).toBe(false);
    // 系统管理员管账号，不维护人员库与专家库
    expect(can(adminAccount(), 'ACCOUNT_MANAGE')).toBe(true);
    expect(can(adminAccount(), 'PERSON_MANAGE')).toBe(false);
    expect(can(adminAccount(), 'EXPERT_POOL_MANAGE')).toBe(false);
    expect(can('NOT_A_ROLE' as RoleId, 'USER_VIEW')).toBe(false);
  });

  test('assertCan throws FORBIDDEN_ROLE with the caller’s message', () => {
    expect(() => assertCan('BIZ_ADMIN', 'RUBRIC_MANAGE', '不会抛出')).not.toThrow();
    let err: unknown;
    try {
      assertCan(person(), 'RUBRIC_MANAGE', '仅业务管理员可修改评审的评分模型');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe('FORBIDDEN_ROLE');
    expect((err as DomainError).message).toBe('仅业务管理员可修改评审的评分模型');
  });

  test('only the system administrator is score-blind; unknown roles are treated as blind', () => {
    expect(ROLE_IDS.filter((role) => isScoreBlind(role))).toEqual(['SYS_ADMIN']);
    expect(isScoreBlind(adminAccount())).toBe(true);
    expect(isScoreBlind(person({ isBizAdmin: true, isExpert: true }))).toBe(false);
    expect(isScoreBlind('NOT_A_ROLE' as RoleId)).toBe(true);
  });

  test('role conflicts: admin accounts hold no business role, a leader holds no other', () => {
    expect(roleConflictOf(person({ isBizAdmin: true, isExpert: true }))).toBeNull();
    expect(roleConflictOf(person({ isLeader: true }))).toBeNull();
    expect(roleConflictOf(person({ isLeader: true, isExpert: true }))).toContain('领导');
    expect(roleConflictOf(person({ isLeader: true, isBizAdmin: true }))).toContain('领导');
    expect(roleConflictOf(adminAccount({ isExpert: true }))).toContain('管理账号');
    expect(roleConflictOf(adminAccount())).toBeNull();
    expect(() => assertNoRoleConflict(person({ isLeader: true, isExpert: true }))).toThrow(
      DomainError,
    );
  });

  test('parseAccountKind keeps ADMIN and maps anything else to PERSON', () => {
    expect(parseAccountKind('ADMIN')).toBe('ADMIN');
    expect(parseAccountKind('PERSON')).toBe('PERSON');
    expect(parseAccountKind('SYS_ADMIN')).toBe('PERSON');
    expect(parseAccountKind(undefined)).toBe('PERSON');
  });
});
