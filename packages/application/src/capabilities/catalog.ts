/**
 * 独立的能力与成果库用例（与研发主线彻底解耦，仅感知来源项目状态）：
 * - 能力目录：按类型、项目集、项目、可用性、关键字检索；默认按来源项目状态 + 配置依据（初验通过/终验通过）推出可用性；
 * - 能力详情：版本链、依赖/派生/复用血缘关系、通过 LINK 关联的项目列表；
 * - 业务管理员可在独立目录中直接新增/维护能力与血缘关系（派生关系校验不成环），以及切换可用性依据；
 * - 成果目录：外部认可状态（申请/受理中、已获证/可用、已失效）独立于项目状态，支持直接登记与更新。
 */
import crypto from 'node:crypto';
import {
  assertCapabilityRelationsValid,
  deriveCapabilityAvailability,
} from '../../../domain/src/capability/rules.ts';
import type {
  CapabilityAvailabilityBasis,
  CapabilityAvailabilityOverride,
  CapabilityRelationType,
  CapabilityType,
} from '../../../domain/src/capability/types.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import { actorRoleOf, can } from '../../../domain/src/common/permissions.ts';
import type { CapabilityUseCaseContext } from '../context.ts';
import { loadProjectProgress } from '../projects.ts';

const BASIS_CONFIG_KEY = 'capability.availabilityBasis';

function assertBizAdmin(ctx: CapabilityUseCaseContext, action: string) {
  if (!can(ctx.actor, 'PROJECT_MANAGE')) {
    throw new DomainError('FORBIDDEN_ROLE', `当前账号无权${action}`, 403);
  }
}

async function readAvailabilityBasis(
  ctx: CapabilityUseCaseContext,
): Promise<CapabilityAvailabilityBasis> {
  const raw = await ctx.repos.systemConfig.getConfigValue<string>(
    BASIS_CONFIG_KEY,
    'INITIAL_ACCEPTANCE',
  );
  return raw === 'FINAL_ACCEPTANCE' ? 'FINAL_ACCEPTANCE' : 'INITIAL_ACCEPTANCE';
}

export async function getCapabilitySettings(ctx: CapabilityUseCaseContext) {
  return {
    availabilityBasis: await readAvailabilityBasis(ctx),
    canManage: can(ctx.actor, 'PROJECT_MANAGE'),
  };
}

export async function updateCapabilitySettings(
  ctx: CapabilityUseCaseContext,
  input: { body: { availabilityBasis: CapabilityAvailabilityBasis } },
) {
  assertBizAdmin(ctx, '修改能力可用性依据');
  await ctx.repos.systemConfig.upsertConfig(
    BASIS_CONFIG_KEY,
    input.body.availabilityBasis,
    ctx.actor.id,
  );
  await ctx.repos.audit.recordAuditLog({
    traceId: ctx.traceId,
    actorId: ctx.actor.id,
    actorRole: actorRoleOf(ctx.actor),
    action: 'CAPABILITY_AVAILABILITY_BASIS_UPDATED',
    targetType: 'SYSTEM_CONFIG',
    targetId: BASIS_CONFIG_KEY,
    diffSnapshot: { availabilityBasis: input.body.availabilityBasis },
    clientIp: ctx.clientIp,
  });
  return { availabilityBasis: input.body.availabilityBasis };
}

/** 能力目录列表（实时感知来源项目状态与可用性） */
export async function listCapabilities(
  ctx: CapabilityUseCaseContext,
  input: {
    capabilityType?: string;
    projectSetId?: string;
    sourceProjectId?: string;
    availability?: string;
    keyword?: string;
  },
) {
  const [basis, caps, allRelations, allProjects] = await Promise.all([
    readAvailabilityBasis(ctx),
    ctx.repos.capabilities.listCapabilities({
      capabilityType: input.capabilityType || undefined,
      projectSetId: input.projectSetId || undefined,
      sourceProjectId: input.sourceProjectId || undefined,
      keyword: input.keyword || undefined,
    }),
    ctx.repos.capabilities.listAllRelations(),
    ctx.repos.projects.listProjects(),
  ]);

  const projectIds = [...new Set(caps.map((c) => c.sourceProjectId))];
  const progressOf = await loadProjectProgress(ctx.repos, projectIds);
  const projById = new Map(allProjects.map((r) => [r.project.id, r]));

  const items = caps
    .map((c) => {
      const pRow = projById.get(c.sourceProjectId);
      const progress = progressOf(c.sourceProjectId);
      const availability = deriveCapabilityAvailability(progress, basis, c.availabilityOverride);
      const relationCount = allRelations.filter(
        (r) => r.fromCapabilityId === c.id || r.toCapabilityId === c.id,
      ).length;
      return {
        ...c,
        availability,
        sourceProject: pRow
          ? {
              id: pRow.project.id,
              projectCode: pRow.project.projectCode,
              name: pRow.project.name,
              projectSetId: pRow.project.projectSetId,
              projectSetName: pRow.projectSetName ?? null,
              progress,
            }
          : null,
        relationCount,
      };
    })
    .filter((item) => !input.availability || item.availability === input.availability);

  return {
    availabilityBasis: basis,
    canManage: can(ctx.actor, 'PROJECT_MANAGE'),
    capabilities: items,
  };
}

