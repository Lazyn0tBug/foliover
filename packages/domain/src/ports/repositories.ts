import type { PlatformRole, UserRecord, UserStatus } from '../common/types.ts';

export interface AuditEntryInput {
  traceId: string;
  actorId?: string | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string | null;
  diffSnapshot?: Record<string, unknown>;
  clientIp?: string | null;
}

export interface SessionWithUserRecord {
  sessionId: string;
  expiresAt: string;
  revokedAt?: string | null;
  user: UserRecord;
}

export interface UserAuthRecord {
  user: UserRecord;
  passwordHash: string;
}

export interface ConfigItemRecord {
  configKey: string;
  value: unknown;
  description?: string | null;
  updatedAt: string;
}

export interface DictItemRecord {
  id: string;
  dictType: string;
  code: string;
  label: string;
  sortOrder: number;
  extra: Record<string, unknown>;
  isActive: boolean;
}

export interface AuditLogItemRecord {
  id: number;
  traceId: string;
  actorId?: string | null;
  actorName: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string | null;
  diffSnapshot: Record<string, unknown>;
  clientIp?: string | null;
  createdAt: string;
}

/** 本應用使用的模型端點。priority 越小越先呼叫：第 1 個是主模型，其餘依序備用。 */

export interface ModelConfigRecord {
  id: string;
  displayName: string;
  providerType: string;
  priority: number;
  baseUrl: string;
  apiKeyEncrypted: string;
  apiKeyMask: string;
  modelName: string;
  defaultParams: Record<string, unknown>;
  timeoutMs: number;
  isActive: boolean;
  lastTestedAt?: string | null;
  lastTestStatus?: 'OK' | 'FAILED' | null;
  lastTestLatencyMs?: number | null;
  createdAt: string;
}

export interface ProjectMemberDetail {
  userId: string;
  role: 'OWNER' | 'MEMBER';
  username: string;
  displayName: string;
  deptCode: string;
  industryCode: string;
}

export interface ExpertListItem {
  userId: string;
  username: string;
  displayName: string;
  deptCode: string;
  industryCode: string;
  isExpert: boolean;
  pendingCount: number;
}

