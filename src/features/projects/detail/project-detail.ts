import type { MaterialRef } from '../../../../packages/domain/src/skeleton/types.ts';
import type { ProjectActivity, ProjectDetail } from '../../../api/projects.ts';
import { PROJECT_PROGRESS_NOT_STARTED } from '../../../lib/labels.ts';

/**
 * 项目详情页的纯规则（不碰网络与界面，配单测）：
 * 看板显示哪些阶段、谁能改项目、活动行上显示什么、能做什么。
 */

type Stage = ProjectDetail['stages'][number];

export interface StageGroup {
  stage: Stage;
  activities: ProjectActivity[];
}

/**
 * 看板分组：按阶段顺序；只显示启用的、当前所在的、或已挂了活动的阶段
 * （停用但有活动的阶段仍要显示，否则活动看不到）。组内活动按顺序排。
 */
export function stageGroups(
  data: Pick<ProjectDetail, 'stages' | 'activities'> & {
    project: Pick<ProjectDetail['project'], 'currentStageCode'>;
  },
): StageGroup[] {
  const stages = [...data.stages].sort((a, b) => a.sortOrder - b.sortOrder);
  const acts = data.activities;
  return stages
    .filter(
      (s) =>
        s.isActive ||
        s.stageCode === data.project.currentStageCode ||
        acts.some((a) => a.stageCode === s.stageCode),
    )
    .map((stage) => ({
      stage,
      activities: acts
        .filter((a) => a.stageCode === stage.stageCode)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    }));
}

/** 项目状态由研发阶段评审通过推出，不能手工修改；还没有阶段通过时显示「未开始」。 */
export function projectProgressMeta(progress: ProjectDetail['progress']) {
  return progress?.stageCode
    ? { label: progress.label, tone: 'text-blue-700' }
    : { label: PROJECT_PROGRESS_NOT_STARTED, tone: 'text-slate-500' };
}

/** 能改项目属性与成员：有项目管理能力，或是项目负责人（创建者或负责人成员）。 */
export function canEditProject(
  canManageProjects: boolean,
  userId: string,
  project: Pick<ProjectDetail['project'], 'ownerId'>,
  members: ReadonlyArray<Pick<ProjectDetail['members'][number], 'userId' | 'role'>>,
): boolean {
  if (canManageProjects || project.ownerId === userId) return true;
  return members.find((m) => m.userId === userId)?.role === 'OWNER';
}

/** 新建活动时默认挂到的阶段：当前阶段，否则第一个阶段，都没有时用立项阶段。 */
export function defaultNewActivityStage(
  project: Pick<ProjectDetail['project'], 'currentStageCode'>,
  stages: ReadonlyArray<Pick<Stage, 'stageCode'>>,
): string {
  return project.currentStageCode ?? stages[0]?.stageCode ?? 'INITIATION';
}

/** 活动的材料列表（旧数据可能不是数组） */
export function activityMaterials(act: Pick<ProjectActivity, 'materials'>): MaterialRef[] {
  return Array.isArray(act.materials) ? act.materials : [];
}

/** 材料份数与线上 / 线下说明的拆分 */
export function materialCounts(materials: readonly MaterialRef[]) {
  const online = materials.filter((m) => m.isOnline).length;
  return { total: materials.length, online, offline: materials.length - online };
}

/** 是否有任何活动登记了材料 */
export function hasAnyMaterials(activities: ReadonlyArray<Pick<ProjectActivity, 'materials'>>) {
  return activities.some((a) => activityMaterials(a).length > 0);
}

/** 活动行上当前分支的操作：盲评角色都不显示 */
export function currentExecutionActions(
  curExec: ProjectActivity['currentExecutionSummary'],
  viewer: { scoreBlind: boolean; canOrchestrate: boolean },
) {
  if (!curExec || viewer.scoreBlind) return { manage: false, viewResult: false };
  return {
    manage: viewer.canOrchestrate && curExec.lifecycleStatus === 'SCORING',
    viewResult: curExec.lifecycleStatus === 'COMPLETED',
  };
}
