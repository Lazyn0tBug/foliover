import type {
  HybridRubricSchemaDTO,
  HybridVerdictResultDTO,
  RetryPolicyDTO,
  SubmissionResponsesDTO,
} from '../../../rubric-core/src/hybrid-types.ts';
import type { VisibilityScope } from '../common/types.ts';
import type { DashboardItemRow } from '../activities/review/dashboard.ts';
import type { DashboardAnalysisRecord } from '../activities/review/dashboard-analysis.ts';
import type { DispatchParams, Task, TaskSourceType, TaskStatus, TaskType } from '../tasks/types.ts';
import type {
  Activity,
  ActivityStatus,
  ActivityType,
  MaterialRef,
  ProjectBatch,
  SkeletonProject,
  SkeletonStageDefinition,
} from '../skeleton/types.ts';
import type {
  AbortedExecutionSummary,
  ExecutionAssignMode,
  ExecutionExpertAssignment,
  ExecutionLifecycleStatus,
  ExecutionSubmission,
  ReviewActivitySpec,
  ReviewExecution,
  Review,
  ReviewKind,
  ReviewStatus,
  RubricRecord,
  RubricSourceType,
  RubricStatus,
} from '../activities/review/types.ts';
import type {
  AdminRepository,
  AgentTraceRepository,
  AuditRepository,
  AuthRepository,
  DatabaseMaintenancePort,
  NotificationRecord,
  ProjectMemberDetail,
} from './repositories.ts';

export interface StageCatalogRepository {
  listStageDefinitions(includeInactive: boolean): Promise<SkeletonStageDefinition[]>;
  listUsedStageCodes(): Promise<string[]>;
  replaceStageDefinitions(params: {
    stages: Array<Omit<SkeletonStageDefinition, 'revision'>>;
    nextRevision: number;
    actorId: string;
  }): Promise<void>;
}

/** v6：项目批次（项目属性的可选值表）。 */
export interface ProjectBatchRepository {
  listBatches(): Promise<Array<ProjectBatch & { projectCount: number }>>;
  findBatchById(batchId: string): Promise<ProjectBatch | undefined>;
  findBatchByCode(batchCode: string): Promise<ProjectBatch | undefined>;
  createBatch(input: {
    id: string;
    batchCode: string;
    name: string;
    description?: string | null;
    sortOrder: number;
  }): Promise<void>;
  updateBatch(
    batchId: string,
    patch: {
      name?: string;
      description?: string | null;
      sortOrder?: number;
    },
  ): Promise<void>;
  /** 只删除没有项目使用的批次，调用方先检查。 */
  deleteBatch(batchId: string): Promise<void>;
  /** 批量设置项目的批次；batchId 为 null 表示清除。 */
  setProjectsBatch(projectIds: string[], batchId: string | null): Promise<void>;
}

/** v6：评审种类词表。种类只停用不删除。 */
export interface ReviewKindRepository {
  listReviewKinds(includeInactive: boolean): Promise<ReviewKind[]>;
  findReviewKind(kindCode: string): Promise<ReviewKind | undefined>;
  /** 整表替换：先全部置为停用，再按提交内容写入（新增或更新）。 */
  replaceReviewKinds(params: {
    kinds: Array<Omit<ReviewKind, 'revision'>>;
    nextRevision: number;
    actorId: string;
  }): Promise<void>;
}

/** v6：评审列表行，附评审项数量与结果分布。 */
export interface ReviewListItem extends Review {
  kindName: string | null;
  stageName: string | null;
  itemCount: number;
  passedCount: number;
  failedCount: number;
  inProgressCount: number;
}

/** v6：跨项目评审。评审项是 activity（review_id 指向评审）。 */
export interface ReviewRepository {
  listReviews(filter: {
    stageCode?: string;
    kindCode?: string;
    status?: ReviewStatus;
    batchId?: string;
  }): Promise<ReviewListItem[]>;
  listReviewCodes(): Promise<string[]>;
  findReviewById(reviewId: string): Promise<Review | undefined>;
  findReviewByIdForUpdate(reviewId: string): Promise<Review | undefined>;
  createReview(
    input: Omit<Review, 'status' | 'dispatchParams' | 'createdAt' | 'updatedAt'>,
  ): Promise<void>;
  updateReview(
    reviewId: string,
    patch: {
      title?: string;
      materials?: Review['materials'];
      rubricId?: string | null;
      retryPolicy?: Review['retryPolicy'];
      status?: ReviewStatus;
      dispatchParams?: DispatchParams | null;
    },
  ): Promise<void>;
}

