import crypto from 'node:crypto';
import type { TaskRepository } from '../../domain/src/ports/tasks.ts';
import type {
  CommonFlowRepository,
  MaterialKindRepository,
  MaterialSetRepository,
  MetaTaskTemplateRepository,
  TaskTemplateRepository,
} from '../../domain/src/ports/templates.ts';
import { isContainerTask } from '../../domain/src/tasks/progress.ts';
import { planTaskTree } from '../../domain/src/tasks/tasks.ts';
import { SEED_PROJ1_ID, SEED_PROJ2_ID, SEED_PROJECT_SET1_ID } from './seed-data.ts';

/** 种子项目所在的项目集 */
const SEED_PROJECTS_BY_SET: Record<string, readonly string[]> = {
  [SEED_PROJECT_SET1_ID]: [SEED_PROJ1_ID, SEED_PROJ2_ID],
};

/**
 * 种子里的项目集与正常建立的一样，按当前模板复制任务树；项目集里已有的种子项目
 * 加入每个任务（研发管理与环节除外）。
 */
export async function seedTaskTrees(
  repos: {
    taskTemplates: TaskTemplateRepository;
    commonFlows: CommonFlowRepository;
    metaTaskTemplates: MetaTaskTemplateRepository;
    materialSets: MaterialSetRepository;
    materialKinds: MaterialKindRepository;
    tasks: TaskRepository;
  },
  projectSetIds: readonly string[],
  actorId: string,
): Promise<void> {
  const catalog = {
    templates: await repos.taskTemplates.listTaskTemplates(),
    flows: await repos.commonFlows.listCommonFlows(),
    metaTemplates: await repos.metaTaskTemplates.listMetaTaskTemplates(),
    materialSets: await repos.materialSets.listMaterialSets(),
    materialKinds: await repos.materialKinds.listMaterialKinds(),
  };
  for (const id of projectSetIds) {
    const plan = planTaskTree(catalog, id, () => crypto.randomUUID());
    await repos.tasks.createTasks(plan, actorId);
    const projectIds = SEED_PROJECTS_BY_SET[id] ?? [];
    await repos.tasks.addTaskItems(
      plan.tasks
        .filter((t) => !isContainerTask(t))
        .flatMap((t) => projectIds.map((projectId) => ({ taskId: t.id, projectId }))),
    );
  }
}
