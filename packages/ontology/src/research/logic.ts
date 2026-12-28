/**
 * 研发管理的推出值与不变量（DOC-02 §7）：项目的环节与结局、项目集是否结束、环节是否完成，
 * 以及项目集、任务项与确认登记的不变量。
 */
import type { LogicDef } from '../kernel.ts';
import { at } from '../define.ts';

const FILE = 'packages/ontology/src/research/logic.ts';

export type ProjectOutcome = 'ONGOING' | 'DELIVERED' | 'NOT_INITIATED' | 'TERMINATED';
export type StageCode =
  | 'INITIATION'
  | 'DAILY'
  | 'INITIAL_ACCEPTANCE'
  | 'FINAL_ACCEPTANCE'
  | 'DELIVERY';

/** 推出项目环节与结局所需的登记，由用例层从确认登记与评审项读出 */
export interface ProjectRecord {
  /** 立项确认的登记：已立项、未立项，或尚未登记 */
  initiation: 'INITIATED' | 'NOT_INITIATED' | null;
  /** 立项评审次数用尽仍未通过，评审项终止立项 */
  initiationTerminated: boolean;
  /** 系统设计、初验或终验评审次数用尽仍未通过，评审项研发中止 */
  researchTerminated: boolean;
  /** 系统设计评审通过并确认 */
  systemDesignPassed: boolean;
  initialTestConfirmed: boolean;
  initialReviewConfirmed: boolean;
  finalReviewConfirmed: boolean;
  /** 成果归集与能力入库都已完成 */
  deliveryCompleted: boolean;
}

/** 项目的结局：研发中止优先，其次未立项，再次已交付，否则进行中 */
export function projectOutcome(r: ProjectRecord): ProjectOutcome {
  if (r.researchTerminated) return 'TERMINATED';
  if (r.initiationTerminated || r.initiation === 'NOT_INITIATED') return 'NOT_INITIATED';
  if (r.deliveryCompleted) return 'DELIVERED';
  return 'ONGOING';
}

/** 项目当前的环节：立项、日常管理、初验、终验、交付依次进行；结局不是进行中时没有当前环节 */
export function currentStage(r: ProjectRecord): StageCode | null {
  if (projectOutcome(r) !== 'ONGOING') return null;
  if (r.initiation !== 'INITIATED') return 'INITIATION';
  if (!r.systemDesignPassed) return 'DAILY';
  if (!(r.initialTestConfirmed && r.initialReviewConfirmed)) return 'INITIAL_ACCEPTANCE';
  if (!r.finalReviewConfirmed) return 'FINAL_ACCEPTANCE';
  return 'DELIVERY';
}

/** 已立项、终验评审确认未完成且结局为进行中，即在月报检查范围内 */
export function isInMonthlyCheck(r: ProjectRecord): boolean {
  return projectOutcome(r) === 'ONGOING' && r.initiation === 'INITIATED' && !r.finalReviewConfirmed;
}

/** 项目集里每个项目的结局都不是进行中，研发管理才结束；没有项目的项目集不算结束 */
export function isProjectSetEnded(outcomes: readonly ProjectOutcome[]): boolean {
  return outcomes.length > 0 && outcomes.every((o) => o !== 'ONGOING');
}

/** 对一个项目，环节的结束点（下级任务）都已完成；没有结束点的环节不会完成 */
export function isStageCompleted(
  exitTaskIds: readonly string[],
  completedTaskCodes: ReadonlySet<string>,
): boolean {
  return exitTaskIds.length > 0 && exitTaskIds.every((c) => completedTaskCodes.has(c));
}

