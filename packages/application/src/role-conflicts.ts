/**
 * 按范围的兼任冲突检查（DOC-02 §7.2 第 10 条）：
 * 同一项目集中，项目人员不担任业务管理员。
 * 组织评审的业务管理员与参评项目的项目人员不担任专家，由回避/兼任冲突规则在分派、开评与换人处统一检查。
 */
import { assertNotProjectSetMemberForBizAdmin } from '../../domain/src/common/permissions.ts';
import type { UserRecord } from '../../domain/src/common/types.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import type { Review } from '../../domain/src/review/types.ts';

/** 检查当前业务管理员是否兼任该项目集里任一项目的项目人员。 */
export async function assertActorNotProjectSetMember(
  repos: Pick<RepositoryBundle, 'projects'>,
  actor: Pick<UserRecord, 'id' | 'displayName'>,
  projectSetId: string | null | undefined,
): Promise<void> {
  if (!projectSetId) return;
  const memberProjectIds = await repos.projects.listMemberProjectIds(actor.id);
  if (memberProjectIds.length === 0) return;
  const projects = await repos.projects.findProjectsByIds(memberProjectIds);
  const conflict = projects.some((p) => p.projectSetId === projectSetId);
  assertNotProjectSetMemberForBizAdmin(conflict, actor.displayName);
}

/** 评审操作前检查：当前业务管理员不能是该评审所属项目集的项目人员。 */
export async function assertReviewBizAdminNoConflict(
  repos: Pick<RepositoryBundle, 'projects' | 'tasks'>,
  actor: Pick<UserRecord, 'id' | 'displayName'>,
  review: Pick<Review, 'taskId'> | undefined,
): Promise<void> {
  if (!review?.taskId) return;
  const task = await repos.tasks.findTask(review.taskId);
  if (!task) return;
  await assertActorNotProjectSetMember(repos, actor, task.projectSetId);
}
