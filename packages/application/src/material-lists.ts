import { DomainError } from '../../domain/src/common/errors.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';
import type { MaterialKind } from '../../domain/src/materials/material-kinds.ts';
import {
  assertPublishable,
  assertSubmittedByList,
  missingEntries,
  normalizeMaterialListEntries,
  type MissingEntry,
} from '../../domain/src/materials/material-lists.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import type { ReviewModel } from '../../domain/src/review/review-models.ts';
import type { ReviewFacts } from '../../domain/src/tasks/meta-task-templates.ts';
import type { TaskItem } from '../../domain/src/tasks/progress.ts';
import type { MaterialList, MetaTask, Task } from '../../domain/src/tasks/tasks.ts';
import type { ReqBody, UseCaseContext } from './context.ts';
import { publishDomainEvent } from './domain-events.ts';

/**
 * 任务的材料清单（DOC-02 §8.2 editMaterialList、publishMaterialList）：业务管理员调整与发布；
 * 发布后项目人员才看到，发布后仍可修改（立即生效，通知项目人员）。办理「发布材料清单」的元任务
 * 即发布，撤回它的完成清单回到编辑中；完成「按材料清单提交」的元任务前检查本项目必需的材料。
 * 齐缺按项目的最新基线推出，只在任务树上按项目标出，不拦截评审。
 */

/** 任务的评审事实：评审任务按它的评审模型判断材料的适用条件 */
export function taskFacts(task: Task, reviewModels: readonly ReviewModel[]): ReviewFacts {
  const model = task.reviewModelId
    ? reviewModels.find((m) => m.id === task.reviewModelId)
    : undefined;
  return model ? { reviewMode: model.reviewMode, confirmBasis: model.confirmBasis } : {};
}

/** 每个项目已有资料的材料 */
async function submittedKinds(
  repos: RepositoryBundle,
  projectIds: readonly string[],
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  for (const r of await repos.materials.listKindCodesByProjects(projectIds)) {
    const set = out.get(r.projectId) ?? new Set<string>();
    set.add(r.materialKindCode);
    out.set(r.projectId, set);
  }
  return out;
}

/**
 * 任务树上的齐缺：已发布清单的任务，没有移出、没有完成的项目各缺哪些必需的材料。
 * 返回 任务 → 项目 → 缺的条目；不缺的不列。
 */
export async function materialGaps(
  repos: RepositoryBundle,
  input: {
    tasks: readonly Task[];
    lists: readonly MaterialList[];
    taskItems: readonly TaskItem[];
    projectIds: readonly string[];
  },
): Promise<Record<string, Record<string, MissingEntry[]>>> {
  const published = input.lists.filter((l) => l.status === 'PUBLISHED');
  if (published.length === 0 || input.projectIds.length === 0) return {};
  const [kinds, models, have] = await Promise.all([
    repos.materialKinds.listMaterialKinds(),
    repos.reviewModels.listReviewModels(true),
    submittedKinds(repos, input.projectIds),
  ]);
  const visible = new Set(input.projectIds);
  const out: Record<string, Record<string, MissingEntry[]>> = {};
  for (const list of published) {
    const task = input.tasks.find((t) => t.id === list.taskId);
    if (!task) continue;
    const facts = taskFacts(task, models);
    for (const item of input.taskItems) {
      if (item.taskId !== task.id || item.removedAt || item.completedAt) continue;
      if (!visible.has(item.projectId)) continue;
      const missing = missingEntries(list, kinds, have.get(item.projectId) ?? new Set(), facts);
      if (missing.length > 0) (out[task.id] ??= {})[item.projectId] = missing;
    }
  }
  return out;
}

/** 完成与材料清单有关的元任务前的检查；返回完成后要做的事 */
export async function checkMaterialRoleBeforeComplete(
  repos: RepositoryBundle,
  task: Task,
  meta: MetaTask,
  projectId: string | null,
): Promise<((tx: RepositoryBundle, completedAt: string) => Promise<void>) | null> {
  if (!meta.materialRole) return null;
  const [list, kinds] = await Promise.all([
    findList(repos, task),
    repos.materialKinds.listMaterialKinds(),
  ]);
  if (meta.materialRole === 'PUBLISH_LIST') {
    if (!list) throw new DomainError('VALIDATION_ERROR', '这个任务没有材料清单，不能发布');
    assertPublishable(list, kinds);
    // 已经发布的（例如撤回后又办理），保留原来的发布时间
    if (list.status === 'PUBLISHED') return null;
    return (tx, completedAt) => tx.tasks.setMaterialListPublished(list.id, completedAt);
  }
  if (!projectId) return null;
  const models = await repos.reviewModels.listReviewModels(true);
  const have = await submittedKinds(repos, [projectId]);
  assertSubmittedByList(list, kinds, have.get(projectId) ?? new Set(), taskFacts(task, models));
  return null;
}

/** 撤回「发布材料清单」的完成：清单回到编辑中 */
export async function afterUndoMaterialRole(tx: RepositoryBundle, task: Task, meta: MetaTask) {
  if (meta.materialRole !== 'PUBLISH_LIST') return;
  const list = await findList(tx, task);
  if (list?.status === 'PUBLISHED') await tx.tasks.setMaterialListPublished(list.id, null);
}