export interface ResearchSnapshot {
  projects: readonly { id: string; projectSetId: string; endedAt: string | null }[];
  tasks: readonly { id: string; projectSetId: string }[];
  taskItems: readonly { taskId: string; projectId: string; addedAt: string }[];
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
  const tasks = new Map(s.tasks.map((t) => [t.id, t]));
  for (const p of s.projects) {
    if (!p.projectSetId) out.push({ rule: 'projectInOneSet', detail: `项目 ${p.id} 没有项目集` });
  }
  const seen = new Set<string>();
  for (const it of s.taskItems) {
    const task = tasks.get(it.taskId);
    const project = projects.get(it.projectId);
    if (task && project && task.projectSetId !== project.projectSetId) {
      out.push({
        rule: 'projectInOneSet',
        detail: `项目 ${it.projectId} 不属于任务 ${it.taskId} 所在的项目集`,
      });
    }
    const key = `${it.taskId}/${it.projectId}`;
    if (seen.has(key)) {
      out.push({
        rule: 'taskItemUnique',
        detail: `项目 ${it.projectId} 在任务 ${it.taskId} 有多个任务项`,
      });
    }
    seen.add(key);
    if (project?.endedAt && it.addedAt > project.endedAt) {
      out.push({
        rule: 'endedProjectNotScoped',
        detail: `项目 ${it.projectId} 结局确定后又加入任务 ${it.taskId}`,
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
    on: ['Project', 'Confirmation', 'ReviewItem'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PARTIAL',
    rule: '立项、日常管理、初验、终验、交付依次进行：立项确认已立项进入日常管理，系统设计评审通过进入初验，初验测试确认与初验评审确认都完成进入终验，终验评审确认进入交付；结局不是进行中时为空。',
    implementedBy: at(FILE, 'currentStage'),
  },
  {
    name: 'projectInMonthlyCheck',
    label: '项目是否在月报检查范围内',
    kind: 'DERIVED',
    on: ['Project'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PLANNED',
    rule: '已立项，且终验评审确认未完成，且结局为进行中。',
    implementedBy: at(FILE, 'isInMonthlyCheck'),
  },
  {
    name: 'projectOutcome',
    label: '项目的结局',
    kind: 'DERIVED',
    on: ['Project', 'ReviewItem', 'Confirmation'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PLANNED',
    rule: '系统设计、初验或终验评审的评审项研发中止即研发中止；立项评审的评审项终止立项或立项确认为未立项即未立项；成果归集与能力入库都已完成即已交付；否则进行中。',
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
    on: ['Task', 'Confirmation'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PARTIAL',
    rule: '对一个项目，环节的结束点（一个或几个下级任务）都已完成。',
    implementedBy: at(FILE, 'isStageCompleted'),
  },
  {
    name: 'taskStatus',
    label: '任务的状态',
    kind: 'DERIVED',
    on: ['Task', 'TaskItem'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PLANNED',
    rule: '任务尚未被操作为组织中；范围内每个任务项都有结论并完成确认为已完成；其余为进行中。',
  },
  {
    name: 'projectInOneSet',
    label: '项目必属且只属一个项目集',
    kind: 'INVARIANT',
    on: ['Project', 'ProjectSet', 'TaskItem'],
    docRef: 'DOC-02 §7.2 第 1 条',
    implStatus: 'PARTIAL',
    rule: '项目建立后不改项目集；任务项、组织安排的项目都属于任务所在的项目集。',
    implementedBy: at(FILE, 'checkResearchInvariants'),
  },
  {
    name: 'taskItemUnique',
    label: '每个项目在一个任务至多一个任务项',
    kind: 'INVARIANT',
    on: ['TaskItem'],
    docRef: 'DOC-02 §7.2 第 2 条',
    implStatus: 'PARTIAL',
    rule: '项目 × 任务唯一。',
    implementedBy: at(FILE, 'checkResearchInvariants'),
  },
  {
    name: 'endedProjectNotScoped',
    label: '有了结局的项目不进入此后开始的任务',
    kind: 'INVARIANT',
    on: ['Project', 'TaskItem'],
    docRef: 'DOC-02 §7.2 第 3 条',
    implStatus: 'PLANNED',
    rule: '结局为未立项或研发中止的项目，不再加入任务的范围；结局确定后不再改变。',
    implementedBy: at(FILE, 'checkResearchInvariants'),
  },
  {
    name: 'conventionCopied',
    label: '模板复制，不引用',
    kind: 'INVARIANT',
    on: ['TaskTemplate', 'Task', 'MetaTask', 'MaterialList', 'EvaluationItem'],
    docRef: 'DOC-02 §7.2 第 7 条',
    implStatus: 'PARTIAL',
    rule: '创建项目集时复制模板；改模板不改已创建项目集的任务、元任务、材料清单、评价项与评分模型；共享目录引用，不复制。',
  },
  {
    name: 'oneValidConfirmation',
    label: '一个确认对象只有一条有效的确认登记',
    kind: 'INVARIANT',
    on: ['Confirmation'],
    docRef: 'DOC-02 §7.2 第 16 条',
    implStatus: 'PLANNED',
    rule: '更正时新增一条并指向上一条，上一条即为已更正。',
    implementedBy: at(FILE, 'checkResearchInvariants'),
  },
];
