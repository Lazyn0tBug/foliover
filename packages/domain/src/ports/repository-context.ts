import type { ActivityRepository } from './activities.ts';
import type { AgentTraceRepository } from './agent-traces.ts';
import type { AuditRepository } from './audit.ts';
import type { AuthRepository } from './auth.ts';
import type { ProjectSetRepository, ReviewKindRepository } from './catalog.ts';
import type { CheckRepository } from './checks.ts';
import type { CapabilityRepository } from './capabilities.ts';
import type { TaskConclusionRepository } from './task-conclusions.ts';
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

/**
 * 窄仓储端口（DOC-04 §1.1）：按五个应用域把仓储分组，用例只用自己所在域与底座的端口，
 * 跨域的读写由一致性检查（scripts/consistency/boundaries.ts）守卫。
 */

/** ① 底座：人员与账号、系统参数与模型、项目集与项目、材料、审计与运行记录 */
export interface BasePorts {
  auth: AuthRepository;
  users: UserRepository;
  expertGroups: ExpertGroupRepository;
  systemConfig: SystemConfigRepository;
  models: ModelConfigRepository;
  projectSets: ProjectSetRepository;
  projects: SkeletonProjectRepository;
  materialKinds: MaterialKindRepository;
  materialSets: MaterialSetRepository;
  materials: MaterialRepository;
  audit: AuditRepository;
  traces: AgentTraceRepository;
  longJobs: LongJobRepository;
}

/** ② 调度引擎：任务模板、任务树与元任务、任务项结论与项目终止登记 */
export interface SchedulerPorts {
  taskTemplates: TaskTemplateRepository;
  metaTaskTemplates: MetaTaskTemplateRepository;
  commonFlows: CommonFlowRepository;
  tasks: TaskRepository;
  taskConclusions: TaskConclusionRepository;
}

/** ② 评审执行器：评审、评审种类与模型、评审会、分派、评审项、评分模型与评审轮次 */
export interface ReviewPorts {
  reviewKinds: ReviewKindRepository;
  reviewModels: ReviewModelRepository;
  reviews: ReviewRepository;
  reviewSessions: ReviewSessionRepository;
  reviewAssignments: ReviewAssignmentRepository;
  activities: ActivityRepository;
  rubrics: RubricRepository;
  executions: ReviewExecutionRepository;
}

/** ② 检查执行器：检查任务、评价项、检查轮次与记录 */
export interface CheckPorts {
  checks: CheckRepository;
}

/** ③ 能力资产库：能力清单、能力目录与血缘、成果目录 */
export interface CapabilityPorts {
  capabilities: CapabilityRepository;
}

/** ④ 通知服务：只由领域事件订阅者与收件箱使用 */
export interface NotificationPorts {
  notifications: NotificationRepository;
}

/** ⑤ 看板只读：统计查询与 AI 分析存档 */
export interface DashboardReadPorts {
  dashboard: DashboardRepository;
  dashboardAnalyses: DashboardAnalysisRepository;
}

/** 全部仓储（五域端口的并集）；事务内拿到的也是这一组（运维端口除外）。 */
export interface RepositoryBundle
  extends
    BasePorts,
    SchedulerPorts,
    ReviewPorts,
    CheckPorts,
    CapabilityPorts,
    NotificationPorts,
    DashboardReadPorts {}

/** 各应用域端口包含的仓储名；一致性检查据此判断用例是否越界 */
export const PORT_GROUPS = {
  base: [
    'auth',
    'users',
    'expertGroups',
    'systemConfig',
    'models',
    'projectSets',
    'projects',
    'materialKinds',
    'materialSets',
    'materials',
    'audit',
    'traces',
    'longJobs',
  ],
  scheduler: ['taskTemplates', 'metaTaskTemplates', 'commonFlows', 'tasks', 'taskConclusions'],
  review: [
    'reviewKinds',
    'reviewModels',
    'reviews',
    'reviewSessions',
    'reviewAssignments',
    'activities',
    'rubrics',
    'executions',
  ],
  check: ['checks'],
  capability: ['capabilities'],
  notification: ['notifications'],
  dashboard: ['dashboard', 'dashboardAnalyses'],
} as const satisfies Record<string, readonly (keyof RepositoryBundle)[]>;

type PortGroupKeys = (typeof PORT_GROUPS)[keyof typeof PORT_GROUPS][number];
/** 编译期保证：RepositoryBundle 中的每个仓储都归入了 PORT_GROUPS */
type MissingFromGroups = Exclude<keyof RepositoryBundle, PortGroupKeys>;
const _everyRepositoryGrouped: [MissingFromGroups] extends [never] ? true : MissingFromGroups =
  true;
void _everyRepositoryGrouped;

export interface RepositoryContext extends RepositoryBundle {
  maintenance: DatabaseMaintenancePort;
  runInTx<T>(fn: (txRepos: RepositoryBundle) => Promise<T>): Promise<T>;
}

/**
 * 窄仓储上下文：用例只声明自己所需的端口子集（如 BasePorts & CapabilityPorts），
 * 事务内拿到的也是同一子集。完整的 RepositoryContext 在结构上兼容任意窄子集。
 */
export type ScopedRepositoryContext<P extends Partial<RepositoryBundle>> = P & {
  runInTx<T>(fn: (txRepos: P) => Promise<T>): Promise<T>;
};
