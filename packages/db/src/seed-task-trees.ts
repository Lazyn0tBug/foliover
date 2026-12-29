import crypto from 'node:crypto';
import {
  addProjectsToTaskReview,
  createReviewsForTasks,
} from '../../application/src/task-reviews.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import { isContainerTask } from '../../domain/src/tasks/progress.ts';
import { planTaskTree } from '../../domain/src/tasks/tasks.ts';
import { ruleFromModel } from '../../domain/src/review/review-rules.ts';
import { SEED_PROJ1_ID, SEED_PROJ2_ID, SEED_PROJECT_SET1_ID } from './seed-data.ts';

/** 种子项目所在的项目集 */
const SEED_PROJECTS_BY_SET: Record<string, readonly string[]> = {
  [SEED_PROJECT_SET1_ID]: [SEED_PROJ1_ID, SEED_PROJ2_ID],
};

/**
 * 种子里的项目集与正常建立的一样，按当前模板复制任务树；项目集里已有的种子项目
 * 加入每个任务（研发管理与环节除外）。种子评审按评审种类接到同种的评审任务上，
 * 没有参加的项目在任务里记为移出，已开评的任务记为已开始、材料清单记为已发布，任务的评分模型取评审所用的；
 * 评审的评审模型取任务的，已开评的评审记下评审规则；
 * 其余评审任务与正常建立时一样同时建立评审，种子项目加入评审。在调用方的事务里写入。
 */
export async function seedTaskTrees(
  tx: RepositoryBundle,
  projectSetIds: readonly string[],
  actorId: string,
): Promise<void> {
  const catalog = {
    templates: await tx.taskTemplates.listTaskTemplates(),
    flows: await tx.commonFlows.listCommonFlows(),
    metaTemplates: await tx.metaTaskTemplates.listMetaTaskTemplates(),
    materialSets: await tx.materialSets.listMaterialSets(),
    materialKinds: await tx.materialKinds.listMaterialKinds(),
  };
  const seedReviews = (await tx.reviews.listReviews({})).filter((r) => !r.taskId);
  const now = new Date().toISOString();
  for (const id of projectSetIds) {
    const plan = planTaskTree(catalog, id, () => crypto.randomUUID());
    await tx.tasks.createTasks(plan, actorId);
    const projectIds = SEED_PROJECTS_BY_SET[id] ?? [];
    const leaves = plan.tasks.filter((t) => !isContainerTask(t));
    await tx.tasks.addTaskItems(
      leaves.flatMap((t) => projectIds.map((projectId) => ({ taskId: t.id, projectId }))),
    );
    const linked = new Set<string>();
    for (const review of seedReviews) {
      const items = await tx.activities.listActivitiesByReview(review.id);
      if (!items.some((i) => projectIds.includes(i.projectId))) continue;
      const task = leaves.find((t) => t.templateCode === review.kindCode && !linked.has(t.id));
      if (!task) continue;
      linked.add(task.id);
      const model = task.reviewModelId
        ? await tx.reviewModels.findReviewModelById(task.reviewModelId)
        : undefined;
      await tx.reviews.updateReview(review.id, {
        taskId: task.id,
        reviewModelId: model?.id ?? null,
        reviewRule: review.status !== 'PLANNING' && model ? ruleFromModel(model) : undefined,
      });
      const baseline = await tx.rubrics.findReviewBaseline(review.id);
      if (baseline) await tx.tasks.updateTask(task.id, { rubricId: baseline.rubricId }, actorId);
      if (review.status !== 'PLANNING') {
        await tx.tasks.setTaskStartedAt(task.id, now);
        // 已开评的评审，材料要求早已发布
        const list = plan.materialLists.find((l) => l.taskId === task.id);
        if (list) await tx.tasks.setMaterialListPublished(list.id, now);
      }
      for (const projectId of projectIds) {
        if (items.some((i) => i.projectId === projectId)) continue;
        await tx.tasks.updateTaskItem(task.id, projectId, {
          removedAt: now,
          removedBy: actorId,
          removedReason: '未参加此评审',
        });
      }
    }
    const fresh = leaves.filter((t) => t.taskKind === 'REVIEW' && !linked.has(t.id));
    await createReviewsForTasks(tx, fresh, actorId);
    for (const task of fresh) {
      await addProjectsToTaskReview(tx, task, [...projectIds], actorId);
    }
  }
}
