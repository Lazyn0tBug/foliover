/**
 * 交付环节用例（DOC-02 §4.7、§8.5）：
 * - 成果归集确认：材料不齐不拦截（界面标出齐缺与月报数），确认后项目即完成交付（DELIVERED），与能力入库彻底解耦；
 * - 拟入库清单（可选入口）：项目人员或业务管理员可提交拟入库清单、逐条确定新增/新版本/关联并一键登记到能力与成果库；
 *   没有可入库能力/成果的项目无须提交清单，也不阻塞交付。
 */
import crypto from 'node:crypto';
import {
  assertCapabilityRelationsValid,
  assertEntryResolution,
  assertListReadyForRegistration,
  normalizeListEntry,
} from '../../../domain/src/capability/rules.ts';
import type {
  Achievement,
  AchievementType,
  Capability,
  CapabilityEntryKind,
  CapabilityListEntry,
  CapabilityRelationType,
  CapabilityType,
  EntryResolution,
} from '../../../domain/src/capability/types.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import { actorRoleOf, can } from '../../../domain/src/common/permissions.ts';
import {
  materialRefsOf,
  normalizeConfirmationNote,
  supersedesFor,
  validConfirmation,
  type Confirmation,
} from '../../../domain/src/tasks/confirmations.ts';
import type { UseCaseContext } from '../context.ts';
import { loadProjectProgress } from '../projects.ts';
import { loadProjectMaterials } from '../review-confirmations.ts';
import { assertCanViewProject } from '../review-shared.ts';

function assertBizAdmin(ctx: UseCaseContext, action: string) {
  if (!can(ctx.actor, 'PROJECT_MANAGE')) {
    throw new DomainError('FORBIDDEN_ROLE', `当前账号无权${action}`, 403);
  }
}

/** 交付工作台列表：按项目集查看项目交付状态（成果归集确认 + 可选能力清单状态） */
export async function listDeliveryProjects(ctx: UseCaseContext, input: { projectSetId?: string }) {
  const [allRows, memberIds, progressOf] = await Promise.all([
    ctx.repos.projects.listProjects({ projectSetId: input.projectSetId || undefined }),
    ctx.repos.projects.listMemberProjectIds(ctx.actor.id),
    loadProjectProgress(ctx.repos),
  ]);
  const seeAll = can(ctx.actor, 'PROJECT_VIEW_ALL');
  const memberSet = new Set(memberIds);
  const visible = allRows.filter((r) => seeAll || memberSet.has(r.project.id));
  const projectIds = visible.map((r) => r.project.id);

  const [confirmations, allCaps, allAchs] = await Promise.all([
    projectIds.length
      ? ctx.repos.confirmations.listByTargets('PROJECT', projectIds)
      : Promise.resolve([]),
    ctx.repos.capabilities.listCapabilities({ projectSetId: input.projectSetId || undefined }),
    ctx.repos.capabilities.listAchievements({ projectSetId: input.projectSetId || undefined }),
  ]);

  const confByProj = new Map<string, Confirmation[]>();
  for (const c of confirmations) {
    if (!c.projectId) continue;
    const list = confByProj.get(c.projectId) ?? [];
    list.push(c);
    confByProj.set(c.projectId, list);
  }

  const projects = visible.map((r) => {
    const pid = r.project.id;
    const confs = confByProj.get(pid) ?? [];
    const collectionConf =
      validConfirmation(confs.filter((c) => c.kind === 'OUTCOME_COLLECTION_CONFIRMATION')) ?? null;
    const prog = progressOf(pid);
    return {
      id: pid,
      projectCode: r.project.projectCode,
      name: r.project.name,
      projectSetId: r.project.projectSetId,
      projectSetName: r.projectSetName ?? null,
      progress: prog,
      outcomeCollectionConfirmation: collectionConf,
      capabilityCount: allCaps.filter((c) => c.sourceProjectId === pid).length,
      achievementCount: allAchs.filter((a) => a.sourceProjectId === pid).length,
    };
  });

  return {
    canManage: can(ctx.actor, 'PROJECT_MANAGE'),
    projects,
  };
}

