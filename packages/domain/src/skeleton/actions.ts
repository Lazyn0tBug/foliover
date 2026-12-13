import { DomainError } from '../common/errors.ts';
import type { PlatformRole } from '../common/types.ts';
import type { Activity, MaterialRef, SkeletonProject, SkeletonStageDefinition } from './types.ts';

export interface OrderedStageInput {
  stageCode: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
}

/**
 * Validates global ordered stages. Stages provide strict advisory coordinates
 * for projects and activities rather than locking cross-stage transitions.
 */
export function validateOrderedStages(
  stages: OrderedStageInput[],
  usedStageCodes: Set<string> = new Set(),
): Array<Omit<SkeletonStageDefinition, 'revision'>> {
  if (!Array.isArray(stages) || stages.length === 0) {
    throw new DomainError('VALIDATION_ERROR', '流程脉络至少需要定义 1 个阶段');
  }

  const seenCodes = new Set<string>();
  const activeOrders = new Set<number>();
  let activeCount = 0;

  const normalized = stages.map((s) => {
    const code = s.stageCode.trim().toUpperCase();
    if (!/^[A-Z0-9_]{2,32}$/.test(code)) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `阶段编码 "${s.stageCode}" 仅支持 2~32 位大写字母、数字或下划线`,
      );
    }
    if (seenCodes.has(code)) {
      throw new DomainError('VALIDATION_ERROR', `阶段编码重复: ${code}`);
    }
    seenCodes.add(code);

    const name = s.name.trim();
    if (!name || name.length > 60) {
      throw new DomainError('VALIDATION_ERROR', `阶段 ${code} 名称长度必须在 1~60 字符之间`);
    }

    if (s.isActive) {
      activeCount += 1;
      if (!Number.isInteger(s.sortOrder) || s.sortOrder < 1) {
        throw new DomainError('VALIDATION_ERROR', `启用阶段「${name}」顺序号必须为正整数`);
      }
      if (activeOrders.has(s.sortOrder)) {
        throw new DomainError('VALIDATION_ERROR', `启用阶段的顺序号 ${s.sortOrder} 不能重复`);
      }
      activeOrders.add(s.sortOrder);
    }

    return {
      stageCode: code,
      name,
      sortOrder: s.sortOrder,
      isActive: Boolean(s.isActive),
    };
  });

  if (activeCount < 1) {
    throw new DomainError('VALIDATION_ERROR', '至少需要保留 1 个启用阶段');
  }

  for (const used of usedStageCodes) {
    if (!seenCodes.has(used)) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        `阶段 ${used} 已被项目或活动使用，只能停用不能删除`,
      );
    }
  }

  return normalized.sort((a, b) => a.sortOrder - b.sortOrder);
}

/**
 * Sorts activities strictly by ordered stage coordinate -> activity sortOrder -> createdAt.
 */
export function sortActivitiesByStageAndOrder(activities: Activity[]): Activity[] {
  return [...activities].sort((a, b) => {
    if (a.stageOrder !== b.stageOrder) {
      return a.stageOrder - b.stageOrder;
    }
    if (a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/**
 * Advisory ordering never blocks creating or starting an activity in a later stage.
 * Only an explicit dependsOnActivityId reference enforces prerequisite PASSED status.
 */
export function assertActivityDependencySatisfied(
  activity: Activity,
  dependencyActivity?: Activity,
): void {
  if (!activity.dependsOnActivityId) {
    return;
  }
  if (!dependencyActivity || dependencyActivity.id !== activity.dependsOnActivityId) {
    throw new DomainError('NOT_FOUND', `前置依赖活动 ${activity.dependsOnActivityId} 不存在`);
  }
  if (dependencyActivity.status !== 'PASSED') {
    throw new DomainError(
      'DEPENDENCY_NOT_SATISFIED',
      `前置依赖活动「${dependencyActivity.title}」尚未通过，暂不能启动当前活动`,
    );
  }
}

/**
 * Validates MaterialRef[] descriptors. Supports zero materials and isOnline=false descriptions
 * without blocking activity execution.
 */
export function validateMaterialRefs(materials: MaterialRef[]): MaterialRef[] {
  if (!Array.isArray(materials)) {
    throw new DomainError('VALIDATION_ERROR', '材料说明必须为数组');
  }

  const seenIds = new Set<string>();
  return materials.map((mat, idx) => {
    if (!mat || typeof mat !== 'object') {
      throw new DomainError('VALIDATION_ERROR', `第 ${idx + 1} 条材料说明格式无效`);
    }
    const id = typeof mat.id === 'string' && mat.id.trim() ? mat.id.trim() : `mat_${idx + 1}`;
    if (seenIds.has(id)) {
      throw new DomainError('VALIDATION_ERROR', `材料说明标识重复: ${id}`);
    }
    seenIds.add(id);

    const title = typeof mat.title === 'string' ? mat.title.trim() : '';
    if (!title || title.length > 200) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `第 ${idx + 1} 条材料说明标题长度必须在 1~200 字符之间`,
      );
    }

    const isOnline = Boolean(mat.isOnline);
    const onlineUrl =
      typeof mat.onlineUrl === 'string' && mat.onlineUrl.trim() ? mat.onlineUrl.trim() : undefined;
    if (onlineUrl && !/^https?:\/\/|^\/|^internal:\/\//i.test(onlineUrl)) {
      throw new DomainError('VALIDATION_ERROR', `材料「${title}」的线上链接格式不合法`);
    }

    return {
      id,
      title,
      description:
        typeof mat.description === 'string' && mat.description.trim()
          ? mat.description.trim()
          : undefined,
      versionTag:
        typeof mat.versionTag === 'string' && mat.versionTag.trim()
          ? mat.versionTag.trim()
          : undefined,
      isOnline,
      onlineUrl: isOnline ? onlineUrl : undefined,
      artifactId:
        isOnline && typeof mat.artifactId === 'string' && mat.artifactId.trim()
          ? mat.artifactId.trim()
          : undefined,
      previewUrl:
        isOnline && typeof mat.previewUrl === 'string' && mat.previewUrl.trim()
          ? mat.previewUrl.trim()
          : undefined,
      mimeType:
        isOnline && typeof mat.mimeType === 'string' && mat.mimeType.trim()
          ? mat.mimeType.trim()
          : undefined,
    };
  });
}

export function canViewSkeletonProject(params: {
  project: SkeletonProject;
  userId: string;
  userDeptCode: string;
  platformRole: PlatformRole;
  isMember: boolean;
  isAssignedExpert: boolean;
}): boolean {
  const { project, userId, userDeptCode, platformRole, isMember, isAssignedExpert } = params;
  if (platformRole === 'SYS_ADMIN' || platformRole === 'BIZ_ADMIN') {
    return true;
  }
  if (project.ownerId === userId || isMember || isAssignedExpert) {
    return true;
  }
  if (project.visibilityScope === 'PUBLIC_INTERNAL') {
    return true;
  }
  if (project.visibilityScope === 'DEPT_ONLY') {
    return project.deptCode === userDeptCode;
  }
  return false;
}
