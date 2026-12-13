import type {
  ScoringRubricSchemaDTO,
  SubmissionScoresDTO,
} from '../../../rubric-core/src/types.ts';
import type {
  AssignMode,
  CapabilityType,
  ExpertAssignmentRecord,
  NodeStatus,
  PlatformRole,
  ProjectNodeRecord,
  ProjectRecord,
  ProjectStatus,
  ReviewRoundRecord,
  ReviewSubmissionRecord,
  ReviewTaskRecord,
  ReviewTaskStatus,
  SkillPackageRecord,
  SkillPackageType,
  StageDefinitionRecord,
  UserRecord,
  UserStatus,
  VisibilityScope,
} from '../common/types.ts';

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

export interface OutboxEventInput {
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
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

export interface ModelConfigRecord {
  id: string;
  displayName: string;
  providerType: string;
  capabilityType: CapabilityType;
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

export interface AgentRouteRecord {
  agentType: string;
  description: string;
  primaryModelId?: string | null;
  fallbackModelId?: string | null;
  updatedAt: string;
}

export interface StageBindingWithName {
  stageCode: string;
  packageCode: string;
  sortOrder: number;
  displayName?: string | null;
}

export interface StageDefinitionRow {
  stageCode: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  revision: number;
}

export interface ProjectListRow {
  project: ProjectRecord;
  ownerName?: string | null;
  currentStageName?: string | null;
  currentNodeStatus?: NodeStatus | null;
}

export interface ProjectMemberDetail {
  userId: string;
  role: 'OWNER' | 'MEMBER';
  username: string;
  displayName: string;
  deptCode: string;
  industryCode: string;
}

export interface ReviewTaskWithRoundMeta extends ReviewTaskRecord {
  lockedSchemaJson?: ScoringRubricSchemaDTO | null;
  lockedVersion?: string | null;
  latestFinalScore?: number | null;
  latestIsPassed?: boolean | null;
  latestRoundNo?: number | null;
  usedRounds: number;
  activeRoundId?: string | null;
}

export interface ProjectArtifactSummary {
  artifactId: string;
  fileName: string;
  fileExt: string;
  fileSizeBytes: number;
  uploadedBy: string;
  uploaderName: string;
  isUsedInRound: boolean;
  createdAt: string;
}

export interface ArtifactRecord {
  id: string;
  projectId: string;
  fileName: string;
  fileExt: string;
  mimeType: string;
  fileSizeBytes: number;
  fileHash: string;
  storageUri: string;
  uploadedBy: string;
  createdAt: string;
}

export interface TaskWithContext extends ReviewTaskRecord {
  projectCode: string;
  projectName: string;
  projectIndustryCode: string;
  stageName: string;
  nodeStatus: NodeStatus;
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

export interface ExpertCandidateItem {
  userId: string;
  displayName: string;
  deptCode: string;
  industryCode: string;
  pendingCount: number;
}

export interface RoundWithContext extends ReviewRoundRecord {
  projectId: string;
  nodeId: string;
  taskTitle: string;
  projectCode: string;
  projectName: string;
  projectIndustryCode: string;
  stageName: string;
  rubricName: string;
  rubricVersion: string;
}

export interface RoundArtifactItem {
  artifactId: string;
  fileName: string;
  fileExt: string;
  fileSizeBytes: number;
  createdAt: string;
}

export interface RoundAssignmentProgressRow {
  assignmentId: string;
  userId: string;
  username: string;
  displayName: string;
  deptCode: string;
  industryCode: string;
  assignMode: AssignMode;
  assignStatus: 'ASSIGNED' | 'REPLACED';
  replaceReason?: string | null;
  submissionId?: string | null;
  submissionStatus?: 'DRAFT' | 'SUBMITTED' | 'DISCARDED' | null;
  returnCount: number;
  lastReturnReason?: string | null;
  submittedAt?: string | null;
}

export interface SubmittedHumanExpertRow {
  submissionId: string;
  userId: string;
  displayName: string;
  deptCode: string;
  industryCode: string;
  totalScore: number;
  overallComment: string;
  scores: SubmissionScoresDTO;
  submittedAt: string;
}

export interface MyScoringRoundTodo {
  roundId: string;
  roundNo: number;
  scoreCap: number;
  taskTitle: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  stageName: string;
  submissionStatus: string;
  lastReturnReason?: string | null;
}

export interface WaitingTaskTodo {
  taskId: string;
  taskTitle: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  stageName: string;
}

export interface ScoringRoundAdminTodo {
  roundId: string;
  roundNo: number;
  taskTitle: string;
  projectId: string;
  projectName: string;
  stageName: string;
  expertTotal: number;
  expertSubmitted: number;
}

export interface AsyncJobRecord {
  id: number;
  jobType: string;
  payloadJson: string;
  status: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  attempts: number;
  maxAttempts: number;
  resultJson?: string | null;
  lastError?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OutboxEventRow {
  id: number;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payloadJson: string;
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
  recordFailedLogin(userId: string, nextFailed: number, lockedUntil?: string | null): Promise<void>;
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
  revokeActiveSessionsForUser(userId: string): Promise<void>;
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
  findUserIdByUsername(username: string): Promise<string | undefined>;
  createUser(input: {
    id: string;
    username: string;
    passwordHash: string;
    displayName: string;
    empNo?: string | null;
    deptCode: string;
    industryCode: string;
    isExpert: boolean;
    platformRole: PlatformRole;
  }): Promise<void>;
  updateUser(
    userId: string,
    patch: {
      displayName: string;
      deptCode: string;
      industryCode: string;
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
  countJobsByStatus(
    statuses: Array<'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED'>,
  ): Promise<number>;
  listModels(capabilityType?: string): Promise<ModelConfigRecord[]>;
  findModelById(modelId: string): Promise<ModelConfigRecord | undefined>;
  createModel(input: {
    id: string;
    displayName: string;
    capabilityType: CapabilityType;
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
  listAgentRoutes(): Promise<AgentRouteRecord[]>;
  findAgentRoute(agentType: string): Promise<AgentRouteRecord | undefined>;
  updateAgentRoute(
    agentType: string,
    primaryModelId: string | null,
    fallbackModelId: string | null,
    actorId: string,
  ): Promise<void>;
}

export interface SkillRepository {
  listSkills(filter: {
    packageType?: string;
    packageCode?: string;
    status?: string;
    page: number;
    pageSize: number;
  }): Promise<{ items: SkillPackageRecord[]; total: number }>;
  findSkillById(skillId: string): Promise<SkillPackageRecord | undefined>;
  findSkillByCodeAndVersion(
    packageCode: string,
    version: string,
  ): Promise<SkillPackageRecord | undefined>;
  findLatestPublishedByCode(packageCode: string): Promise<SkillPackageRecord | undefined>;
  listPublishedByCode(packageCode: string): Promise<SkillPackageRecord[]>;
  listPublishedRubricPackageCodes(): Promise<string[]>;
  createSkill(input: {
    id: string;
    packageCode: string;
    packageType: SkillPackageType;
    name: string;
    version: string;
    schemaJson: ScoringRubricSchemaDTO;
    sopMarkdown: string;
    createdBy: string;
  }): Promise<void>;
  updateDraftSkill(
    skillId: string,
    expectedRevision: number,
    patch: {
      name: string;
      schemaJson: ScoringRubricSchemaDTO;
      sopMarkdown: string;
      changeSummary?: string | null;
    },
  ): Promise<void>;
  publishSkill(skillId: string, actorId: string, changeSummary: string): Promise<void>;
  archiveSkill(skillId: string): Promise<void>;
}

export interface ProcessRepository {
  listStageDefinitions(includeInactive: boolean): Promise<StageDefinitionRow[]>;
  listStageBindingsWithDisplayNames(): Promise<StageBindingWithName[]>;
  listUsedStageCodes(): Promise<string[]>;
  replaceStageDefinitions(params: {
    validated: StageDefinitionRecord[];
    existingStageCodes: string[];
    usedStageCodes: Set<string>;
    nextRevision: number;
    actorId: string;
  }): Promise<void>;
  listProjectsWithMeta(): Promise<ProjectListRow[]>;
  listMemberProjectIds(userId: string): Promise<string[]>;
  listExpertAssignedProjectIds(userId: string): Promise<string[]>;
  findProjectByCode(projectCode: string): Promise<ProjectRecord | undefined>;
  findProjectById(projectId: string): Promise<ProjectRecord | undefined>;
  createProjectWithNodesAndTasks(input: {
    projectId: string;
    projectCode: string;
    name: string;
    description?: string | null;
    deptCode: string;
    industryCode: string;
    ownerId: string;
    visibilityScope: VisibilityScope;
    memberIds: string[];
    stages: StageDefinitionRow[];
    bindings: StageBindingWithName[];
  }): Promise<{ firstNodeId: string | null }>;
  getProjectMemberRole(projectId: string, userId: string): Promise<string | undefined>;
  isExpertAssignedOnProject(projectId: string, userId: string): Promise<boolean>;
  listProjectMembersWithUsers(projectId: string): Promise<ProjectMemberDetail[]>;
  replaceProjectMembersAndOwner(
    projectId: string,
    members: Array<{ userId: string; role: 'OWNER' | 'MEMBER' }>,
    primaryOwnerId: string,
  ): Promise<void>;
  listProjectNodes(projectId: string): Promise<ProjectNodeRecord[]>;
  findNodeById(nodeId: string): Promise<ProjectNodeRecord | undefined>;
  countTasksByNode(nodeId: string): Promise<number>;
  markNodeInReviewAndTasksWaiting(nodeId: string, actorId: string): Promise<void>;
  markNodeCompletedAndAdvance(params: {
    projectId: string;
    nodeId: string;
    nextNodeId?: string;
    actorId: string;
  }): Promise<void>;
  listTasksWithRoundMetaByProject(projectId: string): Promise<ReviewTaskWithRoundMeta[]>;
  listTaskStatusesByNode(nodeId: string): Promise<ReviewTaskStatus[]>;
  listTaskStatusesByProject(projectId: string): Promise<ReviewTaskStatus[]>;
  applyNodeReaction(params: {
    projectId: string;
    nodeId: string;
    newNodeStatus: NodeStatus;
    nextNodePatch?: { nodeId: string; newStatus: NodeStatus };
    newProjectStatus: ProjectStatus;
    newCurrentNodeId: string | null;
  }): Promise<void>;
  getNodeStageName(nodeId: string): Promise<string>;
  getProjectMemberIds(projectId: string): Promise<string[]>;
  listActiveBizAdminIds(): Promise<string[]>;
}

export interface ReviewRepository {
  listExperts(includeNonExperts: boolean): Promise<ExpertListItem[]>;
  updateExpertStatus(userId: string, isExpert: boolean): Promise<void>;
  listExpertCandidates(projectIndustryCode: string): Promise<ExpertCandidateItem[]>;
  findTaskById(taskId: string): Promise<ReviewTaskRecord | undefined>;
  findTaskWithContext(taskId: string): Promise<TaskWithContext | undefined>;
  updateTaskStatus(
    taskId: string,
    status: ReviewTaskStatus,
    currentRoundId?: string | null,
  ): Promise<void>;
  lockTaskRubricIfUnset(taskId: string, rubricPackageId: string): Promise<void>;
  listRoundsByTask(taskId: string): Promise<ReviewRoundRecord[]>;
  findRoundById(roundId: string): Promise<ReviewRoundRecord | undefined>;
  findRoundByIdForUpdate(roundId: string): Promise<ReviewRoundRecord | undefined>;
  findRoundWithContext(roundId: string): Promise<RoundWithContext | undefined>;
  findLatestOtherCompletedRound(
    taskId: string,
    excludeRoundId: string,
  ): Promise<string | undefined>;
  createRoundWithExpertsAndArtifacts(input: {
    roundId: string;
    taskId: string;
    roundNo: number;
    rubricPackageId: string;
    scoreCap: number;
    passScore: number;
    createdBy: string;
    assignMode: AssignMode;
    expertIds: string[];
    artifactIds: string[];
  }): Promise<void>;
  listRoundArtifacts(roundId: string): Promise<RoundArtifactItem[]>;
  listRoundAssignments(roundId: string): Promise<ExpertAssignmentRecord[]>;
  listRoundAssignmentsWithProgress(roundId: string): Promise<RoundAssignmentProgressRow[]>;
  findActiveAssignment(
    roundId: string,
    userId: string,
  ): Promise<ExpertAssignmentRecord | undefined>;
  listRoundExpertUserIds(roundId: string): Promise<string[]>;
  listActiveRoundExpertUserIds(roundId: string): Promise<string[]>;
  markExpertReplacedAndAssignReplacement(params: {
    oldAssignmentId: string;
    roundId: string;
    newUserId: string;
    reason: string;
    actorId: string;
    discardSubmissionId?: string;
  }): Promise<void>;
  listRoundSubmissions(roundId: string): Promise<ReviewSubmissionRecord[]>;
  listSubmittedHumanSubmissionsWithUsers(roundId: string): Promise<SubmittedHumanExpertRow[]>;
  findSubmissionByIdAndRound(
    submissionId: string,
    roundId: string,
  ): Promise<ReviewSubmissionRecord | undefined>;
  findActiveHumanSubmission(
    roundId: string,
    userId: string,
  ): Promise<ReviewSubmissionRecord | undefined>;
  createDraftSubmission(input: {
    id: string;
    roundId: string;
    reviewerId: string;
    scoresJson: SubmissionScoresDTO;
  }): Promise<void>;
  updateDraftSubmission(
    submissionId: string,
    scoresJson: SubmissionScoresDTO,
    totalScore: number,
    overallComment: string,
  ): Promise<void>;
  upsertSubmittedSubmissionAndItems(params: {
    submissionId: string;
    isUpdate: boolean;
    roundId: string;
    projectId: string;
    rubricPackageId: string;
    reviewerId: string;
    scoresJson: SubmissionScoresDTO;
    totalScore: number;
    overallComment: string;
    items: Array<{
      dimensionId: string;
      itemId: string;
      categoryTag?: string | null;
      score: number;
      maxScore: number;
      itemComment: string;
    }>;
  }): Promise<void>;
  returnSubmissionToDraft(submissionId: string, reason: string): Promise<void>;
  countAssignedExperts(roundId: string): Promise<number>;
  countSubmittedHumanSubmissions(roundId: string): Promise<number>;
  completeRound(
    roundId: string,
    params: {
      submittedExpertCount: number;
      avgScore: number;
      finalScore: number;
      isCapped: boolean;
      isPassed: boolean;
      summaryComment: string | null;
      completedBy: string;
    },
  ): Promise<void>;
  voidRound(roundId: string, actorId: string, reason: string): Promise<void>;
  listMyScoringRounds(userId: string): Promise<MyScoringRoundTodo[]>;
  listWaitingTasksForAdmin(): Promise<WaitingTaskTodo[]>;
  listScoringRoundsWithCounts(): Promise<ScoringRoundAdminTodo[]>;
}

export interface ArtifactRepository {
  countArtifactsByProject(projectId: string): Promise<number>;
  listProjectArtifactIds(projectId: string): Promise<string[]>;
  listArtifactsByProjectWithUsage(projectId: string): Promise<ProjectArtifactSummary[]>;
  createArtifact(input: {
    id: string;
    projectId: string;
    fileName: string;
    fileExt: string;
    mimeType: string;
    fileSizeBytes: number;
    fileHash: string;
    storageUri: string;
    uploadedBy: string;
  }): Promise<void>;
  findArtifactById(artifactId: string): Promise<ArtifactRecord | undefined>;
  isExpertAssignedOnArtifact(artifactId: string, userId: string): Promise<boolean>;
  listOrphanArtifactsOlderThanDays(
    days: number,
  ): Promise<Array<{ id: string; fileHash: string; storageUri: string; fileName: string }>>;
  deleteArtifactById(artifactId: string): Promise<void>;
  countArtifactsByFileHash(fileHash: string): Promise<number>;
}

export interface JobOutboxRepository {
  enqueueJob(
    jobType: string,
    payload: Record<string, unknown>,
    createdBy: string | null,
  ): Promise<number>;
  findJobById(jobId: number): Promise<AsyncJobRecord | undefined>;
  recoverZombieJobs(timeoutMinutes: number): Promise<void>;
  claimNextPendingJob(workerId: string): Promise<AsyncJobRecord | undefined>;
  markJobSucceeded(jobId: number, result: unknown): Promise<void>;
  markJobFailedOrRetry(jobId: number, retryable: boolean, errorMsg: string): Promise<void>;
  fetchUnprocessedOutboxEvents(limit: number): Promise<OutboxEventRow[]>;
  markOutboxProcessed(eventId: number): Promise<void>;
  markOutboxAttemptFailed(eventId: number, errorMsg: string): Promise<void>;
  insertNotification(input: {
    id: string;
    recipientId: string;
    category: string;
    title: string;
    content: string;
    targetUrl: string;
    refEntityId?: string | null;
  }): Promise<void>;
  listNotifications(
    recipientId: string,
    isReadFilter: boolean | undefined,
    page: number,
    pageSize: number,
  ): Promise<{ items: NotificationRecord[]; total: number }>;
  countUnreadNotifications(recipientId: string): Promise<number>;
  findNotificationRecipient(notificationId: string): Promise<string | undefined>;
  markNotificationRead(notificationId: string): Promise<void>;
  markAllNotificationsRead(recipientId: string): Promise<void>;
}

export interface AuditRepository {
  recordAuditLog(entry: AuditEntryInput): Promise<void>;
  enqueueOutboxEvent(input: OutboxEventInput): Promise<void>;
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
    },
  ): Promise<void>;
}

export interface DatabaseMaintenancePort {
  readonly driver: 'sqlite' | 'postgres';
  readonly storageEngineLabel: string;
  readonly backupFileExtension: string;
  backupDatabaseSnapshot(backupFilePath: string): Promise<void>;
  isBackupClientAligned(): Promise<boolean>;
  close(): Promise<void>;
}

export interface RepositoryBundle {
  auth: AuthRepository;
  admin: AdminRepository;
  skills: SkillRepository;
  process: ProcessRepository;
  review: ReviewRepository;
  artifacts: ArtifactRepository;
  jobs: JobOutboxRepository;
  audit: AuditRepository;
  traces: AgentTraceRepository;
}

export interface RepositoryContext extends RepositoryBundle {
  maintenance: DatabaseMaintenancePort;
  runInTx<T>(fn: (txRepos: RepositoryBundle) => Promise<T>): Promise<T>;
}
