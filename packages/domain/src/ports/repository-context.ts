import type {
  ExpertScoreDTO,
  HybridRubricSchemaDTO,
  OverallScoreDTO,
  RetryPolicyDTO,
} from '../../../rubric-core/src/hybrid-types.ts';
import type { VisibilityScope } from '../common/types.ts';
import type { DashboardItemRow } from '../activities/review/dashboard.ts';
import type {
  DashboardAnalysisHead,
  DashboardAnalysisRecord,
  DashboardAnalysisScope,
} from '../activities/review/dashboard-analysis.ts';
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
  ExecutionObjectiveRowInput,
  ExecutionObjectiveValue,
  ExecutionSubmission,
  ReviewActivitySpec,
  ReviewExecution,
  ReviewExecutionSummary,
  Review,
  ReviewKind,
  ReviewStatus,
  RubricRecord,
  RubricSourceType,
  RubricVersionSummary,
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
  /**
   * v7.4：分配评审编码序号（按年份计数，行锁内加一，并发新建不重号；
   * 某年第一次分配时从该年已有编码的最大序号接着编）。废弃评审后序号不回收。
   */
  allocateReviewCodeSeq(year: number): Promise<number>;
  findReviewById(reviewId: string): Promise<Review | undefined>;
  findReviewByIdForUpdate(reviewId: string): Promise<Review | undefined>;
  createReview(
    input: Omit<
      Review,
      | 'status'
      | 'dispatchParams'
      | 'rubricOwned'
      | 'rubricConfirmedBy'
      | 'rubricConfirmedAt'
      | 'rubricLockUserId'
      | 'rubricLockExpiresAt'
      | 'createdAt'
      | 'updatedAt'
    >,
  ): Promise<void>;
  updateReview(
    reviewId: string,
    patch: {
      title?: string;
      materials?: Review['materials'];
      rubricId?: string | null;
      /** v7.3：所选版本是否由本评审产生 */
      rubricOwned?: boolean;
      /** v7.3：记下确认（时间取当前）；null 清除确认 */
      rubricConfirmation?: { confirmedBy: string } | null;
      /** v7.4：评分模型修改锁；null 释放 */
      rubricLock?: { userId: string; expiresAt: string } | null;
      status?: ReviewStatus;
      dispatchParams?: DispatchParams | null;
    },
  ): Promise<void>;
  /** v7.4：删除评审行（废弃评审时，调用方已先删除评审项与任务）。 */
  deleteReview(reviewId: string): Promise<void>;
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
  /** v7.4：删除来源的全部任务（含任务内项目），废弃评审时使用。返回删除的任务数。 */
  deleteTasksBySource(sourceType: TaskSourceType, sourceId: string): Promise<number>;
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
  /** 批量按 id 取项目（列表视图用，避免逐个查询）；不存在的 id 直接略过，顺序不保证。 */
  findProjectsByIds(projectIds: readonly string[]): Promise<SkeletonProject[]>;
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

/**
 * v7.3：评分模型一行一个版本，只有内容、版本号与是否完成。
 * 版本号在同一编码下由库内取「最大版本号 + 1」写入，(code, version) 唯一约束兜底。
 */
