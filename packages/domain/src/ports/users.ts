import type { PlatformRole, UserRecord, UserStatus } from '../common/types.ts';

// 平台用户与专家池的仓储接口。

export interface ExpertListItem {
  userId: string;
  username: string;
  displayName: string;
  deptCode: string;
  industryCode: string;
  isExpert: boolean;
  pendingCount: number;
}

/** 平台用户（sys_user）：查询、建立、修改、重置密码，以及专家标记与专家池查询。 */
export interface UserRepository {
  listUsers(filter: {
    keyword?: string;
    deptCode?: string;
    industryCode?: string;
    platformRole?: string;
    isExpert?: boolean;
    status?: string;
    page: number;
    pageSize: number;
  }): Promise<{ items: UserRecord[]; total: number }>;
  countUsersByRole(): Promise<Record<PlatformRole, number>>;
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
    isExpert: boolean;
    platformRole: PlatformRole;
  }): Promise<void>;
  updateUser(
    userId: string,
    patch: {
      displayName: string;
      deptCode: string;
      industryCode: string;
      jobGrade: string | null;
      platformRole: PlatformRole;
      status: UserStatus;
      isExpert: boolean;
    },
  ): Promise<void>;
  resetUserPassword(userId: string, passwordHash: string): Promise<void>;
}
