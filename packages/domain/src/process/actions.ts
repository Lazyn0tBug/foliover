import { DomainError } from '../common/errors.ts';
import type {
  NodeStatus,
  ProjectNodeRecord,
  ProjectRecord,
  ProjectStatus,
  ReviewTaskStatus,
  StageDefinitionRecord,
} from '../common/types.ts';

export interface StageSaveItemInput {
  stageCode: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  reviewPackageCodes: string[];
}

export function validateStageDefinitions(
  stages: StageSaveItemInput[],
  existingUsedStageCodes: Set<string>,
  publishedPackageCodes: Set<string>,
): StageDefinitionRecord[] {
  if (!Array.isArray(stages) || stages.length === 0) {
    throw new DomainError('VALIDATION_ERROR', '项目流程至少需要 1 个节点');
  }

  const seenCodes = new Set<string>();
  const activeOrders = new Set<number>();
  let activeCount = 0;

  for (const s of stages) {
    const code = s.stageCode.trim().toUpperCase();
    if (!/^[A-Z0-9_]{2,32}$/.test(code)) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `节点编码 "${s.stageCode}" 仅支持 2~32 位大写字母、数字或下划线`,
      );
    }
    if (seenCodes.has(code)) {
      throw new DomainError('VALIDATION_ERROR', `节点编码重复: ${code}`);
    }
    seenCodes.add(code);

    if (!s.name || s.name.trim().length === 0) {
      throw new DomainError('VALIDATION_ERROR', `节点 ${code} 名称不能为空`);
    }

    if (s.isActive) {
      activeCount++;
      if (!Number.isInteger(s.sortOrder) || s.sortOrder < 1) {
        throw new DomainError('VALIDATION_ERROR', `启用节点 ${s.name} 的顺序必须为正整数`);
      }
      if (activeOrders.has(s.sortOrder)) {
        throw new DomainError('VALIDATION_ERROR', `启用节点的排序号 ${s.sortOrder} 重复`);
      }
      activeOrders.add(s.sortOrder);
    }

    const seenPkg = new Set<string>();
    for (const pkgCode of s.reviewPackageCodes ?? []) {
      if (seenPkg.has(pkgCode)) {
        throw new DomainError('VALIDATION_ERROR', `节点 ${s.name} 重复挂接了评审模板 ${pkgCode}`);
      }
      seenPkg.add(pkgCode);
      if (!publishedPackageCodes.has(pkgCode)) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `挂接的评审模板「${pkgCode}」尚无已发布版本，请先发布后再挂接`,
        );
      }
    }
  }

  if (activeCount < 1) {
    throw new DomainError('VALIDATION_ERROR', '项目流程至少需要保留 1 个启用节点');
  }

  for (const usedCode of existingUsedStageCodes) {
    if (!seenCodes.has(usedCode)) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        `节点编码 ${usedCode} 已被历史项目使用，只能停用不能删除`,
      );
    }
  }

  return stages.map((s) => ({
    stageCode: s.stageCode.trim().toUpperCase(),
    name: s.name.trim(),
    sortOrder: s.sortOrder,
    isActive: s.isActive,
    reviewPackageCodes: s.reviewPackageCodes ?? [],
  }));
}

export function assertCanSubmitNode(
  project: ProjectRecord,
  node: ProjectNodeRecord,
  nodeTaskCount: number,
  projectArtifactCount: number,
): void {
  if (project.status !== 'IN_PROGRESS') {
    throw new DomainError('INVALID_STATE_TRANSITION', '项目当前不是进行中状态，无法提交评审');
  }
  if (project.currentNodeId !== node.id) {
    throw new DomainError('NODE_NOT_READY', '只能对项目当前所在节点提交评审');
  }
  if (node.nodeStatus !== 'IN_PROGRESS') {
    throw new DomainError('NODE_NOT_READY', '当前节点不处于「进行中」状态，不能提交评审');
  }
  if (nodeTaskCount === 0) {
    throw new DomainError('NODE_NOT_READY', '该节点没有挂接任何评审，请使用「确认完成」直接推进');
  }
  if (projectArtifactCount < 1) {
    throw new DomainError('NODE_NOT_READY', '提交评审前请至少上传 1 份评审材料');
  }
}

