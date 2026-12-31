/**
 * 独立的成果目录用例（专利、软著、其他）：
 * 成果外部认可状态（申请/受理中、已获证/可用、已失效）独立于项目环节，同时感知来源项目进展。
 */
import crypto from 'node:crypto';
import type { AchievementStatus, AchievementType } from '../../../domain/src/capability/types.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import { actorRoleOf, can } from '../../../domain/src/common/permissions.ts';
import type { CapabilityUseCaseContext } from '../context.ts';
import { loadProjectProgress } from '../projects.ts';

function assertBizAdmin(ctx: CapabilityUseCaseContext, action: string) {
  if (!can(ctx.actor, 'PROJECT_MANAGE')) {
    throw new DomainError('FORBIDDEN_ROLE', `当前账号无权${action}`, 403);
  }
}

/** 成果目录列表 */
export async function listAchievements(
  ctx: CapabilityUseCaseContext,
  input: {
    achievementType?: string;
    status?: string;
    projectSetId?: string;
    sourceProjectId?: string;
    keyword?: string;
  },
) {
  const [items, allProjects] = await Promise.all([
    ctx.repos.capabilities.listAchievements({
      achievementType: input.achievementType || undefined,
      status: input.status || undefined,
      projectSetId: input.projectSetId || undefined,
      sourceProjectId: input.sourceProjectId || undefined,
      keyword: input.keyword || undefined,
    }),
    ctx.repos.projects.listProjects(),
  ]);
  const projectIds = [...new Set(items.map((a) => a.sourceProjectId))];
  const progressOf = await loadProjectProgress(ctx.repos, projectIds);
  const projById = new Map(allProjects.map((r) => [r.project.id, r]));

  return {
    canManage: can(ctx.actor, 'PROJECT_MANAGE'),
    achievements: items.map((a) => {
      const pRow = projById.get(a.sourceProjectId);
      return {
        ...a,
        sourceProject: pRow
          ? {
              id: pRow.project.id,
              projectCode: pRow.project.projectCode,
              name: pRow.project.name,
              projectSetId: pRow.project.projectSetId,
              projectSetName: pRow.projectSetName ?? null,
              progress: progressOf(a.sourceProjectId),
            }
          : null,
      };
    }),
  };
}

/** 直接在成果目录登记成果 */
export async function createAchievementDirect(
  ctx: CapabilityUseCaseContext,
  input: {
    body: {
      achievementType: AchievementType;
      title: string;
      status?: AchievementStatus;
      registrationNo?: string | null;
      registeredAt?: string | null;
      sourceProjectId: string;
    };
  },
) {
  assertBizAdmin(ctx, '登记成果');
  const project = await ctx.repos.projects.findProjectById(input.body.sourceProjectId);
  if (!project) throw new DomainError('NOT_FOUND', '来源项目不存在');
  const now = new Date().toISOString();
  const ach = {
    id: crypto.randomUUID(),
    achievementType: input.body.achievementType,
    title: input.body.title.trim(),
    status: input.body.status ?? (input.body.registrationNo ? 'GRANTED' : 'APPLYING'),
    registrationNo: input.body.registrationNo?.trim() || null,
    registeredAt: input.body.registeredAt?.trim() || null,
    sourceProjectId: project.id,
    sourceEntryId: null,
    createdBy: ctx.actor.id,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.repos.runInTx(async (tx) => {
    await tx.capabilities.createAchievements([ach]);
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'ACHIEVEMENT_CREATED',
      targetType: 'ACHIEVEMENT',
      targetId: ach.id,
      diffSnapshot: { title: ach.title, achievementType: ach.achievementType, status: ach.status },
      clientIp: ctx.clientIp,
    });
  });
  return { achievement: ach };
}

/** 更新成果的外部认可状态、登记号与日期 */
export async function updateAchievement(
  ctx: CapabilityUseCaseContext,
  input: {
    achievementId: string;
    body: {
      title?: string;
      achievementType?: AchievementType;
      status?: AchievementStatus;
      registrationNo?: string | null;
      registeredAt?: string | null;
    };
  },
) {
  assertBizAdmin(ctx, '更新成果');
  const ach = await ctx.repos.capabilities.findAchievement(String(input.achievementId));
  if (!ach) throw new DomainError('NOT_FOUND', '成果不存在');
  await ctx.repos.runInTx(async (tx) => {
    await tx.capabilities.updateAchievement(ach.id, {
      ...(input.body.title !== undefined ? { title: input.body.title.trim() } : {}),
      ...(input.body.achievementType !== undefined
        ? { achievementType: input.body.achievementType }
        : {}),
      ...(input.body.status !== undefined ? { status: input.body.status } : {}),
      ...(input.body.registrationNo !== undefined
        ? { registrationNo: input.body.registrationNo?.trim() || null }
        : {}),
      ...(input.body.registeredAt !== undefined
        ? { registeredAt: input.body.registeredAt?.trim() || null }
        : {}),
    });
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'ACHIEVEMENT_UPDATED',
      targetType: 'ACHIEVEMENT',
      targetId: ach.id,
      diffSnapshot: input.body,
      clientIp: ctx.clientIp,
    });
  });
  return { achievement: (await ctx.repos.capabilities.findAchievement(ach.id))! };
}
