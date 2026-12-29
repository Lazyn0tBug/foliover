import crypto from 'node:crypto';
import type { TaskRepository } from '../../domain/src/ports/tasks.ts';
import type {
  CommonFlowRepository,
  MaterialKindRepository,
  MaterialSetRepository,
  MetaTaskTemplateRepository,
  TaskTemplateRepository,
} from '../../domain/src/ports/templates.ts';
import { planTaskTree } from '../../domain/src/tasks/tasks.ts';

/** 种子里的项目集与正常建立的一样，按当前模板复制任务树。 */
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
    await repos.tasks.createTasks(
      planTaskTree(catalog, id, () => crypto.randomUUID()),
      actorId,
    );
  }
}
