import { DomainError } from '../common/errors.ts';
import { can } from '../common/permissions.ts';
import type { RoleFacts } from '../common/permissions.ts';
import type { Activity, MaterialRef, ProjectSet, SkeletonProject } from './types.ts';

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
  viewer: RoleFacts;
  isMember: boolean;
  isAssignedExpert: boolean;
}): boolean {
  const { project, userId, userDeptCode, viewer, isMember, isAssignedExpert } = params;
  if (can(viewer, 'PROJECT_VIEW_ALL')) {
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

export interface ProjectSetInput {
  code?: string;
  name?: string;
  description?: string | null;
  sortOrder?: number;
}

/** 校验并规整项目集的编码、名称、说明与排序。编码建立后不再修改。 */
export function normalizeProjectSetInput(
  input: ProjectSetInput,
  mode: 'create' | 'update',
): { code?: string; name?: string; description?: string | null; sortOrder?: number } {
  const out: {
    code?: string;
    name?: string;
    description?: string | null;
    sortOrder?: number;
  } = {};
  if (mode === 'create') {
    const code = String(input.code ?? '')
      .trim()
      .toUpperCase();
    if (!/^[A-Z0-9_-]{2,32}$/.test(code)) {
      throw new DomainError(
        'VALIDATION_ERROR',
        '项目集编码仅支持 2~32 位大写字母、数字、下划线或连字符',
      );
    }
    out.code = code;
  }
  if (mode === 'create' || input.name !== undefined) {
    const name = String(input.name ?? '').trim();
    if (!name || name.length > 60) {
      throw new DomainError('VALIDATION_ERROR', '项目集名称长度必须在 1~60 字符之间');
    }
    out.name = name;
  }
  if (input.description !== undefined) {
    const desc = input.description === null ? '' : String(input.description).trim();
    out.description = desc ? desc : null;
  }
  if (input.sortOrder !== undefined) {
    if (!Number.isInteger(input.sortOrder) || input.sortOrder < 1) {
      throw new DomainError('VALIDATION_ERROR', '项目集排序号必须为正整数');
    }
    out.sortOrder = input.sortOrder;
  }
  return out;
}

/** 项目只能设为已存在的项目集。 */
export function assertProjectSetExists(projectSet: ProjectSet | undefined): ProjectSet {
  if (!projectSet) {
    throw new DomainError('VALIDATION_ERROR', '指定的项目集不存在');
  }
  return projectSet;
}