/** v6：通用任务。任务内项目的先后顺序随任务保存。 */
export interface TaskRepository {
  listTasks(filter: {
    taskType?: TaskType;
    sourceType?: TaskSourceType;
    sourceId?: string;
    assigneeId?: string;
    projectId?: string;
    statuses?: TaskStatus[];
  }): Promise<Task[]>;
  findTaskById(taskId: string): Promise<Task | undefined>;
  createTask(input: Omit<Task, 'status' | 'createdAt' | 'updatedAt'>): Promise<void>;
  updateTask(taskId: string, patch: { title?: string; status?: TaskStatus }): Promise<void>;
  /** 整表替换任务内的项目（按给定顺序）。 */
  setTaskProjects(taskId: string, projectIds: string[]): Promise<void>;
}

export interface SkeletonProjectListItem {
  project: SkeletonProject;
  ownerName?: string | null;
  currentStageName?: string | null;
  batchName?: string | null;
  activityCount: number;
  passedCount: number;
}

export interface SkeletonProjectRepository {
  listProjects(filter?: { batchId?: string }): Promise<SkeletonProjectListItem[]>;
  /** v6：各项目已有评审活动通过的阶段（用于得出项目状态）。不传 projectIds 表示全部项目。 */
  listPassedReviewStages(
    projectIds?: string[],
  ): Promise<Array<{ projectId: string; stageCode: string }>>;
  listMemberProjectIds(userId: string): Promise<string[]>;
  listExpertAssignedProjectIds(userId: string): Promise<string[]>;
  findProjectById(projectId: string): Promise<SkeletonProject | undefined>;
  findProjectByCode(projectCode: string): Promise<SkeletonProject | undefined>;
  listProjectMembersWithUsers(projectId: string): Promise<ProjectMemberDetail[]>;
  getProjectMemberRole(projectId: string, userId: string): Promise<string | undefined>;
  getProjectMemberIds(projectId: string): Promise<string[]>;
  isExpertAssignedOnProject(projectId: string, userId: string): Promise<boolean>;
  listActiveBizAdminIds(): Promise<string[]>;
  createProject(input: {
    id: string;
    projectCode: string;
    name: string;
    description?: string | null;
    deptCode: string;
    industryCode: string;
    ownerId: string;
    currentStageCode?: string | null;
    visibilityScope: VisibilityScope;
    memberIds: string[];
    batchId?: string | null;
  }): Promise<void>;
  updateProject(
    projectId: string,
    patch: {
      name?: string;
      description?: string | null;
      currentStageCode?: string | null;
      visibilityScope?: VisibilityScope;
      batchId?: string | null;
    },
  ): Promise<void>;
  replaceProjectMembers(
    projectId: string,
    members: Array<{ userId: string; role: 'OWNER' | 'MEMBER' }>,
    primaryOwnerId: string,
  ): Promise<void>;
}

export interface ActivityRepository {
  listActivitiesByProject(projectId: string): Promise<Activity[]>;
  findActivityById(activityId: string): Promise<Activity | undefined>;
  findActivityByIdForUpdate(activityId: string): Promise<Activity | undefined>;
  createActivity(input: {
    id: string;
    projectId: string;
    activityType: ActivityType;
    stageCode: string;
    stageName: string;
    stageOrder: number;
    title: string;
    description?: string | null;
    sortOrder: number;
    dependsOnActivityId?: string | null;
    materials: MaterialRef[];
    createdBy: string;
    reviewId?: string | null;
  }): Promise<void>;
  /** v6：某次评审的全部评审项。 */
  listActivitiesByReview(reviewId: string): Promise<Activity[]>;
  /** v6：删除尚未开评的评审项，连同其筹备中的执行与专家安排。调用方先检查。 */
  deleteUnstartedActivity(activityId: string): Promise<void>;
  updateActivity(
    activityId: string,
    patch: {
      title?: string;
      description?: string | null;
      stageCode?: string;
      stageName?: string;
      stageOrder?: number;
      sortOrder?: number;
      dependsOnActivityId?: string | null;
      materials?: MaterialRef[];
    },
  ): Promise<void>;
  updateActivityProjection(
    activityId: string,
    status: ActivityStatus,
    currentExecutionId: string | null,
  ): Promise<void>;
}

