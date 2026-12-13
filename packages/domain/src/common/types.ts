export type PlatformRole = 'SYS_ADMIN' | 'BIZ_ADMIN' | 'USER';
export type UserStatus = 'ACTIVE' | 'DISABLED';
export type VisibilityScope = 'PUBLIC_INTERNAL' | 'DEPT_ONLY' | 'RESTRICTED';
export type SubmissionStatus = 'DRAFT' | 'SUBMITTED' | 'DISCARDED';

export interface UserRecord {
  id: string;
  username: string;
  displayName: string;
  empNo?: string | null;
  deptCode: string;
  industryCode: string;
  isExpert: boolean;
  platformRole: PlatformRole;
  status: UserStatus;
  failedLoginAttempts: number;
  lockedUntil?: string | null;
  mustChangePwd: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
}
