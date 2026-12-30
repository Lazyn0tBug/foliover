/**
 * 专家组的维护（DOC-02 §4.3、§8.3 editExpertGroup）：
 * 业务管理员从人员库中有专家角色的人员中组成专家组，供专家组评审选用；只停用不删除。
 */
import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';
import {
  assertExpertGroupMembersValid,
  normalizeExpertGroupDescription,
  normalizeExpertGroupMemberIds,
  normalizeExpertGroupName,
  type ExpertGroup,
} from '../../domain/src/review/assignments/expert-groups.ts';
import type { QueryInput, ReqBody, UseCaseContext } from './context.ts';

export interface ExpertGroupMemberView {
  id: string;
  displayName: string;
  deptCode: string;
  industryCode: string;
  isExpert: boolean;
  status: string;
}

export interface ExpertGroupView extends ExpertGroup {
  members: ExpertGroupMemberView[];
}

async function enrichGroups(
  ctx: UseCaseContext,
  groups: readonly ExpertGroup[],
): Promise<ExpertGroupView[]> {
  if (groups.length === 0) return [];
  const allMemberIds = [...new Set(groups.flatMap((g) => g.memberIds))];
  const users = await ctx.repos.users.findUsersByIds(allMemberIds);
  const byId = new Map(users.map((u) => [u.id, u]));
  return groups.map((g) => ({
    ...g,
    members: g.memberIds.map((uid) => {
      const u = byId.get(uid);
      return u
        ? {
            id: u.id,
            displayName: u.displayName,
            deptCode: u.deptCode,
            industryCode: u.industryCode,
            isExpert: u.isExpert,
            status: u.status,
          }
        : {
            id: uid,
            displayName: uid,
            deptCode: '',
            industryCode: '',
            isExpert: false,
            status: 'DISABLED',
          };
    }),
  }));
}

export async function listExpertGroups(
  ctx: UseCaseContext,
  input: { query: QueryInput<'includeInactive'> },
) {
  const groups = await ctx.repos.expertGroups.listExpertGroups({
    includeInactive: input.query.includeInactive === true,
  });
  return { expertGroups: await enrichGroups(ctx, groups) };
}

export async function createExpertGroup(
  ctx: UseCaseContext,
  input: { body: ReqBody<'createExpertGroup'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const name = normalizeExpertGroupName(input.body.name);
  const description = normalizeExpertGroupDescription(input.body.description);
  const memberIds = normalizeExpertGroupMemberIds(input.body.memberIds);

  const dup = await repos.expertGroups.findExpertGroupByName(name);
  if (dup) {
    throw new DomainError('VALIDATION_ERROR', `专家组「${name}」已存在`);
  }
  const users = await repos.users.findUsersByIds(memberIds);
  assertExpertGroupMembersValid(memberIds, new Map(users.map((u) => [u.id, u])));

  const id = crypto.randomUUID();
  await repos.runInTx(async (tx) => {
    await tx.expertGroups.createExpertGroup({
      id,
      name,
      description,
      memberIds,
      createdBy: actor.id,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'EXPERT_GROUP_CREATED',
      targetType: 'EXPERT_GROUP',
      targetId: id,
      diffSnapshot: { name, memberIds },
      clientIp,
    });
  });

  const created = (await repos.expertGroups.findExpertGroupById(id))!;
  const [view] = await enrichGroups(ctx, [created]);
  return { expertGroup: view! };
}

export async function updateExpertGroup(
  ctx: UseCaseContext,
  input: { groupId: string; body: ReqBody<'updateExpertGroup'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const groupId = String(input.groupId);
  const existing = await repos.expertGroups.findExpertGroupById(groupId);
  if (!existing) {
    throw new DomainError('NOT_FOUND', '专家组不存在');
  }

  const name =
    input.body.name !== undefined ? normalizeExpertGroupName(input.body.name) : undefined;
  const description =
    input.body.description !== undefined
      ? normalizeExpertGroupDescription(input.body.description)
      : undefined;
  const memberIds =
    input.body.memberIds !== undefined
      ? normalizeExpertGroupMemberIds(input.body.memberIds)
      : undefined;
  const isActive = input.body.isActive;

  if (name && name !== existing.name) {
    const dup = await repos.expertGroups.findExpertGroupByName(name);
    if (dup && dup.id !== groupId) {
      throw new DomainError('VALIDATION_ERROR', `专家组「${name}」已存在`);
    }
  }
  if (memberIds) {
    const users = await repos.users.findUsersByIds(memberIds);
    assertExpertGroupMembersValid(memberIds, new Map(users.map((u) => [u.id, u])));
  }

  await repos.runInTx(async (tx) => {
    await tx.expertGroups.updateExpertGroup(groupId, { name, description, isActive });
    if (memberIds) {
      await tx.expertGroups.setExpertGroupMembers(groupId, memberIds);
    }
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'EXPERT_GROUP_UPDATED',
      targetType: 'EXPERT_GROUP',
      targetId: groupId,
      diffSnapshot: {
        before: { name: existing.name, isActive: existing.isActive, memberIds: existing.memberIds },
        after: {
          name: name ?? existing.name,
          isActive: isActive ?? existing.isActive,
          memberIds: memberIds ?? existing.memberIds,
        },
      },
      clientIp,
    });
  });

  const updated = (await repos.expertGroups.findExpertGroupById(groupId))!;
  const [view] = await enrichGroups(ctx, [updated]);
  return { expertGroup: view! };
}