export interface RubricRepository {
  listRubrics(filter: {
    status?: RubricStatus;
    keyword?: string;
    page: number;
    pageSize: number;
  }): Promise<{ items: RubricRecord[]; total: number }>;
  findRubricById(rubricId: string): Promise<RubricRecord | undefined>;
  findRubricByCodeAndVersion(code: string, version: string): Promise<RubricRecord | undefined>;
  createRubricDraft(input: {
    id: string;
    code: string;
    name: string;
    version: string;
    sourceType: RubricSourceType;
    sourceMetaJson: Record<string, unknown>;
    schemaJson: HybridRubricSchemaDTO;
    sopMarkdown: string;
    createdBy: string;
  }): Promise<void>;
  updateRubricDraft(
    rubricId: string,
    expectedRevision: number,
    patch: {
      name: string;
      schemaJson: HybridRubricSchemaDTO;
      sopMarkdown: string;
      sourceMetaJson?: Record<string, unknown>;
    },
  ): Promise<void>;
  publishRubric(rubricId: string, actorId: string): Promise<void>;
  archiveRubric(rubricId: string): Promise<void>;
}

export interface ExecutionAssignmentWithUser extends ExecutionExpertAssignment {
  username: string;
  displayName: string;
  deptCode: string;
  industryCode: string;
}

export interface ExecutionSubmissionWithUser extends ExecutionSubmission {
  displayName: string;
  username: string;
  deptCode: string;
  industryCode: string;
}

export interface MyScoringExecutionTodo {
  executionId: string;
  activityId: string;
  activityTitle: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  stageName: string;
  depth: number;
  scoreCap: number | null;
  submissionStatus: string;
  lastReturnReason: string | null;
}

export interface AdminExecutionTodo {
  executionId: string;
  activityId: string;
  activityTitle: string;
  projectId: string;
  projectName: string;
  stageName: string;
  depth: number;
  lifecycleStatus: ExecutionLifecycleStatus;
  expertTotal: number;
  expertSubmitted: number;
}

