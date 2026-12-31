import type { Sql } from 'postgres';
import type {
  RepositoryBundle,
  RepositoryContext,
} from '../../../../domain/src/ports/repository-context.ts';
import { createAuthRepositories } from './auth.ts';
import { createUserRepositories } from './users.ts';
import { createSystemConfigRepositories } from './system-config.ts';
import { createModelConfigRepositories } from './models.ts';
import { createCatalogRepositories } from './catalog.ts';
import { createTaskRepository } from './tasks.ts';
import { createMaterialCatalogRepositories } from './material-catalog.ts';
import { createMaterialRepository } from './materials.ts';
import { createCapabilityRepository } from './capabilities.ts';
import { createCheckRepository } from './checks.ts';
import { createTaskConclusionRepository } from './task-conclusions.ts';
import { createReviewSessionRepository } from './review-sessions.ts';
import { createTemplateRepositories } from './templates.ts';
import { createProjectRepositories } from './projects.ts';
import { createReviewRepositories } from './reviews.ts';
import { createExpertGroupRepository } from './expert-groups.ts';
import { createActivityRepositories } from './activities.ts';
import { createRubricRepositories } from './rubrics.ts';
import { createExecutionRepositories } from './executions.ts';
import { createNotificationRepositories } from './notifications.ts';
import { createAuditTraceRepositories } from './audit-traces.ts';
import { createDashboardRepositories } from './dashboard.ts';
import { createLongJobRepositories } from './long-jobs.ts';
import { createPgMaintenance } from './maintenance.ts';

export function createPgRepositoryContext(sql: Sql, databaseUrl: string): RepositoryContext {
  const buildBundle = (q: Sql): RepositoryBundle => {
    const { auth } = createAuthRepositories(q);
    const { users } = createUserRepositories(q);
    const { systemConfig } = createSystemConfigRepositories(q);
    const { models } = createModelConfigRepositories(q);
    const { projectSets } = createCatalogRepositories(q);
    const { taskTemplates, metaTaskTemplates, commonFlows, reviewKinds, reviewModels } =
      createTemplateRepositories(q);
    const { materialKinds, materialSets } = createMaterialCatalogRepositories(q);
    const materials = createMaterialRepository(q);
    const taskConclusions = createTaskConclusionRepository(q);
    const checks = createCheckRepository(q);
    const capabilities = createCapabilityRepository(q);
    const reviewSessions = createReviewSessionRepository(q);
    const { projects } = createProjectRepositories(q);
    const { reviews, reviewAssignments } = createReviewRepositories(q);
    const expertGroups = createExpertGroupRepository(q);
    const tasks = createTaskRepository(q);
    const { activities } = createActivityRepositories(q);
    const { rubrics } = createRubricRepositories(q);
    const { executions } = createExecutionRepositories(q);
    const { notifications } = createNotificationRepositories(q);
    const { audit, traces } = createAuditTraceRepositories(q);
    const { dashboard, dashboardAnalyses } = createDashboardRepositories(q);
    const { longJobs } = createLongJobRepositories(q);

    return {
      auth,
      users,
      systemConfig,
      models,
      projectSets,
      reviewKinds,
      reviewModels,
      taskTemplates,
      metaTaskTemplates,
      commonFlows,
      materialKinds,
      materialSets,
      materials,
      taskConclusions,
      checks,
      capabilities,
      reviewSessions,
      reviews,
      reviewAssignments,
      expertGroups,
      tasks,
      projects,
      activities,
      rubrics,
      executions,
      notifications,
      audit,
      traces,
      dashboard,
      dashboardAnalyses,
      longJobs,
    };
  };

  const maintenance = createPgMaintenance(sql, databaseUrl);

  const rootBundle = buildBundle(sql);

  const runInTx = async <T>(fn: (txRepos: RepositoryBundle) => Promise<T>): Promise<T> => {
    const res = await sql.begin(async (tx) => fn(buildBundle(tx as unknown as Sql)));
    return res as T;
  };

  return {
    ...rootBundle,
    maintenance,
    runInTx,
  };
}
