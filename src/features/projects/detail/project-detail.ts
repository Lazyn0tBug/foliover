import type { MaterialRef } from '../../../../packages/domain/src/research/types.ts';
import type { ProjectActivity, ProjectDetail } from '../../../api/projects.ts';

/**
 * 项目详情页的纯规则（不碰网络与界面，配单测）：
 * 看板显示哪些阶段、谁能改项目、活动行上显示什么、能做什么。
 */

type Stage = ProjectDetail['stages'][number];

export interface StageGroup {
  stage: Stage;
  activities: ProjectActivity[];
}

/** 看板分组：五个环节按顺序都显示，组内活动按顺序排。 */
export function stageGroups(data: Pick<ProjectDetail, 'stages' | 'activities'>): StageGroup[] {
  const stages = [...data.stages].sort((a, b) => a.sortOrder - b.sortOrder);
  const acts = data.activities;
  return stages.map((stage) => ({
    stage,
    activities: acts
      .filter((a) => a.stageCode === stage.stageCode)
      .sort((a, b) => a.sortOrder - b.sortOrder),
  }));
}

/**
 * 项目的进展由推出得到，不能手工修改：进行中显示当前环节，否则显示结局
 * （已交付、未立项、研发中止）。
 */
export function projectProgressMeta(progress: ProjectDetail['progress']) {
  switch (progress.outcome) {
    case 'ONGOING':
      return { label: progress.label, tone: 'text-blue-700' };
    case 'DELIVERED':
      return { label: progress.label, tone: 'text-emerald-700' };
    default:
      return { label: progress.label, tone: 'text-slate-500' };
  }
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

/** 新建活动时默认挂到的环节：当前环节；项目已有结局时用第一个环节。 */
export function defaultNewActivityStage(
  progress: Pick<ProjectDetail['progress'], 'stageCode'>,
  stages: ReadonlyArray<Pick<Stage, 'stageCode'>>,
): string {
  return progress.stageCode ?? stages[0]?.stageCode ?? 'INITIATION';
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

/** 研发中止只能在立项之后、交付之前登记（以服务端为准，这里只决定按钮显示与否） */
export function canRegisterTermination(progress: ProjectDetail['progress']): boolean {
  return (
    progress.outcome === 'ONGOING' &&
    (progress.stageCode === 'DAILY' ||
      progress.stageCode === 'INITIAL_ACCEPTANCE' ||
      progress.stageCode === 'FINAL_ACCEPTANCE')
  );
}
