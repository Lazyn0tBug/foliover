/**
 * 切片样例：评审三层的推出值与不变量（DOC-00 §2.4、§5.1、§5.5）。
 *
 * 已实施的逻辑指向领域层的实现；尚未实施的逻辑在这里写成纯函数，
 * 实施时移到领域层，再把 implementedBy 改指过去。
 */
import type { LogicDef } from '../kernel.ts';

export type ReviewItemResult =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'PASSED'
  | 'FAILED_RETRYABLE'
  | 'FAILED_FINAL';

const LOGIC_FILE = 'packages/ontology/src/review/logic.ts';

/**
 * 评审项是否结束：结果为终态（通过，或未通过不可再评），
 * 且评审活动所需的每类研发管理材料，都有晚于最后一轮出分时间的版本。
 */
export function isReviewItemEnded(input: {
  result: ReviewItemResult;
  lastCompletedAt: string | null;
  requiredMaterialKinds: readonly string[];
  materials: readonly { kindCode: string; uploadedAt: string }[];
}): boolean {
  if (input.result !== 'PASSED' && input.result !== 'FAILED_FINAL') return false;
  if (!input.lastCompletedAt) return false;
  const after = Date.parse(input.lastCompletedAt);
  return input.requiredMaterialKinds.every((kind) =>
    input.materials.some((m) => m.kindCode === kind && Date.parse(m.uploadedAt) > after),
  );
}

/** 不变量核对用的快照：只含判断需要的字段 */
export interface ReviewSliceSnapshot {
  projects: readonly { id: string; projectSetId: string }[];
  activities: readonly {
    id: string;
    projectSetId: string;
    kindCode: string;
    allowRevoke: boolean;
  }[];
  sessions: readonly { id: string; reviewActivityId: string }[];
  items: readonly { id: string; reviewActivityId: string; projectId: string }[];
  executions: readonly {
    id: string;
    reviewItemId: string;
    sessionId: string;
    parentExecutionId: string | null;
    isRevoked: boolean;
  }[];
}

export interface InvariantViolation {
  invariant: string;
  message: string;
}

/** 在快照上逐条核对评审三层的不变量，返回违反之处（空数组即全部成立） */
export function checkReviewSliceInvariants(s: ReviewSliceSnapshot): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  const v = (invariant: string, message: string) => out.push({ invariant, message });
  const projects = new Map(s.projects.map((x) => [x.id, x]));
  const activities = new Map(s.activities.map((x) => [x.id, x]));
  const sessions = new Map(s.sessions.map((x) => [x.id, x]));
  const items = new Map(s.items.map((x) => [x.id, x]));

  const setKind = new Set<string>();
  for (const a of s.activities) {
    const key = `${a.projectSetId}|${a.kindCode}`;
    if (setKind.has(key))
      v(
        'activityUniquePerSetAndKind',
        `项目集 ${a.projectSetId} 的评审种类 ${a.kindCode} 有两个评审活动`,
      );
    setKind.add(key);
  }

  const activityProject = new Set<string>();
  for (const i of s.items) {
    const a = activities.get(i.reviewActivityId);
    const p = projects.get(i.projectId);
    if (a && p && a.projectSetId !== p.projectSetId) {
      v(
        'itemProjectInActivitySet',
        `评审项 ${i.id} 的项目 ${p.id} 不属于评审活动 ${a.id} 的项目集`,
      );
    }
    const key = `${i.reviewActivityId}|${i.projectId}`;
    if (activityProject.has(key))
      v(
        'itemUniquePerActivityAndProject',
        `项目 ${i.projectId} 在评审活动 ${i.reviewActivityId} 里有两个评审项`,
      );
    activityProject.add(key);
  }

  const activeChildren = new Map<string, number>();
  for (const e of s.executions) {
    const item = items.get(e.reviewItemId);
    const session = sessions.get(e.sessionId);
    if (item && session && item.reviewActivityId !== session.reviewActivityId) {
      v('executionSessionInSameActivity', `执行节点 ${e.id} 所在的评审会不属于它的评审活动`);
    }
    if (e.isRevoked && item && activities.get(item.reviewActivityId)?.allowRevoke === false) {
      v('revokeOnlyWhenAllowed', `执行节点 ${e.id} 被撤回，但它的评审活动不允许撤回`);
    }
    if (!e.isRevoked) {
      const key = `${e.reviewItemId}|${e.parentExecutionId ?? 'root'}`;
      activeChildren.set(key, (activeChildren.get(key) ?? 0) + 1);
    }
  }
  for (const [key, count] of activeChildren) {
    if (count > 1)
      v('oneActiveChildPerParent', `评审项与父节点 ${key} 下有 ${count} 个未撤回的子节点`);
  }
  return out;
}

