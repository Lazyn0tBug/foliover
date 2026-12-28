/** 账号种类：人员的账号，或系统管理员的管理账号（不在人员库中，没有业务角色）。 */
export type AccountKind = 'PERSON' | 'ADMIN';
/** 人员上的业务角色；项目人员是人员与项目的关系，不是角色。 */
export type PersonRole = 'LEADER' | 'BIZ_ADMIN' | 'EXPERT';
export type UserStatus = 'ACTIVE' | 'DISABLED';
export type VisibilityScope = 'PUBLIC_INTERNAL' | 'DEPT_ONLY' | 'RESTRICTED';

export interface UserRecord {
  id: string;
  username: string;
  displayName: string;
  empNo?: string | null;
  deptCode: string;
  industryCode: string;
  /** 职级：只记录，暂不参与回避或分派。 */
  jobGrade?: string | null;
  accountKind: AccountKind;
  /** 领导：只看不改，不兼任其他业务角色。 */
  isLeader: boolean;
  /** 业务管理员：由系统管理员授权。 */
  isBizAdmin: boolean;
  /** 专家：专家库是有专家角色的人员。 */
  isExpert: boolean;
  status: UserStatus;
  failedLoginAttempts: number;
  lockedUntil?: string | null;
  mustChangePwd: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
}