export interface ReviewExecutionRepository {
  findReviewSpec(activityId: string): Promise<ReviewActivitySpec | undefined>;
  upsertReviewSpec(spec: {
    activityId: string;
    rubricId?: string | null;
    retryPolicy: RetryPolicyDTO;
  }): Promise<void>;
  listExecutionsByActivity(activityId: string): Promise<ReviewExecution[]>;
  findExecutionById(executionId: string): Promise<ReviewExecution | undefined>;
  findExecutionByIdForUpdate(executionId: string): Promise<ReviewExecution | undefined>;
  createExecutionWithExperts(input: {
    execution: Omit<ReviewExecution, 'createdAt' | 'updatedAt'>;
    experts: Array<{
      id: string;
      userId: string;
      assignMode: ExecutionAssignMode;
      assignedBy: string;
    }>;
  }): Promise<void>;
  updatePreparingExecution(
    executionId: string,
    patch: {
      rubricId?: string | null;
      rubricSnapshot?: HybridRubricSchemaDTO;
      sopSnapshot?: string;
      materialsSnapshot?: MaterialRef[];
      scoreCap?: number | null;
      experts?: Array<{
        id: string;
        userId: string;
        assignMode: ExecutionAssignMode;
        assignedBy: string;
      }>;
    },
  ): Promise<void>;
  startExecution(
    executionId: string,
    snapshot: {
      rubricSnapshot: HybridRubricSchemaDTO;
      sopSnapshot: string;
      materialsSnapshot: MaterialRef[];
    },
  ): Promise<void>;
  listExecutionAssignments(executionId: string): Promise<ExecutionExpertAssignment[]>;
  listExecutionAssignmentsWithUsers(executionId: string): Promise<ExecutionAssignmentWithUser[]>;
  findActiveExecutionAssignment(
    executionId: string,
    userId: string,
  ): Promise<ExecutionExpertAssignment | undefined>;
  replaceExecutionExpert(params: {
    oldAssignmentId: string;
    executionId: string;
    newAssignmentId: string;
    newUserId: string;
    reason: string;
    actorId: string;
    discardSubmissionId?: string;
  }): Promise<void>;
  listExecutionSubmissions(executionId: string): Promise<ExecutionSubmission[]>;
  listSubmittedExecutionSubmissionsWithUsers(
    executionId: string,
  ): Promise<ExecutionSubmissionWithUser[]>;
  findExecutionSubmissionById(
    submissionId: string,
    executionId: string,
  ): Promise<ExecutionSubmission | undefined>;
  findActiveExecutionSubmission(
    executionId: string,
    expertId: string,
  ): Promise<ExecutionSubmission | undefined>;
  saveDraftSubmission(input: {
    id: string;
    executionId: string;
    expertId: string;
    responses: SubmissionResponsesDTO;
    computedTotalScore: number | null;
    overallComment: string;
  }): Promise<void>;
  submitExecutionSubmission(params: {
    submissionId: string;
    executionId: string;
    expertId: string;
    responses: SubmissionResponsesDTO;
    computedTotalScore: number | null;
    overallComment: string;
    expandedItems: Array<{
      id: string;
      itemId: string;
      itemType: 'SCORE' | 'PASS_FAIL' | 'THRESHOLD' | 'TEXT';
      categoryTag?: string | null;
      scoreValue?: number | null;
      boolValue?: boolean | null;
      metricValue?: number | null;
      comment: string;
    }>;
  }): Promise<void>;
  returnSubmissionToDraft(submissionId: string, reason: string): Promise<void>;
  completeExecution(
    executionId: string,
    params: {
      submittedExpertCount: number;
      verdict: HybridVerdictResultDTO;
      summaryComment: string | null;
      completedBy: string;
    },
  ): Promise<void>;
  revokeOrAbortExecution(
    executionId: string,
    params: {
      lifecycleStatus: ExecutionLifecycleStatus;
      outcome: 'PASSED' | 'FAILED_RETRYABLE' | 'FAILED_FINAL';
      revokedBy: string;
      reason: string;
      submittedExpertCount?: number;
      resultSummary?: AbortedExecutionSummary;
    },
  ): Promise<void>;
  listMyScoringExecutions(userId: string): Promise<MyScoringExecutionTodo[]>;
  listInFlightExecutionsForAdmin(): Promise<AdminExecutionTodo[]>;
}

export interface NotificationRepository {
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
  markNotificationRead(notificationId: string, recipientId: string): Promise<void>;
  markAllNotificationsRead(recipientId: string): Promise<void>;
}

/** v6：结果看板的只读聚合查询。只读，不改变任何业务状态。 */
export interface DashboardRepository {
  /**
   * 列出评审项（挂在评审下的评审活动）及其轮次数、当前打分进度人数。
   * 过滤条件之间为“与”；batchId 按项目所属批次，stageCode 按评审项的研发阶段。
   */
  listDashboardItems(filter: {
    batchId?: string;
    stageCode?: string;
    reviewId?: string;
  }): Promise<DashboardItemRow[]>;
}

/** v6 P4.6：看板 AI 分析的存档。每次成功生成的分析都保存，之后查看不必重新调用模型。 */
export interface DashboardAnalysisRepository {
  createAnalysis(record: Omit<DashboardAnalysisRecord, 'createdAt'>): Promise<void>;
  /** 同一范围的分析，按生成时间倒序。 */
  listAnalyses(scopeKey: string, limit: number): Promise<DashboardAnalysisRecord[]>;
  findAnalysisById(analysisId: string): Promise<DashboardAnalysisRecord | undefined>;
}

export interface RepositoryBundle {
  auth: AuthRepository;
  admin: AdminRepository;
  stages: StageCatalogRepository;
  batches: ProjectBatchRepository;
  reviewKinds: ReviewKindRepository;
  reviews: ReviewRepository;
  tasks: TaskRepository;
  projects: SkeletonProjectRepository;
  activities: ActivityRepository;
  rubrics: RubricRepository;
  executions: ReviewExecutionRepository;
  notifications: NotificationRepository;
  audit: AuditRepository;
  traces: AgentTraceRepository;
  dashboard: DashboardRepository;
  dashboardAnalyses: DashboardAnalysisRepository;
}

export interface RepositoryContext extends RepositoryBundle {
  maintenance: DatabaseMaintenancePort;
  runInTx<T>(fn: (txRepos: RepositoryBundle) => Promise<T>): Promise<T>;
}
