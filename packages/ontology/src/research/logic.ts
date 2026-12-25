/**
 * 研发管理的推出值与不变量（DOC-02 §7）：项目的环节与结局、项目集是否结束、环节是否完成，
 * 以及项目集、节点项与确认登记的不变量。
 */
import type { LogicDef } from '../kernel.ts';
import { at } from '../define.ts';

const FILE = 'packages/ontology/src/research/logic.ts';

export type ProjectOutcome = 'ONGOING' | 'DELIVERED' | 'NOT_INITIATED' | 'TERMINATED';
export type GateStage = 'INITIATION' | 'INITIAL_ACCEPTANCE' | 'FINAL_ACCEPTANCE' | 'DELIVERY';

/** 推出项目环节与结局所需的登记，由用例层从确认登记与评审项读出 */
export interface ProjectRecord {
  /** 立项确认的登记：已立项、未立项，或尚未登记 */
  initiation: 'INITIATED' | 'NOT_INITIATED' | null;
  /** 立项评审中有评审项判定终止立项 */
  initiationTerminated: boolean;
  /** 有评审项判定研发中止 */
  researchTerminated: boolean;
  initialTestConfirmed: boolean;
  initialReviewConfirmed: boolean;
  finalReviewConfirmed: boolean;
  deliveryConfirmed: boolean;
}

/** 项目的结局：研发中止优先，其次未立项，再次已交付，否则进行中 */
export function projectOutcome(r: ProjectRecord): ProjectOutcome {
  if (r.researchTerminated) return 'TERMINATED';
  if (r.initiationTerminated || r.initiation === 'NOT_INITIATED') return 'NOT_INITIATED';
  if (r.deliveryConfirmed) return 'DELIVERED';
  return 'ONGOING';
}

/** 项目当前的关口环节；结局不是进行中时没有当前环节 */
export function currentGateStage(r: ProjectRecord): GateStage | null {
  if (projectOutcome(r) !== 'ONGOING') return null;
  if (r.initiation !== 'INITIATED') return 'INITIATION';
  if (!(r.initialTestConfirmed && r.initialReviewConfirmed)) return 'INITIAL_ACCEPTANCE';
  if (!r.finalReviewConfirmed) return 'FINAL_ACCEPTANCE';
  return 'DELIVERY';
}

/** 已立项、终验评审确认未完成且结局为进行中，即在日常管理中 */
export function isInDailyManagement(r: ProjectRecord): boolean {
  return projectOutcome(r) === 'ONGOING' && r.initiation === 'INITIATED' && !r.finalReviewConfirmed;
}

/** 项目集里每个项目的结局都不是进行中，研发管理才结束；没有项目的项目集不算结束 */
export function isProjectSetEnded(outcomes: readonly ProjectOutcome[]): boolean {
  return outcomes.length > 0 && outcomes.every((o) => o !== 'ONGOING');
}

/** 对一个项目，环节约定的结束点都已完成；持续环节没有结束点，不会完成 */
export function isStageCompleted(
  exitNodeCodes: readonly string[],
  completedNodeCodes: ReadonlySet<string>,
): boolean {
  return exitNodeCodes.length > 0 && exitNodeCodes.every((c) => completedNodeCodes.has(c));
}

export interface ResearchSnapshot {
  projects: readonly { id: string; projectSetId: string; endedAt: string | null }[];
  nodes: readonly { id: string; projectSetId: string }[];
  nodeItems: readonly { nodeId: string; projectId: string; addedAt: string }[];
  confirmations: readonly { id: string; targetId: string; supersedesId: string | null }[];
}

export interface ResearchViolation {
  rule: string;
  detail: string;
}

/** 逐条核对研发管理的不变量，返回违反之处 */
export function checkResearchInvariants(s: ResearchSnapshot): ResearchViolation[] {
  const out: ResearchViolation[] = [];
  const projects = new Map(s.projects.map((p) => [p.id, p]));
  const nodes = new Map(s.nodes.map((n) => [n.id, n]));
  for (const p of s.projects) {
    if (!p.projectSetId) out.push({ rule: 'projectInOneSet', detail: `项目 ${p.id} 没有项目集` });
  }
  const seen = new Set<string>();
  for (const it of s.nodeItems) {
    const node = nodes.get(it.nodeId);
    const project = projects.get(it.projectId);
    if (node && project && node.projectSetId !== project.projectSetId) {
      out.push({
        rule: 'projectInOneSet',
        detail: `项目 ${it.projectId} 不属于子环节 ${it.nodeId} 所在的项目集`,
      });
    }
    const key = `${it.nodeId}/${it.projectId}`;
    if (seen.has(key)) {
      out.push({
        rule: 'nodeItemUnique',
        detail: `项目 ${it.projectId} 在子环节 ${it.nodeId} 有多个节点项`,
      });
    }
    seen.add(key);
    if (project?.endedAt && it.addedAt > project.endedAt) {
      out.push({
        rule: 'endedProjectNotScoped',
        detail: `项目 ${it.projectId} 结局确定后又加入子环节 ${it.nodeId}`,
      });
    }
  }
  const superseded = new Set(
    s.confirmations.flatMap((c) => (c.supersedesId ? [c.supersedesId] : [])),
  );
  const validPerTarget = new Map<string, number>();
  for (const c of s.confirmations) {
    if (superseded.has(c.id)) continue;
    validPerTarget.set(c.targetId, (validPerTarget.get(c.targetId) ?? 0) + 1);
  }
  for (const [target, n] of validPerTarget) {
    if (n > 1) {
      out.push({ rule: 'oneValidConfirmation', detail: `对象 ${target} 有 ${n} 条有效的确认登记` });
    }
  }
  return out;
}

