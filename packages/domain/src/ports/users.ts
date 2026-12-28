import type { AccountKind, PersonRole, UserRecord, UserStatus } from '../common/types.ts';
import type { RoleId } from '../common/permissions.ts';

// 人员、账号与专家池的仓储接口。

export interface ExpertListItem {
  userId: string;
  username: string;
  displayName: string;
  deptCode: string;
  industryCode: string;
  isExpert: boolean;
  pendingCount: number;
}

/** 人员与账号（sys_user，含管理账号）：查询、建立、修改、重置密码，以及专家标记与专家池查询。 */
export interface UserRepository {
  listUsers(filter: {
    keyword?: string;
    deptCode?: string;
    industryCode?: string;
    accountKind?: AccountKind;
    /** 有某个业务角色的人员 */
    role?: PersonRole;
    isExpert?: boolean;
    status?: string;
    page: number;
    pageSize: number;
  }): Promise<{ items: UserRecord[]; total: number }>;
  /** 各角色的账号数：SYS_ADMIN 为管理账号数，MEMBER 为人员总数 */
  countUsersByRole(): Promise<Record<RoleId, number>>;
  listExperts(filter: {
    includeNonExperts?: boolean;
    industryCode?: string;
    keyword?: string;
  }): Promise<ExpertListItem[]>;
  updateExpertStatus(userId: string, isExpert: boolean): Promise<void>;
  findUserById(userId: string): Promise<UserRecord | undefined>;
  /** 批量按 id 取用户；不存在的 id 直接略过，顺序不保证。 */
  findUsersByIds(userIds: readonly string[]): Promise<UserRecord[]>;
  findUserIdByUsername(username: string): Promise<string | undefined>;
  createUser(input: {
    id: string;
    username: string;
    passwordHash: string;
    displayName: string;
    empNo?: string | null;
    deptCode: string;
    industryCode: string;
    jobGrade?: string | null;
    accountKind: AccountKind;
    isLeader: boolean;
    isBizAdmin: boolean;
    isExpert: boolean;
  }): Promise<void>;
  updateUser(
    userId: string,
    patch: {
      displayName: string;
      deptCode: string;
      industryCode: string;
      jobGrade: string | null;
      status: UserStatus;
      isLeader: boolean;
      isBizAdmin: boolean;
      isExpert: boolean;
    },
  ): Promise<void>;
  resetUserPassword(userId: string, passwordHash: string): Promise<void>;
}