/** 登记成果归集确认 -> 项目完成交付（DELIVERED），自动退出月报检查范围 */
export async function confirmOutcomeCollection(
  ctx: UseCaseContext,
  input: {
    projectId: string;
    body: { materialIds?: string[]; note?: string | null; supersedesId?: string | null };
  },
) {
  assertBizAdmin(ctx, '登记成果归集确认');
  const projectId = String(input.projectId);
  const project = await ctx.repos.projects.findProjectById(projectId);
  if (!project) throw new DomainError('NOT_FOUND', '项目不存在');

  const materialIds = [...new Set((input.body.materialIds ?? []).map(String).filter(Boolean))];
  const foundMaterials = await loadProjectMaterials(ctx.repos, projectId, materialIds);
  const existing = (await ctx.repos.confirmations.listByTargets('PROJECT', [projectId])).filter(
    (c) => c.kind === 'OUTCOME_COLLECTION_CONFIRMATION',
  );
  const supersedesId = supersedesFor(existing, input.body.supersedesId, '成果归集确认');
  const note = normalizeConfirmationNote(input.body.note, '说明');
  const now = new Date().toISOString();

  const confirmation: Confirmation = {
    id: crypto.randomUUID(),
    kind: 'OUTCOME_COLLECTION_CONFIRMATION',
    targetType: 'PROJECT',
    targetId: projectId,
    projectId,
    result: 'CONFIRMED',
    basis: materialIds.length > 0 ? 'SIGNED_MATERIAL' : null,
    materials: materialRefsOf(foundMaterials),
    note,
    supersedesId,
    registeredBy: ctx.actor.id,
    registeredAt: now,
  };

  await ctx.repos.runInTx(async (tx) => {
    await tx.confirmations.insertConfirmation(confirmation);
    if (project.projectSetId) {
      const tasks = await tx.tasks.listTasks(project.projectSetId);
      const collectionTask = tasks.find((t) => t.templateCode === 'OUTCOME_COLLECTION');
      if (collectionTask) {
        if (!collectionTask.startedAt) await tx.tasks.setTaskStartedAt(collectionTask.id, now);
        await tx.tasks.updateTaskItem(collectionTask.id, projectId, {
          completedAt: now,
          completedBy: ctx.actor.id,
        });
      }
    }
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'OUTCOME_COLLECTION_CONFIRMED',
      targetType: 'PROJECT',
      targetId: projectId,
      diffSnapshot: { materialCount: materialIds.length, supersedesId },
      clientIp: ctx.clientIp,
    });
  });

  const members = await ctx.repos.projects.getProjectMemberIds(projectId);
  for (const uid of new Set(members)) {
    if (uid === ctx.actor.id) continue;
    await ctx.repos.notifications.insertNotification({
      id: crypto.randomUUID(),
      recipientId: uid,
      category: 'SYSTEM',
      title: `${project.name}：成果归集已确认并交付`,
      content: `项目「${project.name}」的成果归集已确认，项目状态已更新为已交付。`,
      targetUrl: `/projects/${projectId}`,
      refEntityId: projectId,
    });
  }

  return { confirmation };
}

/** 读取项目的拟入库能力清单与条目 */
export async function getProjectCapabilityList(ctx: UseCaseContext, input: { projectId: string }) {
  const projectId = String(input.projectId);
  const project = await assertCanViewProject(ctx.repos, ctx.actor, projectId);
  if (!project.projectSetId) {
    return {
      list: null,
      entries: [],
      canUpload: false,
      canManage: can(ctx.actor, 'PROJECT_MANAGE'),
    };
  }
  const tasks = await ctx.repos.tasks.listTasks(project.projectSetId);
  const intakeTask = tasks.find((t) => t.taskKind === 'CAPABILITY_INTAKE');
  if (!intakeTask) {
    return {
      list: null,
      entries: [],
      canUpload: false,
      canManage: can(ctx.actor, 'PROJECT_MANAGE'),
    };
  }
  const list = await ctx.repos.capabilities.findListByTaskAndProject(intakeTask.id, projectId);
  const entries = list ? await ctx.repos.capabilities.listEntriesByList(list.id) : [];
  const memberRole = await ctx.repos.projects.getProjectMemberRole(projectId, ctx.actor.id);
  return {
    taskId: intakeTask.id,
    list,
    entries,
    canUpload: can(ctx.actor, 'PROJECT_MANAGE') || Boolean(memberRole),
    canManage: can(ctx.actor, 'PROJECT_MANAGE'),
  };
}