export const researchLogic: LogicDef[] = [
  {
    name: 'projectCurrentStage',
    label: '项目的当前环节',
    kind: 'DERIVED',
    on: ['Project', 'Confirmation'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PARTIAL',
    rule: '由立项确认、初验测试确认与初验评审确认、终验评审确认与交付确认推出；结局不是进行中时为空。',
    implementedBy: at(FILE, 'currentGateStage'),
  },
  {
    name: 'projectInDailyManagement',
    label: '项目是否在日常管理',
    kind: 'DERIVED',
    on: ['Project'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PLANNED',
    rule: '已立项，且终验评审确认未完成，且结局为进行中。',
    implementedBy: at(FILE, 'isInDailyManagement'),
  },
  {
    name: 'projectOutcome',
    label: '项目的结局',
    kind: 'DERIVED',
    on: ['Project', 'ReviewItem', 'Confirmation'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PLANNED',
    rule: '有判定研发中止即研发中止；有终止立项或立项确认为未立项即未立项；交付确认完成即已交付；否则进行中。',
    implementedBy: at(FILE, 'projectOutcome'),
  },
  {
    name: 'projectSetEnded',
    label: '项目集是否结束',
    kind: 'DERIVED',
    on: ['ProjectSet', 'Project'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PLANNED',
    rule: '每个项目的结局都不是进行中。',
    implementedBy: at(FILE, 'isProjectSetEnded'),
  },
  {
    name: 'stageCompleted',
    label: '环节是否完成',
    kind: 'DERIVED',
    on: ['Stage', 'Confirmation'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PARTIAL',
    rule: '对一个项目，环节约定的结束点（一个或几个确认）都已完成；持续环节没有结束点。',
    implementedBy: at(FILE, 'isStageCompleted'),
  },
  {
    name: 'virtualConfirmed',
    label: '虚拟确认是否完成',
    kind: 'DERIVED',
    on: ['ConfirmNode'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PLANNED',
    rule: '前面的节点都已完成即完成，例如初验完成、交付确认；不保存登记。',
  },
  {
    name: 'nodeStatus',
    label: '子环节的状态',
    kind: 'DERIVED',
    on: ['Node', 'NodeItem'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PLANNED',
    rule: '尚无开始的轮次或提交为组织中；范围内每个节点项都有结论并完成确认登记为已完成；其余为进行中。',
  },
  {
    name: 'projectInOneSet',
    label: '项目必属且只属一个项目集',
    kind: 'INVARIANT',
    on: ['Project', 'ProjectSet', 'NodeItem'],
    docRef: 'DOC-02 §7.2 第 1 条',
    implStatus: 'PARTIAL',
    rule: '项目建立后不改项目集；节点项、组织安排的项目都属于子环节所在的项目集。',
    implementedBy: at(FILE, 'checkResearchInvariants'),
  },
  {
    name: 'nodeItemUnique',
    label: '每个项目在一个子环节至多一个节点项',
    kind: 'INVARIANT',
    on: ['NodeItem'],
    docRef: 'DOC-02 §7.2 第 2 条',
    implStatus: 'PARTIAL',
    rule: '项目 × 子环节唯一。',
    implementedBy: at(FILE, 'checkResearchInvariants'),
  },
  {
    name: 'endedProjectNotScoped',
    label: '有了结局的项目不进入此后开始的子环节',
    kind: 'INVARIANT',
    on: ['Project', 'NodeItem'],
    docRef: 'DOC-02 §7.2 第 3 条',
    implStatus: 'PLANNED',
    rule: '结局为未立项或研发中止的项目，不再加入子环节的范围；结局确定后不再改变。',
    implementedBy: at(FILE, 'checkResearchInvariants'),
  },
  {
    name: 'conventionCopied',
    label: '约定复制，不引用',
    kind: 'INVARIANT',
    on: ['NodeDef', 'Node', 'MaterialList', 'EvaluationItem'],
    docRef: 'DOC-02 §7.2 第 7 条',
    implStatus: 'PARTIAL',
    rule: '创建项目集时复制约定；改约定不改已创建项目集的子环节、材料清单、评价项与评分模型。',
  },
  {
    name: 'oneValidConfirmation',
    label: '一个确认对象只有一条有效的确认登记',
    kind: 'INVARIANT',
    on: ['Confirmation'],
    docRef: 'DOC-02 §7.2 第 14 条',
    implStatus: 'PLANNED',
    rule: '更正时新增一条并指向上一条，上一条即为已更正。',
    implementedBy: at(FILE, 'checkResearchInvariants'),
  },
];