/** 能力详情：版本链、血缘关系、LINK 关联项目 */
export async function getCapabilityDetail(
  ctx: CapabilityUseCaseContext,
  input: { capabilityId: string },
) {
  const cap = await ctx.repos.capabilities.findCapability(String(input.capabilityId));
  if (!cap) throw new DomainError('NOT_FOUND', '能力不存在');

  const [basis, allCaps, relations, linkedEntries, allProjects] = await Promise.all([
    readAvailabilityBasis(ctx),
    ctx.repos.capabilities.listCapabilities(),
    ctx.repos.capabilities.listRelationsForCapability(cap.id),
    ctx.repos.capabilities.listEntriesByTargetCapability(cap.id),
    ctx.repos.projects.listProjects(),
  ]);

  const progressOf = await loadProjectProgress(ctx.repos, [cap.sourceProjectId]);
  const capById = new Map(allCaps.map((c) => [c.id, c]));
  const projById = new Map(allProjects.map((r) => [r.project.id, r]));

  // 版本链：向前追溯 previousVersionId，向后查找子版本
  const previousVersion = cap.previousVersionId
    ? (capById.get(cap.previousVersionId) ?? null)
    : null;
  const nextVersions = allCaps.filter((c) => c.previousVersionId === cap.id);

  // 通过 LINK 关联到本能力的项目
  const linkedListIds = [
    ...new Set(
      linkedEntries
        .filter((e) => e.resolution === 'LINK' && e.status === 'REGISTERED')
        .map((e) => e.listId),
    ),
  ];
  const linkedProjects = [];
  for (const lid of linkedListIds) {
    const list = await ctx.repos.capabilities.findListById(lid);
    if (!list) continue;
    const pRow = projById.get(list.projectId);
    if (pRow) {
      linkedProjects.push({
        id: pRow.project.id,
        projectCode: pRow.project.projectCode,
        name: pRow.project.name,
        projectSetName: pRow.projectSetName ?? null,
      });
    }
  }

  const pRow = projById.get(cap.sourceProjectId);
  const progress = progressOf(cap.sourceProjectId);

  return {
    availabilityBasis: basis,
    canManage: can(ctx.actor, 'PROJECT_MANAGE'),
    capability: {
      ...cap,
      availability: deriveCapabilityAvailability(progress, basis, cap.availabilityOverride),
      sourceProject: pRow
        ? {
            id: pRow.project.id,
            projectCode: pRow.project.projectCode,
            name: pRow.project.name,
            projectSetName: pRow.projectSetName ?? null,
            progress,
          }
        : null,
    },
    previousVersion,
    nextVersions,
    linkedProjects,
    relations: relations.map((r) => ({
      ...r,
      fromName: capById.get(r.fromCapabilityId)?.name ?? r.fromCapabilityId,
      toName: capById.get(r.toCapabilityId)?.name ?? r.toCapabilityId,
    })),
  };
}

/** 直接在能力目录中登记能力（不限制项目状态，可指定上一版本） */
export async function createCapabilityDirect(
  ctx: CapabilityUseCaseContext,
  input: {
    body: {
      capabilityType: CapabilityType;
      name: string;
      description?: string;
      version?: string | null;
      previousVersionId?: string | null;
      sourceProjectId: string;
    };
  },
) {
  assertBizAdmin(ctx, '登记能力');
  const project = await ctx.repos.projects.findProjectById(input.body.sourceProjectId);
  if (!project) throw new DomainError('NOT_FOUND', '来源项目不存在');
  if (input.body.previousVersionId) {
    const prev = await ctx.repos.capabilities.findCapability(input.body.previousVersionId);
    if (!prev) throw new DomainError('NOT_FOUND', '上一版本能力不存在');
  }
  const now = new Date().toISOString();
  const cap = {
    id: crypto.randomUUID(),
    capabilityType: input.body.capabilityType,
    name: input.body.name.trim(),
    description: (input.body.description ?? '').trim(),
    version: input.body.version?.trim() || null,
    previousVersionId: input.body.previousVersionId ?? null,
    sourceProjectId: project.id,
    sourceEntryId: null,
    availabilityOverride: null,
    createdBy: ctx.actor.id,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.repos.runInTx(async (tx) => {
    await tx.capabilities.createCapabilities([cap]);
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'CAPABILITY_CREATED',
      targetType: 'CAPABILITY',
      targetId: cap.id,
      diffSnapshot: {
        name: cap.name,
        capabilityType: cap.capabilityType,
        sourceProjectId: project.id,
      },
      clientIp: ctx.clientIp,
    });
  });
  return { capability: cap };
}