/** 上传/保存项目的拟入库能力与成果清单（项目成员或业务管理员） */
export async function uploadCapabilityList(
  ctx: UseCaseContext,
  input: {
    projectId: string;
    body: {
      materialId?: string | null;
      note?: string | null;
      entries: Array<{
        name: string;
        entryKind: CapabilityEntryKind;
        typeCode: string;
        description?: string | null;
        version?: string | null;
        registrationNo?: string | null;
        registeredAt?: string | null;
      }>;
    };
  },
) {
  const projectId = String(input.projectId);
  const project = await ctx.repos.projects.findProjectById(projectId);
  if (!project || !project.projectSetId) throw new DomainError('NOT_FOUND', '项目不存在');
  const memberRole = await ctx.repos.projects.getProjectMemberRole(projectId, ctx.actor.id);
  if (!can(ctx.actor, 'PROJECT_MANAGE') && !memberRole) {
    throw new DomainError('FORBIDDEN_ROLE', '只有本项目成员或业务管理员可以上传能力清单', 403);
  }
  const tasks = await ctx.repos.tasks.listTasks(project.projectSetId);
  const intakeTask = tasks.find((t) => t.taskKind === 'CAPABILITY_INTAKE');
  if (!intakeTask) throw new DomainError('NOT_FOUND', '项目集任务树中未找到能力入库任务');

  if (input.body.materialId) {
    await loadProjectMaterials(ctx.repos, projectId, [input.body.materialId]);
  }
  const normalizedEntries = input.body.entries.map(normalizeListEntry);
  const existing = await ctx.repos.capabilities.findListByTaskAndProject(intakeTask.id, projectId);
  const now = new Date().toISOString();
  const listId = existing?.id ?? crypto.randomUUID();
  const list = {
    id: listId,
    taskId: intakeTask.id,
    projectId,
    materialId: input.body.materialId ?? null,
    note: normalizeConfirmationNote(input.body.note, '说明'),
    uploadedBy: ctx.actor.id,
    uploadedAt: now,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  const entries: CapabilityListEntry[] = normalizedEntries.map((e) => ({
    id: crypto.randomUUID(),
    listId,
    ...e,
    resolution: e.entryKind === 'ACHIEVEMENT' ? 'NEW' : null,
    targetCapabilityId: null,
    status: 'PENDING',
    createdAt: now,
    updatedAt: now,
  }));

  await ctx.repos.runInTx(async (tx) => {
    await tx.capabilities.upsertList(list);
    await tx.capabilities.replacePendingEntries(listId, entries);
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'CAPABILITY_LIST_UPLOADED',
      targetType: 'CAPABILITY_LIST',
      targetId: listId,
      diffSnapshot: { projectId, entryCount: entries.length },
      clientIp: ctx.clientIp,
    });
  });

  const savedEntries = await ctx.repos.capabilities.listEntriesByList(listId);
  return { list, entries: savedEntries };
}

/** 业务管理员确定拟入库条目的处理方式（NEW / NEW_VERSION / LINK） */
export async function resolveEntry(
  ctx: UseCaseContext,
  input: {
    entryId: string;
    body: { resolution: EntryResolution; targetCapabilityId?: string | null };
  },
) {
  assertBizAdmin(ctx, '处理拟入库条目');
  const entry = await ctx.repos.capabilities.findEntry(String(input.entryId));
  if (!entry) throw new DomainError('NOT_FOUND', '拟入库条目不存在');
  const targetId = input.body.targetCapabilityId ? String(input.body.targetCapabilityId) : null;
  assertEntryResolution(entry, input.body.resolution, targetId);
  if (targetId) {
    const cap = await ctx.repos.capabilities.findCapability(targetId);
    if (!cap) throw new DomainError('NOT_FOUND', '指向的已有能力不存在');
  }
  await ctx.repos.runInTx(async (tx) => {
    await tx.capabilities.updateEntryResolution(entry.id, input.body.resolution, targetId);
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'CAPABILITY_ENTRY_RESOLVED',
      targetType: 'CAPABILITY_LIST_ENTRY',
      targetId: entry.id,
      diffSnapshot: { resolution: input.body.resolution, targetCapabilityId: targetId },
      clientIp: ctx.clientIp,
    });
  });
  const updated = await ctx.repos.capabilities.findEntry(entry.id);
  return { entry: updated! };
}

