import { DomainError } from '../common/errors.ts';
import { can } from '../common/permissions.ts';
import type { PlatformRole } from '../common/types.ts';
import type {
  Activity,
  MaterialRef,
  ProjectBatch,
  ProjectProgress,
  SkeletonProject,
  SkeletonStageDefinition,
} from './types.ts';

export interface OrderedStageInput {
  stageCode: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  projectStatusLabel?: string | null;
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

    const label = typeof s.projectStatusLabel === 'string' ? s.projectStatusLabel.trim() : '';
    if (label.length > 20) {
      throw new DomainError('VALIDATION_ERROR', `阶段 ${code} 的项目状态名称不能超过 20 个字符`);
    }

    return {
      stageCode: code,
      name,
      sortOrder: s.sortOrder,
      isActive: Boolean(s.isActive),
      projectStatusLabel: label || null,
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
  if (can(platformRole, 'PROJECT_VIEW_ALL')) {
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

export interface ProjectBatchInput {
  batchCode?: string;
  name?: string;
  description?: string | null;
  sortOrder?: number;
}

/** v6：校验并规整项目批次的编码、名称、说明与排序。编码建立后不再修改。 */
export function normalizeProjectBatchInput(
  input: ProjectBatchInput,
  mode: 'create' | 'update',
): { batchCode?: string; name?: string; description?: string | null; sortOrder?: number } {
  const out: {
    batchCode?: string;
    name?: string;
    description?: string | null;
    sortOrder?: number;
  } = {};
  if (mode === 'create') {
    const code = String(input.batchCode ?? '')
      .trim()
      .toUpperCase();
    if (!/^[A-Z0-9_-]{2,32}$/.test(code)) {
      throw new DomainError(
        'VALIDATION_ERROR',
        '批次编码仅支持 2~32 位大写字母、数字、下划线或连字符',
      );
    }
    out.batchCode = code;
  }
  if (mode === 'create' || input.name !== undefined) {
    const name = String(input.name ?? '').trim();
    if (!name || name.length > 60) {
      throw new DomainError('VALIDATION_ERROR', '批次名称长度必须在 1~60 字符之间');
    }
    out.name = name;
  }
  if (input.description !== undefined) {
    const desc = input.description === null ? '' : String(input.description).trim();
    out.description = desc ? desc : null;
  }
  if (input.sortOrder !== undefined) {
    if (!Number.isInteger(input.sortOrder) || input.sortOrder < 1) {
      throw new DomainError('VALIDATION_ERROR', '批次排序号必须为正整数');
    }
    out.sortOrder = input.sortOrder;
  }
  return out;
}

/** v6：项目只能设为已存在的批次。 */
export function assertBatchExists(batch: ProjectBatch | undefined): ProjectBatch {
  if (!batch) {
    throw new DomainError('VALIDATION_ERROR', '指定的项目批次不存在');
  }
  return batch;
}

/** 尚无评审通过的阶段时的项目状态。 */
export const PROJECT_PROGRESS_NOT_STARTED = '未开始';

/**
 * v6：项目状态由研发阶段的评审结果得出，不再手动设置。
 * 取阶段顺序上最靠后、且已有评审活动通过、并配置了项目状态名称的阶段；
 * 停用的阶段同样计入（停用不改变历史结果）。都没有时为“未开始”。
 */
export function deriveProjectProgress(
  stages: ReadonlyArray<
    Pick<SkeletonStageDefinition, 'stageCode' | 'sortOrder' | 'projectStatusLabel'>
  >,
  passedStageCodes: ReadonlySet<string>,
): ProjectProgress {
  let best: { stageCode: string; sortOrder: number; label: string } | null = null;
  for (const s of stages) {
    const label = s.projectStatusLabel?.trim();
    if (!label || !passedStageCodes.has(s.stageCode)) continue;
    if (!best || s.sortOrder > best.sortOrder) {
      best = { stageCode: s.stageCode, sortOrder: s.sortOrder, label };
    }
  }
  return best
    ? { stageCode: best.stageCode, label: best.label }
    : { stageCode: null, label: PROJECT_PROGRESS_NOT_STARTED };
}