/** 更新能力信息或可用性覆盖 */
export async function updateCapability(
  ctx: CapabilityUseCaseContext,
  input: {
    capabilityId: string;
    body: {
      name?: string;
      capabilityType?: CapabilityType;
      description?: string;
      version?: string | null;
      availabilityOverride?: CapabilityAvailabilityOverride | null;
    };
  },
) {
  assertBizAdmin(ctx, '更新能力');
  const cap = await ctx.repos.capabilities.findCapability(String(input.capabilityId));
  if (!cap) throw new DomainError('NOT_FOUND', '能力不存在');
  await ctx.repos.runInTx(async (tx) => {
    await tx.capabilities.updateCapability(cap.id, {
      ...(input.body.name !== undefined ? { name: input.body.name.trim() } : {}),
      ...(input.body.capabilityType !== undefined
        ? { capabilityType: input.body.capabilityType }
        : {}),
      ...(input.body.description !== undefined
        ? { description: input.body.description.trim() }
        : {}),
      ...(input.body.version !== undefined ? { version: input.body.version?.trim() || null } : {}),
      ...(input.body.availabilityOverride !== undefined
        ? { availabilityOverride: input.body.availabilityOverride }
        : {}),
    });
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'CAPABILITY_UPDATED',
      targetType: 'CAPABILITY',
      targetId: cap.id,
      diffSnapshot: input.body,
      clientIp: ctx.clientIp,
    });
  });
  return { capability: (await ctx.repos.capabilities.findCapability(cap.id))! };
}

/** 新增能力血缘关系（校验派生不成环） */
export async function addCapabilityRelation(
  ctx: CapabilityUseCaseContext,
  input: {
    body: {
      fromCapabilityId: string;
      toCapabilityId: string;
      relationType: CapabilityRelationType;
    };
  },
) {
  assertBizAdmin(ctx, '维护能力关系');
  const [from, to, existing] = await Promise.all([
    ctx.repos.capabilities.findCapability(input.body.fromCapabilityId),
    ctx.repos.capabilities.findCapability(input.body.toCapabilityId),
    ctx.repos.capabilities.listAllRelations(),
  ]);
  if (!from || !to) throw new DomainError('NOT_FOUND', '能力不存在');
  if (
    existing.some(
      (r) =>
        r.fromCapabilityId === from.id &&
        r.toCapabilityId === to.id &&
        r.relationType === input.body.relationType,
    )
  ) {
    throw new DomainError('VALIDATION_ERROR', '该能力关系已存在');
  }
  assertCapabilityRelationsValid(existing, [input.body]);

  const rel = {
    id: crypto.randomUUID(),
    fromCapabilityId: from.id,
    toCapabilityId: to.id,
    relationType: input.body.relationType,
    createdBy: ctx.actor.id,
    createdAt: new Date().toISOString(),
  };
  await ctx.repos.runInTx(async (tx) => {
    await tx.capabilities.createRelation(rel);
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'CAPABILITY_RELATION_ADDED',
      targetType: 'CAPABILITY_RELATION',
      targetId: rel.id,
      diffSnapshot: input.body,
      clientIp: ctx.clientIp,
    });
  });
  return { relation: rel };
}

export async function deleteCapabilityRelation(
  ctx: CapabilityUseCaseContext,
  input: { relationId: string },
) {
  assertBizAdmin(ctx, '删除能力关系');
  await ctx.repos.runInTx(async (tx) => {
    await tx.capabilities.deleteRelation(String(input.relationId));
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'CAPABILITY_RELATION_DELETED',
      targetType: 'CAPABILITY_RELATION',
      targetId: String(input.relationId),
      diffSnapshot: {},
      clientIp: ctx.clientIp,
    });
  });
  return { deleted: true };
}

export { createAchievementDirect, listAchievements, updateAchievement } from './achievements.ts';