export function assertCanConfirmNode(
  project: ProjectRecord,
  node: ProjectNodeRecord,
  nodeTaskCount: number,
): void {
  if (project.status !== 'IN_PROGRESS') {
    throw new DomainError('INVALID_STATE_TRANSITION', '项目当前不是进行中状态，无法确认完成');
  }
  if (project.currentNodeId !== node.id) {
    throw new DomainError('NODE_NOT_READY', '只能对项目当前所在节点确认完成');
  }
  if (node.nodeStatus !== 'IN_PROGRESS') {
    throw new DomainError('NODE_NOT_READY', '当前节点不处于「进行中」状态');
  }
  if (nodeTaskCount > 0) {
    throw new DomainError(
      'NODE_NOT_READY',
      '该节点挂接了评审任务，必须提交评审并全部合格后才能完成',
    );
  }
}

export interface NodeReactionPlan {
  newNodeStatus: NodeStatus;
  newProjectStatus: ProjectStatus;
  newCurrentNodeId: string;
  nextNodePatch?: { nodeId: string; newStatus: NodeStatus };
  auditAction?: 'NODE_COMPLETED' | 'PROJECT_SUSPENDED' | 'PROJECT_RESUMED';
}

export function computeNodeReactionPlan(
  project: ProjectRecord,
  orderedNodes: ProjectNodeRecord[],
  targetNodeId: string,
  nodeTaskStatuses: ReviewTaskStatus[],
  allProjectTaskStatuses: ReviewTaskStatus[],
): NodeReactionPlan {
  const targetIdx = orderedNodes.findIndex((n) => n.id === targetNodeId);
  if (targetIdx === -1) {
    throw new DomainError('NOT_FOUND', '未找到目标项目节点');
  }
  const targetNode = orderedNodes[targetIdx];
  const nextNode = targetIdx + 1 < orderedNodes.length ? orderedNodes[targetIdx + 1] : undefined;

  const hasTerminated = allProjectTaskStatuses.some((s) => s === 'TERMINATED');
  const allNodeTasksPassed =
    nodeTaskStatuses.length > 0 && nodeTaskStatuses.every((s) => s === 'PASSED');

  // Case 1: Any review task terminated -> Project SUSPENDED
  if (hasTerminated) {
    return {
      newNodeStatus: targetNode.nodeStatus === 'COMPLETED' ? 'IN_REVIEW' : targetNode.nodeStatus,
      newProjectStatus: 'SUSPENDED',
      newCurrentNodeId: project.currentNodeId ?? targetNode.id,
      auditAction: project.status !== 'SUSPENDED' ? 'PROJECT_SUSPENDED' : undefined,
    };
  }

  // Case 2: All tasks in this node passed -> complete node and advance
  if (allNodeTasksPassed && targetNode.nodeStatus === 'IN_REVIEW') {
    if (nextNode) {
      return {
        newNodeStatus: 'COMPLETED',
        newProjectStatus: 'IN_PROGRESS',
        newCurrentNodeId: nextNode.id,
        nextNodePatch: { nodeId: nextNode.id, newStatus: 'IN_PROGRESS' },
        auditAction: 'NODE_COMPLETED',
      };
    }
    return {
      newNodeStatus: 'COMPLETED',
      newProjectStatus: 'COMPLETED',
      newCurrentNodeId: targetNode.id,
      auditAction: 'NODE_COMPLETED',
    };
  }

  // Case 3: Withdrawal caused node to no longer be all PASSED
  if (targetNode.nodeStatus === 'COMPLETED' && !allNodeTasksPassed) {
    return {
      newNodeStatus: 'IN_REVIEW',
      newProjectStatus: 'IN_PROGRESS',
      newCurrentNodeId: targetNode.id,
      nextNodePatch: nextNode ? { nodeId: nextNode.id, newStatus: 'NOT_STARTED' } : undefined,
      auditAction: project.status === 'SUSPENDED' ? 'PROJECT_RESUMED' : undefined,
    };
  }

  // Case 4: Withdrawal cleared a TERMINATED task -> resume SUSPENDED project
  if (project.status === 'SUSPENDED' && !hasTerminated) {
    return {
      newNodeStatus: targetNode.nodeStatus,
      newProjectStatus: 'IN_PROGRESS',
      newCurrentNodeId: project.currentNodeId ?? targetNode.id,
      auditAction: 'PROJECT_RESUMED',
    };
  }

  return {
    newNodeStatus: targetNode.nodeStatus,
    newProjectStatus: project.status,
    newCurrentNodeId: project.currentNodeId ?? targetNode.id,
  };
}