export interface RubricRepository {
  /** 全部版本（不含内容），按编码、版本号降序；keyword 过滤名称或编码 */
  listRubricVersions(filter: { keyword?: string; code?: string }): Promise<RubricVersionSummary[]>;
  findRubricById(rubricId: string): Promise<RubricRecord | undefined>;
  /** 编码下最新的完成版本 */
  findLatestCompletedRubric(code: string): Promise<RubricRecord | undefined>;
  /** 新建一个编辑中的版本，返回分到的版本号 */
  createRubricVersion(input: {
    id: string;
    code: string;
    name: string;
    sourceType: RubricSourceType;
    sourceMetaJson: Record<string, unknown>;
    schemaJson: HybridRubricSchemaDTO;
    sopMarkdown: string;
    createdBy: string;
  }): Promise<number>;
  /**
   * 原地修改编辑中的版本（已完成时 409 VERSION_CONFLICT）。
   * v7.4：不再用修订号；同一时间只有持有评审修改锁的人能改。
   */
  updateRubricContent(
    rubricId: string,
    patch: {
      name: string;
      schemaJson: HybridRubricSchemaDTO;
      sopMarkdown: string;
      sourceMetaJson?: Record<string, unknown>;
    },
  ): Promise<void>;
  /** 标为完成（已完成的不变），返回是否本次标记 */
  markRubricCompleted(rubricId: string): Promise<boolean>;
  /** 被评审、评审项规则或执行节点引用的次数 */
  countRubricUsage(rubricId: string): Promise<number>;
  deleteRubric(rubricId: string): Promise<void>;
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
  /** v7：本人是否已提交评分（出分前仍可重新提交）。 */
  submitted: boolean;
  submittedAt: string | null;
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
  /**
   * 批量取多个活动的执行节点概要（不含三份快照）；同一活动内的顺序与 listExecutionsByActivity 一致。
   * 需要评分模型或材料快照时按单个活动或单个节点取。
   */
  listExecutionSummariesByActivityIds(
    activityIds: readonly string[],
  ): Promise<ReviewExecutionSummary[]>;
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
  /** 批量取多个执行节点上仍有效（ASSIGNED）的专家指派。 */
  listActiveAssignmentsByExecutionIds(
    executionIds: readonly string[],
  ): Promise<ExecutionExpertAssignment[]>;
  replaceExecutionExpert(params: {
    oldAssignmentId: string;
    executionId: string;
    newAssignmentId: string;
    newUserId: string;
    reason: string;
    actorId: string;
  }): Promise<void>;
  /** v7：执行节点上全部专家评分（每位专家至多一份，均为已提交）。 */
  listExecutionSubmissions(executionId: string): Promise<ExecutionSubmission[]>;
  listExecutionSubmissionsWithUsers(executionId: string): Promise<ExecutionSubmissionWithUser[]>;
  findExecutionSubmission(
    executionId: string,
    expertId: string,
  ): Promise<ExecutionSubmission | undefined>;
  /** 批量取多个执行节点上的专家评分。 */
  listSubmissionsByExecutionIds(executionIds: readonly string[]): Promise<ExecutionSubmission[]>;
  /** v7：提交专家评分；同一专家已提交过则整份覆盖并更新提交时间（id 保持不变）。 */
  upsertExecutionSubmission(input: {
    id: string;
    executionId: string;
    expertId: string;
    score: ExpertScoreDTO;
    overallComment: string;
  }): Promise<void>;
  /** v7.2：执行节点上已录入的客观数据（结果在保存时已算出），按评估项排序，带录入人姓名。 */
  listExecutionObjectiveValues(executionId: string): Promise<ExecutionObjectiveValue[]>;
  /** v7.2：按评估项整条写入（已有则覆盖）。 */
  upsertExecutionObjectiveValues(
    executionId: string,
    rows: ExecutionObjectiveRowInput[],
  ): Promise<void>;
  /** v7.2：删除指定评估项的录入。 */
  deleteExecutionObjectiveValues(executionId: string, itemIds: string[]): Promise<void>;
  completeExecution(
    executionId: string,
    params: {
      submittedExpertCount: number;
      overallScore: OverallScoreDTO;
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
      overallScore?: AbortedExecutionSummary;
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
  /** 同一范围的分析条目（不含输入快照与输出全文），按生成时间倒序。 */
  listAnalysisHeads(scopeKey: string, limit: number): Promise<DashboardAnalysisHead[]>;
  findAnalysisById(analysisId: string): Promise<DashboardAnalysisRecord | undefined>;
  /** 给定 AI 执行记录 id，取引用它们的分析的范围（没有存成分析的执行不在结果里）。 */
  listAnalysisScopesByTraceIds(
    traceIds: readonly string[],
  ): Promise<Array<{ traceRecordId: string; scope: DashboardAnalysisScope }>>;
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