async function findList(repos: RepositoryBundle, task: Task) {
  return (await repos.tasks.listMaterialLists(task.projectSetId)).find((l) => l.taskId === task.id);
}

async function requireTaskAndList(ctx: UseCaseContext, projectSetId: string, taskId: string) {
  const task = await ctx.repos.tasks.findTask(taskId);
  if (!task || task.projectSetId !== projectSetId) {
    throw new DomainError('NOT_FOUND', '任务不存在');
  }
  const list = await findList(ctx.repos, task);
  if (!list) throw new DomainError('NOT_FOUND', '这个任务没有材料清单');
  return { task, list };
}

/** 通知任务里没有移出的项目的人员（负责人与成员） */
async function notifyMembers(
  tx: RepositoryBundle,
  ctx: UseCaseContext,
  task: Task,
  title: string,
  content: string,
) {
  const items = (await tx.tasks.listTaskItems(task.projectSetId)).filter(
    (r) => r.taskId === task.id && !r.removedAt && !r.completedAt,
  );
  const projectIds = items.map((r) => r.projectId);
  if (projectIds.length === 0) return;
  const projects = (await tx.projects.listProjects({ projectSetId: task.projectSetId }))
    .map((p) => p.project)
    .filter((p) => projectIds.includes(p.id));
  const ids = new Set(projects.map((p) => p.ownerId));
  for (const r of await tx.projects.listProjectMemberIdsByProjectIds(projectIds)) ids.add(r.userId);
  await publishDomainEvent(tx, {
    type: 'MATERIAL_LIST_UPDATED',
    notification: {
      recipientIds: [...ids],
      excludeActorId: ctx.actor.id,
      category: 'TODO_COMPLETE',
      title,
      content,
      targetUrl: '/',
      refEntityId: task.id,
    },
  });
}

async function audit(
  tx: RepositoryBundle,
  ctx: UseCaseContext,
  action: string,
  listId: string,
  diffSnapshot: Record<string, unknown>,
) {
  await tx.audit.recordAuditLog({
    traceId: ctx.traceId,
    actorId: ctx.actor.id,
    actorRole: actorRoleOf(ctx.actor),
    action,
    targetType: 'MATERIAL_LIST',
    targetId: listId,
    diffSnapshot,
    clientIp: ctx.clientIp,
  });
}

const kindNames = (kinds: readonly MaterialKind[], codes: readonly string[]) => {
  const byCode = new Map(kinds.map((k) => [k.code, k.name]));
  return codes.map((c) => byCode.get(c) ?? c);
};

/** 整体保存材料清单的条目；已发布的立即生效，通知项目人员材料要求有变更 */
export async function updateMaterialList(
  ctx: UseCaseContext,
  input: { projectSetId: string; taskId: string; body: ReqBody<'updateMaterialList'> },
) {
  const { task, list } = await requireTaskAndList(ctx, input.projectSetId, input.taskId);
  const kinds = await ctx.repos.materialKinds.listMaterialKinds();
  const entries = normalizeMaterialListEntries(input.body.entries, list.entries, kinds);
  await ctx.repos.runInTx(async (tx) => {
    await tx.tasks.replaceMaterialListEntries(list.id, entries);
    await audit(tx, ctx, 'MATERIAL_LIST_UPDATED', list.id, {
      taskId: task.id,
      published: list.status === 'PUBLISHED',
      before: kindNames(
        kinds,
        list.entries.map((e) => e.materialKindCode),
      ),
      after: kindNames(
        kinds,
        entries.map((e) => e.materialKindCode),
      ),
    });
    if (list.status === 'PUBLISHED') {
      await notifyMembers(
        tx,
        ctx,
        task,
        `材料要求有变更：${task.name}`,
        `「${task.name}」的材料清单已修改，请在工作台的待办中查看最新要求。`,
      );
    }
  });
  return { ...list, entries };
}

/**
 * 直接发布材料清单：只用于没有「发布材料清单」元任务的任务；有的，办理那项元任务即发布。
 */
export async function publishMaterialList(
  ctx: UseCaseContext,
  input: { projectSetId: string; taskId: string },
) {
  const { task, list } = await requireTaskAndList(ctx, input.projectSetId, input.taskId);
  const publisher = (await ctx.repos.tasks.listMetaTasks(task.projectSetId)).find(
    (m) => m.taskId === task.id && m.materialRole === 'PUBLISH_LIST',
  );
  if (publisher) {
    throw new DomainError('VALIDATION_ERROR', `请办理元任务「${publisher.name}」来发布清单`);
  }
  if (list.status === 'PUBLISHED') throw new DomainError('VALIDATION_ERROR', '材料清单已经发布');
  assertPublishable(list, await ctx.repos.materialKinds.listMaterialKinds());
  const publishedAt = new Date().toISOString();
  await ctx.repos.runInTx(async (tx) => {
    await tx.tasks.setMaterialListPublished(list.id, publishedAt);
    await audit(tx, ctx, 'MATERIAL_LIST_PUBLISHED', list.id, { taskId: task.id });
    await notifyMembers(
      tx,
      ctx,
      task,
      `材料要求已发布：${task.name}`,
      `「${task.name}」的材料清单已发布，请按清单在项目材料中提交。`,
    );
  });
  return { ...list, status: 'PUBLISHED' as const, publishedAt };
}
