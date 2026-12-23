/**
 * 研发管理域的推出值与不变量（DOC-00 §2.1、§2.4、§2.5、§5.4、§5.5）。
 * 尚未实施的逻辑写成纯函数，实施时移到领域层。
 */
import type { LogicDef } from '../kernel.ts';

const LOGIC_FILE = 'packages/ontology/src/research/logic.ts';

export interface StageRef {
  stageCode: string;
  sortOrder: number;
  stageType: 'GATE' | 'CONTINUOUS';
  exitRule: 'REQUIRED_REVIEWS' | 'DELIVERY_SUMMARY' | 'NONE';
}

/**
 * 环节是否通过：必需评审的关口，每个必需评审都「通过且结束」（至少要有一个）；
 * 交付以交付材料汇总完成为准；持续环节没有自己的结束点，不按此判断。
 */
export function isStagePassed(input: {
  stage: Pick<StageRef, 'exitRule'>;
  requiredReviews: readonly { kindCode: string; passedAndEnded: boolean }[];
  deliverySummaryDone: boolean;
}): boolean {
  switch (input.stage.exitRule) {
    case 'REQUIRED_REVIEWS':
      return (
        input.requiredReviews.length > 0 && input.requiredReviews.every((r) => r.passedAndEnded)
      );
    case 'DELIVERY_SUMMARY':
      return input.deliverySummaryDone;
    case 'NONE':
      return false;
  }
}

/** 当前环节：按顺序第一个还没通过的关口环节；全部通过为「已交付」 */
export function currentGateStage(stages: readonly StageRef[], passed: ReadonlySet<string>): string {
  const gates = stages
    .filter((s) => s.stageType === 'GATE')
    .sort((a, b) => a.sortOrder - b.sortOrder);
  return gates.find((s) => !passed.has(s.stageCode))?.stageCode ?? 'DELIVERED';
}

/** 是否处在日常管理中（月报检查的范围）：立项已通过、终验尚未通过 */
export function isInDailyManagement(input: {
  initiationPassed: boolean;
  finalAcceptancePassed: boolean;
}): boolean {
  return input.initiationPassed && !input.finalAcceptancePassed;
}

export interface ResearchSnapshot {
  stages: readonly StageRef[];
  projectSets: readonly { id: string }[];
  projects: readonly { id: string; projectSetId: string }[];
  monthlyChecks: readonly { id: string; projectSetId: string; month: string }[];
  monthlyReports: readonly { id: string; monthlyCheckId: string; projectId: string }[];
}

export interface ResearchViolation {
  invariant: string;
  message: string;
}

/** 在快照上核对研发管理域的不变量，返回违反之处 */
export function checkResearchInvariants(s: ResearchSnapshot): ResearchViolation[] {
  const out: ResearchViolation[] = [];
  const v = (invariant: string, message: string) => out.push({ invariant, message });
  const sets = new Set(s.projectSets.map((x) => x.id));
  const projects = new Map(s.projects.map((x) => [x.id, x]));
  const checks = new Map(s.monthlyChecks.map((x) => [x.id, x]));

  const orders = new Set<number>();
  for (const st of s.stages) {
    if (orders.has(st.sortOrder)) v('stagesStrictlyOrdered', `环节顺序号 ${st.sortOrder} 重复`);
    orders.add(st.sortOrder);
    if (st.stageType === 'CONTINUOUS' && st.exitRule !== 'NONE') {
      v('stagesStrictlyOrdered', `持续环节 ${st.stageCode} 不应有结束点`);
    }
  }

  for (const p of s.projects) {
    if (!sets.has(p.projectSetId))
      v('projectInOneSet', `项目 ${p.id} 的项目集 ${p.projectSetId} 不存在`);
  }

  const setMonth = new Set<string>();
  for (const c of s.monthlyChecks) {
    const key = `${c.projectSetId}|${c.month}`;
    if (setMonth.has(key))
      v(
        'monthlyCheckUniquePerSetAndMonth',
        `项目集 ${c.projectSetId} 在 ${c.month} 有两次月报检查`,
      );
    setMonth.add(key);
  }

  const checkProject = new Set<string>();
  for (const r of s.monthlyReports) {
    const check = checks.get(r.monthlyCheckId);
    const project = projects.get(r.projectId);
    if (check && project && check.projectSetId !== project.projectSetId) {
      v('monthlyReportInCheckSet', `月报 ${r.id} 的项目不属于月报检查的项目集`);
    }
    const key = `${r.monthlyCheckId}|${r.projectId}`;
    if (checkProject.has(key))
      v(
        'monthlyReportUniquePerCheckAndProject',
        `项目 ${r.projectId} 在同一次月报检查里有两份月报`,
      );
    checkProject.add(key);
  }
  return out;
}

