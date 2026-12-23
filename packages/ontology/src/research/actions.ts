/**
 * 研发管理域的动作（DOC-00 §2.1、§2.5、§2.6、§3.1、§3.2、§3.10）。
 */
import type { ActionDef } from '../kernel.ts';
import { p, ref, str } from '../define.ts';

export interface CreateProjectSetContext {
  codeTaken: boolean;
}

export const createProjectSet: ActionDef<CreateProjectSetContext> = {
  name: 'createProjectSet',
  label: '建立项目集',
  on: 'ProjectSet',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §3.1',
  implStatus: 'PARTIAL',
  params: {
    setCode: p('编码', str, true, 'BIZ_ADMIN'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'codeUnique',
      level: 'BLOCK',
      label: '项目集编码不重复',
      implStatus: 'IMPLEMENTED',
      holds: (c) => !c.codeTaken,
    },
  ],
  effects: ['新建项目集'],
  audit: '记录建立人、时间、编码与名称',
  implementedBy: [{ file: 'packages/application/src/batches.ts', exportName: 'createBatch' }],
};

export interface CreateProjectContext {
  codeTaken: boolean;
  projectSetExists: boolean;
  ownerHasAccount: boolean;
}

export const createProject: ActionDef<CreateProjectContext> = {
  name: 'createProject',
  label: '在项目集下建立项目',
  on: 'Project',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §3.2',
  implStatus: 'PARTIAL',
  params: {
    projectSetId: p('项目集', ref('ProjectSet'), true, 'BIZ_ADMIN', '建立后不可改'),
    projectCode: p('项目编码', str, true, 'BIZ_ADMIN'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    ownerId: p('项目负责人', ref('Person'), true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'codeUnique',
      level: 'BLOCK',
      label: '项目编码不重复',
      implStatus: 'IMPLEMENTED',
      holds: (c) => !c.codeTaken,
    },
    {
      id: 'setExists',
      level: 'BLOCK',
      label: '项目集已存在（项目必属一个项目集）',
      implStatus: 'PLANNED',
      holds: (c) => c.projectSetExists,
    },
    {
      id: 'ownerHasAccount',
      level: 'BLOCK',
      label: '项目负责人是有账号的人员',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.ownerHasAccount,
    },
  ],
  effects: ['新建项目，归入项目集', '为项目集已有的每个评审活动建立该项目的评审项'],
  audit: '记录建立人、时间、项目编码与项目集',
  implementedBy: [{ file: 'packages/application/src/projects.ts', exportName: 'createProject' }],
};

export interface OpenMonthlyCheckContext {
  alreadyOpenedForMonth: boolean;
  projectsInDailyManagement: number;
}

export const openMonthlyCheck: ActionDef<OpenMonthlyCheckContext> = {
  name: 'openMonthlyCheck',
  label: '开始当月月报检查',
  on: 'MonthlyCheck',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §2.5',
  implStatus: 'PLANNED',
  params: {
    projectSetId: p('项目集', ref('ProjectSet'), true, 'BIZ_ADMIN'),
    month: p('年月', str, true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'oncePerMonth',
      level: 'BLOCK',
      label: '这个项目集当月还没有月报检查',
      implStatus: 'PLANNED',
      holds: (c) => !c.alreadyOpenedForMonth,
    },
    {
      id: 'hasProjects',
      level: 'WARN',
      label: '当月有处在日常管理中的项目',
      implStatus: 'PLANNED',
      holds: (c) => c.projectsInDailyManagement > 0,
    },
  ],
  effects: ['新建当月月报检查', '为每个处在日常管理中的项目建立月报'],
  audit: '记录开始人、时间、项目集与年月',
};

export interface RecordMonthlyReportContext {
  checkOpen: boolean;
}

export const recordMonthlyReport: ActionDef<RecordMonthlyReportContext> = {
  name: 'recordMonthlyReport',
  label: '记录月报检查结果',
  on: 'MonthlyReport',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §2.5',
  implStatus: 'PLANNED',
  params: {
    monthlyReportId: p('月报', ref('MonthlyReport'), true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'checkOpen',
      level: 'BLOCK',
      label: '月报检查尚未完成',
      implStatus: 'PLANNED',
      holds: (c) => c.checkOpen,
    },
  ],
  effects: ['四个检查项各记合格、需整改或未提交'],
  audit: '记录检查人、时间与各项结果',
};

export interface CompleteDeliverySummaryContext {
  finalAcceptancePassed: boolean;
  missingDeliveryItems: readonly string[];
}

export const completeDeliverySummary: ActionDef<CompleteDeliverySummaryContext> = {
  name: 'completeDeliverySummary',
  label: '完成交付材料汇总',
  on: 'Project',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §2.6',
  implStatus: 'PLANNED',
  params: {
    projectId: p('项目', ref('Project'), true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'finalPassed',
      level: 'BLOCK',
      label: '终验已「通过且结束」',
      implStatus: 'PLANNED',
      holds: (c) => c.finalAcceptancePassed,
    },
    {
      id: 'itemsComplete',
      level: 'WARN',
      label: '交付材料（含各月月报）都已汇总（汇总范围待定）',
      implStatus: 'PLANNED',
      holds: (c) => c.missingDeliveryItems.length === 0,
    },
  ],
  effects: ['项目通过交付环节，当前环节为「已交付」'],
  audit: '记录汇总人、时间与汇总的材料',
};

export const researchActions = [
  createProjectSet,
  createProject,
  openMonthlyCheck,
  recordMonthlyReport,
  completeDeliverySummary,
] as ActionDef<unknown>[];