export interface NotificationRecord {
  id: string;
  category: string;
  title: string;
  content?: string | null;
  targetUrl?: string | null;
  refEntityId?: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface AuthRepository {
  findSessionWithUserByTokenHash(tokenHash: string): Promise<SessionWithUserRecord | undefined>;
  findUserAuthByUsername(username: string): Promise<UserAuthRecord | undefined>;
  findUserPasswordHash(userId: string): Promise<string | undefined>;
  /**
   * 登录失败计数加 1（原子操作，并发失败不会漏算）；累计达到 maxAttempts 时同时写入锁定截止时间。
   * 返回累计次数与是否已锁定。
   */
  recordFailedLogin(
    userId: string,
    maxAttempts: number,
    lockedUntilIfReached: string,
  ): Promise<{ attempts: number; locked: boolean }>;
  upgradePasswordHash(userId: string, passwordHash: string): Promise<void>;
  recordLoginSuccessAndCreateSession(
    userId: string,
    session: {
      id: string;
      tokenHash: string;
      ipAddress?: string | null;
      userAgent?: string | null;
      expiresAt: string;
    },
  ): Promise<void>;
  revokeSessionById(sessionId: string): Promise<void>;
  /** 吊销用户的全部有效会话；传 exceptSessionId 时保留该会话（改密码时保留当前登录）。 */
  revokeActiveSessionsForUser(userId: string, exceptSessionId?: string): Promise<void>;
  updatePasswordAndClearMustChange(userId: string, passwordHash: string): Promise<void>;
}

export interface AdminRepository {
  getConfigValue<T>(key: string, fallback: T): Promise<T>;
  listConfigs(): Promise<ConfigItemRecord[]>;
  upsertConfig(configKey: string, value: unknown, actorId: string | null): Promise<void>;
  listDicts(dictType: string, includeInactive: boolean): Promise<DictItemRecord[]>;
  upsertDict(input: {
    id: string;
    dictType: string;
    dictCode: string;
    dictLabel: string;
    sortOrder: number;
    extra: Record<string, unknown>;
    isActive: boolean;
  }): Promise<void>;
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
  countUsersByRole?: () => Promise<Record<PlatformRole, number>>;
  listExperts?: (filter: {
    includeNonExperts?: boolean;
    industryCode?: string;
    keyword?: string;
  }) => Promise<ExpertListItem[]>;
  updateExpertStatus?: (userId: string, isExpert: boolean) => Promise<void>;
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
  listAuditLogs(filter: {
    action?: string;
    targetType?: string;
    targetId?: string;
    page: number;
    pageSize: number;
  }): Promise<{ items: AuditLogItemRecord[]; total: number }>;
  pingDbLatency(): Promise<number>;
  /** 依優先順序（priority, created_at）排好的全部模型。 */
  listModels(): Promise<ModelConfigRecord[]>;
  findModelById(modelId: string): Promise<ModelConfigRecord | undefined>;
  createModel(input: {
    id: string;
    displayName: string;
    baseUrl: string;
    apiKeyEncrypted: string;
    apiKeyMask: string;
    modelName: string;
    defaultParams: Record<string, unknown>;
    timeoutMs: number;
    createdBy: string;
  }): Promise<void>;
  updateModel(
    modelId: string,
    patch: {
      displayName: string;
      baseUrl: string;
      apiKeyEncrypted: string;
      apiKeyMask: string;
      modelName: string;
      defaultParams: Record<string, unknown>;
      timeoutMs: number;
      isActive: boolean;
      updatedBy: string;
    },
  ): Promise<void>;
  recordModelTestResult(modelId: string, status: 'OK' | 'FAILED', latencyMs: number): Promise<void>;
  deleteModel(modelId: string): Promise<void>;
  /** 依傳入順序重排優先順序（第 1 個成為主模型）；ids 必須剛好是全部模型。 */
  reorderModels(orderedIds: string[], actorId: string): Promise<void>;
}

export interface AuditRepository {
  recordAuditLog(entry: AuditEntryInput): Promise<void>;
}

export interface AgentTraceRepository {
  createRunTrace(input: {
    id: string;
    traceId: string;
    agentType: string;
    businessRefId?: string | null;
    triggeredBy?: string | null;
    modelConfigId: string;
    modelName: string;
    skillPackageId?: string | null;
    ontologyVersion?: string | null;
    inputSnapshot: Record<string, unknown>;
  }): Promise<void>;
  completeRunTrace(
    traceRecordId: string,
    patch: {
      status: 'SUCCEEDED' | 'DEGRADED' | 'FAILED';
      steps: Array<Record<string, unknown>>;
      outputPayload: Record<string, unknown>;
      retryCount: number;
      promptTokens: number;
      completionTokens: number;
      latencyMs: number;
      /** 實際回答的模型（換到備用模型時與建立時不同）。 */
      modelConfigId?: string;
      modelName?: string;
    },
  ): Promise<void>;
  /** 早于给定时间（ISO）生成的记录，只取 id、种类与业务关联 id（不读输入、步骤与输出）。 */
  listRunTraceRefsBefore(
    createdBefore: string,
  ): Promise<Array<{ id: string; agentType: string; businessRefId: string | null }>>;
  /** 按 id 删除记录，返回删除条数；看板分析结果里对它的引用由外键置空。 */
  deleteRunTraces(ids: readonly string[]): Promise<number>;
}

export interface DatabaseMaintenancePort {
  readonly driver: 'sqlite' | 'postgres';
  readonly storageEngineLabel: string;
  readonly backupFileExtension: string;
  backupDatabaseSnapshot(backupFilePath: string): Promise<void>;
  isBackupClientAligned(): Promise<boolean>;
  close(): Promise<void>;
}
