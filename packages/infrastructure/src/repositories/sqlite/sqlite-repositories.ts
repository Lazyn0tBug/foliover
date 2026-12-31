import { AsyncLocalStorage } from 'node:async_hooks';
import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { DatabaseMaintenancePort } from '../../../../domain/src/ports/maintenance.ts';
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

export function createSqliteRepositoryContext(db: DbClient): RepositoryContext {
  // A single DatabaseSync handle is shared by every request. While an explicit transaction is open
  // (and awaiting inside its callback), any other request's statement on the same handle would run
  // INSIDE that transaction: it would see uncommitted rows and be rolled back with it. So every
  // repository call made outside the transaction's async context waits on the same mutex.
  // Calls made from inside the transaction callback (tracked via AsyncLocalStorage) run directly,
  // and a nested runInTx joins the already-open transaction instead of deadlocking on the mutex.
  let lockTail: Promise<void> = Promise.resolve();
  const txContext = new AsyncLocalStorage<true>();

  const withConnectionLock = async <T>(work: () => Promise<T>): Promise<T> => {
    let release!: () => void;
    const prev = lockTail;
    lockTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await work();
    } finally {
      release();
    }
  };

  const runInTx = async <T>(fn: (txRepos: RepositoryBundle) => Promise<T>): Promise<T> => {
    if (txContext.getStore()) {
      // Nested call from inside an open transaction: join it.
      return fn(bundle);
    }
    return withConnectionLock(async () => {
      db.exec('BEGIN IMMEDIATE;');
      try {
        const result = await txContext.run(true, () => fn(bundle));
        db.exec('COMMIT;');
        return result;
      } catch (err) {
        try {
          db.exec('ROLLBACK;');
        } catch {
          // ignore rollback error if already rolled back
        }
        throw err;
      }
    });
  };

  const guardRepository = <R extends object>(repo: R): R => {
    const guarded = {} as Record<string, unknown>;
    for (const [key, value] of Object.entries(repo)) {
      if (typeof value === 'function') {
        const method = value as (...args: unknown[]) => Promise<unknown>;
        guarded[key] = (...args: unknown[]) =>
          txContext.getStore() ? method(...args) : withConnectionLock(() => method(...args));
      } else {
        guarded[key] = value;
      }
    }
    return guarded as R;
  };

  const { auth } = createAuthRepositories(db);
  const { users } = createUserRepositories(db);
  const { systemConfig } = createSystemConfigRepositories(db);
  const { models } = createModelConfigRepositories(db);
  const { projectSets } = createCatalogRepositories(db);
  const { taskTemplates, metaTaskTemplates, commonFlows, reviewKinds, reviewModels } =
    createTemplateRepositories(db);
  const { materialKinds, materialSets } = createMaterialCatalogRepositories(db);
  const materials = createMaterialRepository(db);
  const taskConclusions = createTaskConclusionRepository(db);
  const checks = createCheckRepository(db);
  const capabilities = createCapabilityRepository(db);
  const reviewSessions = createReviewSessionRepository(db);
  const { projects } = createProjectRepositories(db);
  const { reviews, reviewAssignments } = createReviewRepositories(db);
  const expertGroups = createExpertGroupRepository(db);
  const tasks = createTaskRepository(db);
  const { activities } = createActivityRepositories(db);
  const { rubrics } = createRubricRepositories(db);
  const { executions } = createExecutionRepositories(db);
  const { notifications } = createNotificationRepositories(db);
  const { audit, traces } = createAuditTraceRepositories(db);
  const { dashboard, dashboardAnalyses } = createDashboardRepositories(db);
  const { longJobs } = createLongJobRepositories(db);

  const maintenance: DatabaseMaintenancePort = {
    driver: 'sqlite',
    storageEngineLabel: 'SQLite (WAL) · 单机',
    backupFileExtension: '.sqlite',

    async pingDbLatency() {
      const start = Date.now();
      db.prepare(`SELECT 1 AS ok`).get();
      return Date.now() - start;
    },

    async backupDatabaseSnapshot(backupFilePath) {
      // 备份路径走参数绑定，不再手工转义单引号拼进 SQL
      db.prepare('VACUUM INTO ?').run(backupFilePath);
    },
    async isBackupClientAligned() {
      return true;
    },
    async close() {
      db.close();
    },
  };

  const bundle: RepositoryBundle = {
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

  return {
    auth: guardRepository(auth),
    users: guardRepository(users),
    systemConfig: guardRepository(systemConfig),
    models: guardRepository(models),
    projectSets: guardRepository(projectSets),
    reviewKinds: guardRepository(reviewKinds),
    reviewModels: guardRepository(reviewModels),
    taskTemplates: guardRepository(taskTemplates),
    metaTaskTemplates: guardRepository(metaTaskTemplates),
    commonFlows: guardRepository(commonFlows),
    materialKinds: guardRepository(materialKinds),
    materialSets: guardRepository(materialSets),
    materials: guardRepository(materials),
    taskConclusions: guardRepository(taskConclusions),
    checks: guardRepository(checks),
    capabilities: guardRepository(capabilities),
    reviewSessions: guardRepository(reviewSessions),
    reviews: guardRepository(reviews),
    reviewAssignments: guardRepository(reviewAssignments),
    expertGroups: guardRepository(expertGroups),
    tasks: guardRepository(tasks),
    projects: guardRepository(projects),
    activities: guardRepository(activities),
    rubrics: guardRepository(rubrics),
    executions: guardRepository(executions),
    notifications: guardRepository(notifications),
    audit: guardRepository(audit),
    traces: guardRepository(traces),
    dashboard: guardRepository(dashboard),
    dashboardAnalyses: guardRepository(dashboardAnalyses),
    longJobs: guardRepository(longJobs),
    maintenance: guardRepository(maintenance),
    runInTx,
  };
}