const invariantImpl = { file: LOGIC_FILE, exportName: 'checkReviewSliceInvariants' };

export const reviewLogic: LogicDef[] = [
  {
    name: 'reviewItemResult',
    label: '评审项的结果',
    kind: 'DERIVED',
    on: ['ReviewItem', 'ReviewExecution'],
    docRef: 'DOC-00 §5.3',
    implStatus: 'PARTIAL',
    rule: '由分支链表有效主链末端投影；终止再评把未通过可再评定为未通过不可再评（终止再评待实施）。',
    implementedBy: {
      file: 'packages/domain/src/activities/review/execution/state.ts',
      exportName: 'projectReviewActivityState',
    },
  },
  {
    name: 'reviewItemEnded',
    label: '评审项是否结束',
    kind: 'DERIVED',
    on: ['ReviewItem', 'ManagementMaterial'],
    docRef: 'DOC-00 §5.1',
    implStatus: 'PLANNED',
    rule: '结果为终态，且评审活动所需的每类研发管理材料都有晚于最后一轮出分的版本。',
    implementedBy: { file: LOGIC_FILE, exportName: 'isReviewItemEnded' },
  },
  {
    name: 'activityUniquePerSetAndKind',
    label: '项目集 × 评审种类只有一个评审活动',
    kind: 'INVARIANT',
    on: ['ReviewActivity'],
    docRef: 'DOC-00 §5.5 第 7 条',
    implStatus: 'PLANNED',
    rule: '同一项目集的同一种评审只有一个评审活动；多场评审会都在它之下。',
    implementedBy: invariantImpl,
  },
  {
    name: 'itemProjectInActivitySet',
    label: '评审不跨项目集',
    kind: 'INVARIANT',
    on: ['ReviewItem', 'ReviewActivity'],
    docRef: 'DOC-00 §5.5 第 7 条',
    implStatus: 'PLANNED',
    rule: '评审项的项目必须属于评审活动的项目集。',
    implementedBy: invariantImpl,
  },
  {
    name: 'itemUniquePerActivityAndProject',
    label: '同一项目在一个评审活动里至多一个评审项',
    kind: 'INVARIANT',
    on: ['ReviewItem'],
    docRef: 'DOC-00 §5.5 第 7 条',
    implStatus: 'PARTIAL',
    rule: '评审活动 × 项目唯一（现行按评审，即评审会，唯一）。',
    implementedBy: invariantImpl,
  },
  {
    name: 'executionSessionInSameActivity',
    label: '执行节点的评审会属于同一个评审活动',
    kind: 'INVARIANT',
    on: ['ReviewExecution', 'ReviewSession'],
    docRef: 'DOC-00 §5.5 第 8 条',
    implStatus: 'PLANNED',
    rule: '项目参加的评审会，必须是它的评审项所属评审活动下的评审会。',
    implementedBy: invariantImpl,
  },
  {
    name: 'oneActiveChildPerParent',
    label: '分支链表：每个父节点下至多一个未撤回子节点',
    kind: 'INVARIANT',
    on: ['ReviewExecution'],
    docRef: 'DOC-00 §5.5 第 3 条',
    implStatus: 'IMPLEMENTED',
    rule: '任意父节点（含根）下至多 1 个未撤回子节点，其余为已撤回旁枝。',
    implementedBy: invariantImpl,
  },
  {
    name: 'revokeOnlyWhenAllowed',
    label: '撤回按评审活动开关',
    kind: 'INVARIANT',
    on: ['ReviewExecution', 'ReviewActivity'],
    docRef: 'DOC-00 §5.5 第 21 条',
    implStatus: 'PLANNED',
    rule: '只有允许撤回的评审活动可以撤回执行节点（含打分中异常中止）；初验、终验禁用。',
    implementedBy: invariantImpl,
  },
];