const invariantImpl = { file: LOGIC_FILE, exportName: 'checkResearchInvariants' };

export const researchLogic: LogicDef[] = [
  {
    name: 'stagePassed',
    label: '项目是否通过某个环节',
    kind: 'DERIVED',
    on: ['Project', 'Stage', 'ReviewActivity', 'ReviewItem'],
    docRef: 'DOC-00 §2.4',
    implStatus: 'PARTIAL',
    rule: '立项、初验、终验：必需评审都「通过且结束」；交付：交付材料汇总完成；日常管理随终验通过而结束。现行按「评审通过」判断，不看结束。',
    implementedBy: { file: LOGIC_FILE, exportName: 'isStagePassed' },
  },
  {
    name: 'projectCurrentStage',
    label: '项目的当前环节',
    kind: 'DERIVED',
    on: ['Project', 'Stage'],
    docRef: 'DOC-00 §2.1',
    implStatus: 'PLANNED',
    rule: '按顺序第一个还没通过的关口环节；全部通过为「已交付」。现行是手工字段。',
    implementedBy: { file: LOGIC_FILE, exportName: 'currentGateStage' },
  },
  {
    name: 'projectInDailyManagement',
    label: '项目是否处在日常管理中',
    kind: 'DERIVED',
    on: ['Project', 'MonthlyCheck'],
    docRef: 'DOC-00 §2.5',
    implStatus: 'PLANNED',
    rule: '立项已通过、终验尚未通过；这是月报检查的范围。',
    implementedBy: { file: LOGIC_FILE, exportName: 'isInDailyManagement' },
  },
  {
    name: 'projectStatus',
    label: '项目状态',
    kind: 'DERIVED',
    on: ['Project', 'Stage'],
    docRef: 'DOC-00 §2.4',
    implStatus: 'PARTIAL',
    rule: '已通过的环节中顺序最靠后、且设了项目状态的那个环节的状态；都没有时为「未开始」。环节通过的判断改为「通过且结束」后随之变化。',
    implementedBy: {
      file: 'packages/domain/src/skeleton/actions.ts',
      exportName: 'deriveProjectProgress',
    },
  },
  {
    name: 'stagesStrictlyOrdered',
    label: '环节严格递增，持续环节没有结束点',
    kind: 'INVARIANT',
    on: ['Stage'],
    docRef: 'DOC-00 §5.5 第 2 条',
    implStatus: 'PARTIAL',
    rule: '环节顺序号不重复；关口环节依次通过、不交错；日常管理没有自己的结束点。',
    implementedBy: invariantImpl,
  },
  {
    name: 'projectInOneSet',
    label: '项目必属且只属一个项目集',
    kind: 'INVARIANT',
    on: ['Project', 'ProjectSet'],
    docRef: 'DOC-00 §5.5 第 6 条',
    implStatus: 'PLANNED',
    rule: '每个项目的项目集必填且存在；建立后不可更改（不可更改由动作保证，快照上只核对存在）。',
    implementedBy: invariantImpl,
  },
  {
    name: 'monthlyCheckUniquePerSetAndMonth',
    label: '每个项目集每月至多一次月报检查',
    kind: 'INVARIANT',
    on: ['MonthlyCheck'],
    docRef: 'DOC-00 §5.5 第 19 条',
    implStatus: 'PLANNED',
    rule: '项目集 × 月份唯一；月报检查与评审之间没有依赖。',
    implementedBy: invariantImpl,
  },
  {
    name: 'monthlyReportInCheckSet',
    label: '月报的项目属于月报检查的项目集',
    kind: 'INVARIANT',
    on: ['MonthlyReport', 'MonthlyCheck', 'Project'],
    docRef: 'DOC-00 §3.10',
    implStatus: 'PLANNED',
    rule: '月报只为本项目集的项目建立。',
    implementedBy: invariantImpl,
  },
  {
    name: 'monthlyReportUniquePerCheckAndProject',
    label: '每个项目每次月报检查一份月报',
    kind: 'INVARIANT',
    on: ['MonthlyReport'],
    docRef: 'DOC-00 §3.10',
    implStatus: 'PLANNED',
    rule: '月报检查 × 项目唯一。',
    implementedBy: invariantImpl,
  },
];