/** 业务管理员将已确定处理方式的清单条目一键登记入库（含可选能力关系，校验派生不成环） */
export async function registerCapabilities(
  ctx: UseCaseContext,
  input: {
    listId: string;
    body: {
      relations?: Array<{
        fromCapabilityId: string;
        toCapabilityId: string;
        relationType: CapabilityRelationType;
      }>;
    };
  },
) {
  assertBizAdmin(ctx, '登记能力与成果入库');
  const list = await ctx.repos.capabilities.findListById(String(input.listId));
  if (!list) throw new DomainError('NOT_FOUND', '能力清单不存在');
  const entries = await ctx.repos.capabilities.listEntriesByList(list.id);
  const pending = entries.filter((e) => e.status === 'PENDING');
  assertListReadyForRegistration(pending);

  const existingRelations = await ctx.repos.capabilities.listAllRelations();
  const addedRelations = input.body.relations ?? [];
  if (addedRelations.length > 0) {
    assertCapabilityRelationsValid(existingRelations, addedRelations);
  }

  const now = new Date().toISOString();
  const newCaps: Capability[] = [];
  const newAchs: Achievement[] = [];

  for (const e of pending) {
    if (e.entryKind === 'CAPABILITY') {
      if (e.resolution === 'NEW' || e.resolution === 'NEW_VERSION') {
        newCaps.push({
          id: crypto.randomUUID(),
          capabilityType: e.typeCode as CapabilityType,
          name: e.name,
          description: e.description ?? '',
          version: e.version,
          previousVersionId: e.resolution === 'NEW_VERSION' ? e.targetCapabilityId : null,
          sourceProjectId: list.projectId,
          sourceEntryId: e.id,
          availabilityOverride: null,
          createdBy: ctx.actor.id,
          createdAt: now,
          updatedAt: now,
        });
      }
      // LINK 不新建 Capability，保留 entry 的 targetCapabilityId 供能力详情反查关联项目
    } else {
      newAchs.push({
        id: crypto.randomUUID(),
        achievementType: e.typeCode as AchievementType,
        title: e.name,
        status: e.registrationNo ? 'GRANTED' : 'APPLYING',
        registrationNo: e.registrationNo,
        registeredAt: e.registeredAt,
        sourceProjectId: list.projectId,
        sourceEntryId: e.id,
        createdBy: ctx.actor.id,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  await ctx.repos.runInTx(async (tx) => {
    if (newCaps.length > 0) await tx.capabilities.createCapabilities(newCaps);
    if (newAchs.length > 0) await tx.capabilities.createAchievements(newAchs);
    for (const r of addedRelations) {
      await tx.capabilities.createRelation({
        id: crypto.randomUUID(),
        fromCapabilityId: r.fromCapabilityId,
        toCapabilityId: r.toCapabilityId,
        relationType: r.relationType,
        createdBy: ctx.actor.id,
        createdAt: now,
      });
    }
    await tx.capabilities.markEntriesRegistered(pending.map((e) => e.id));
    await tx.tasks.updateTaskItem(list.taskId, list.projectId, {
      completedAt: now,
      completedBy: ctx.actor.id,
    });
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'CAPABILITIES_REGISTERED',
      targetType: 'CAPABILITY_LIST',
      targetId: list.id,
      diffSnapshot: {
        projectId: list.projectId,
        capabilitiesCreated: newCaps.length,
        achievementsCreated: newAchs.length,
        linkedCount: pending.filter((e) => e.resolution === 'LINK').length,
      },
      clientIp: ctx.clientIp,
    });
  });

  return {
    capabilitiesCreated: newCaps.length,
    achievementsCreated: newAchs.length,
    linkedCount: pending.filter((e) => e.resolution === 'LINK').length,
  };
}
