import type { ActivityRepository } from './activities.ts';
import type { AgentTraceRepository } from './agent-traces.ts';
import type { AuditRepository } from './audit.ts';
import type { AuthRepository } from './auth.ts';
import type { ProjectSetRepository, ReviewKindRepository } from './catalog.ts';
import type { CheckRepository } from './checks.ts';
import type { CapabilityRepository } from './capabilities.ts';
import type { ConfirmationRepository } from './confirmations.ts';
import type { ReviewSessionRepository } from './review-sessions.ts';
import type { DashboardAnalysisRepository, DashboardRepository } from './dashboard.ts';
import type { ReviewExecutionRepository } from './executions.ts';
import type { ExpertGroupRepository } from './expert-groups.ts';
import type { LongJobRepository } from './long-jobs.ts';
import type { MaterialRepository } from './materials.ts';
import type { DatabaseMaintenancePort } from './maintenance.ts';
import type { ModelConfigRepository } from './models.ts';
import type { NotificationRepository } from './notifications.ts';
import type { SkeletonProjectRepository } from './projects.ts';
import type { ReviewRepository } from './reviews.ts';
import type { RubricRepository } from './rubrics.ts';
import type { SystemConfigRepository } from './system-config.ts';
import type { ReviewAssignmentRepository } from './review-assignments.ts';
import type { TaskRepository } from './tasks.ts';
import type {
  ReviewModelRepository,
  CommonFlowRepository,
  MaterialKindRepository,
  MaterialSetRepository,
  MetaTaskTemplateRepository,
  TaskTemplateRepository,
} from './templates.ts';
import type { UserRepository } from './users.ts';

/** 全部仓储；事务内拿到的也是这一组（运维端口除外）。 */
export interface RepositoryBundle {
  auth: AuthRepository;
  users: UserRepository;
  systemConfig: SystemConfigRepository;
  models: ModelConfigRepository;
  projectSets: ProjectSetRepository;
  reviewKinds: ReviewKindRepository;
  reviewModels: ReviewModelRepository;
  taskTemplates: TaskTemplateRepository;
  metaTaskTemplates: MetaTaskTemplateRepository;
  commonFlows: CommonFlowRepository;
  materialKinds: MaterialKindRepository;
  materialSets: MaterialSetRepository;
  materials: MaterialRepository;
  confirmations: ConfirmationRepository;
  checks: CheckRepository;
  capabilities: CapabilityRepository;
  reviewSessions: ReviewSessionRepository;
  reviews: ReviewRepository;
  reviewAssignments: ReviewAssignmentRepository;
  expertGroups: ExpertGroupRepository;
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
  longJobs: LongJobRepository;
}

export interface RepositoryContext extends RepositoryBundle {
  maintenance: DatabaseMaintenancePort;
  runInTx<T>(fn: (txRepos: RepositoryBundle) => Promise<T>): Promise<T>;
}
