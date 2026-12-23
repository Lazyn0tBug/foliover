/**
 * 研发管理域的对象与关系（DOC-00 §3.1~3.5、§3.10）：项目集、项目、环节、评审种类、
 * 研发管理活动（抽象）、月报检查与月报。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { bool, int, listOf, oneOf, p, ref, str, time } from '../define.ts';

export const ProjectSet: ObjectDef = {
  name: 'ProjectSet',
  label: '项目集',
  description: '机构统一审批的一批项目，研发管理的对象。每个项目必属且只属一个项目集。',
  docRef: 'DOC-00 §3.1',
  implStatus: 'PARTIAL',
  implNote: '现行为项目批次：项目可以不归属、可以改换，只是筛选维度。',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    setCode: p('编码', str, true, 'BIZ_ADMIN'),
    name: p('名称', str, true, 'BIZ_ADMIN', '如「25 年第一批」'),
    approvedAt: p('审批日期', time, false, 'BIZ_ADMIN'),
    description: p('说明', str, false, 'BIZ_ADMIN'),
    sortOrder: p('排序', int, true, 'BIZ_ADMIN'),
  },
};

export const Project: ObjectDef = {
  name: 'Project',
  label: '项目',
  description: '被管理与评审的研发项目，一切文档与结果都归属项目；在项目管理里加入项目集。',
  docRef: 'DOC-00 §3.2',
  implStatus: 'IMPLEMENTED',
  implNote: '必属项目集且不可改、当前环节改为推出，待实施。',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    projectCode: p('项目编码', str, true, 'BIZ_ADMIN'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    description: p('说明', str, false, 'BIZ_ADMIN'),
    projectSetId: p('项目集', ref('ProjectSet'), true, 'BIZ_ADMIN', '建立后不可改'),
    deptCode: p('部门', str, true, 'BIZ_ADMIN', '回避的冲突域'),
    industryCode: p('行业', str, true, 'BIZ_ADMIN', '回避的冲突域'),
    ownerId: p('项目负责人', ref('Person'), true, 'BIZ_ADMIN'),
    visibilityScope: p(
      '可见范围',
      oneOf('PUBLIC_INTERNAL', 'DEPT_ONLY', 'RESTRICTED'),
      true,
      'BIZ_ADMIN',
    ),
  },
  states: [
    {
      name: 'currentStage',
      label: '当前环节',
      derivedBy: 'projectCurrentStage',
      states: [
        { code: 'INITIATION', label: '立项' },
        { code: 'INITIAL_ACCEPTANCE', label: '初验' },
        { code: 'FINAL_ACCEPTANCE', label: '终验' },
        { code: 'DELIVERY', label: '交付' },
        { code: 'DELIVERED', label: '已交付' },
      ],
      initial: 'INITIATION',
      transitions: [
        { from: 'INITIATION', to: 'INITIAL_ACCEPTANCE', by: '立项的必需评审都「通过且结束」' },
        { from: 'INITIAL_ACCEPTANCE', to: 'FINAL_ACCEPTANCE', by: '初验评审「通过且结束」' },
        { from: 'FINAL_ACCEPTANCE', to: 'DELIVERY', by: '终验评审「通过且结束」' },
        { from: 'DELIVERY', to: 'DELIVERED', by: '交付材料汇总完成' },
      ],
    },
  ],
};

export const Stage: ObjectDef = {
  name: 'Stage',
  label: '环节',
  description: '研发阶段，项目流程的第一级坐标。关口环节依次通过，日常管理是持续环节。',
  docRef: 'DOC-00 §3.3',
  implStatus: 'PARTIAL',
  implNote: '阶段词表、顺序与项目状态已实施；五个环节、类型与结束点待实施。',
  properties: {
    stageCode: p('编码', str, true, 'BIZ_ADMIN', '目前为立项、日常管理、初验、终验、交付'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    sortOrder: p('顺序', int, true, 'BIZ_ADMIN', '严格递增'),
    stageType: p('类型', oneOf('GATE', 'CONTINUOUS'), true, 'BIZ_ADMIN', '关口环节或持续环节'),
    exitRule: p(
      '结束点',
      oneOf('REQUIRED_REVIEWS', 'DELIVERY_SUMMARY', 'NONE'),
      true,
      'BIZ_ADMIN',
      '持续环节没有结束点',
    ),
    projectStatusLabel: p('通过后项目状态', str, false, 'BIZ_ADMIN'),
    isActive: p('启用', bool, true, 'BIZ_ADMIN'),
  },
};

export const ReviewKind: ObjectDef = {
  name: 'ReviewKind',
  label: '评审种类',
  description: '长期存在的评审类别，属于一个环节；只用于分类、排序与判定环节通过。',
  docRef: 'DOC-00 §3.4',
  implStatus: 'PARTIAL',
  implNote:
    '种类、绑定环节、停用不删除已实施；顺序提示、是否必需、是否允许撤回与研发管理材料类别待实施。',
  properties: {
    kindCode: p('编码', str, true, 'BIZ_ADMIN'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    stageCode: p('环节', ref('Stage'), true, 'BIZ_ADMIN'),
    sortOrder: p('同环节内的顺序', int, true, 'BIZ_ADMIN', '只提示，不拦截'),
    isRequired: p('是否必需（缺省）', bool, true, 'BIZ_ADMIN'),
    allowRevoke: p('是否允许撤回（缺省）', bool, true, 'BIZ_ADMIN', '初验、终验为否'),
    managementMaterialKinds: p('所需研发管理材料类别', listOf(str), true, 'BIZ_ADMIN'),
    isActive: p('启用', bool, true, 'BIZ_ADMIN', '停用的种类不能用于新的评审活动'),
  },
};

export const ManagementActivity: ObjectDef = {
  name: 'ManagementActivity',
  label: '研发管理活动',
  description:
    '项目集在某个环节上的一项管理工作，第二级流程的统一抽象；评审活动与月报检查是它的两类。',
  docRef: 'DOC-00 §3.5',
  implStatus: 'PLANNED',
  abstract: true,
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    activityType: p('类型', oneOf('REVIEW', 'MONTHLY_CHECK'), true, 'SYSTEM'),
    projectSetId: p('项目集', ref('ProjectSet'), true, 'BIZ_ADMIN'),
    stageCode: p('环节', ref('Stage'), true, 'DERIVED'),
  },
};

const checkResult = oneOf('PASS', 'NEEDS_FIX', 'MISSING');

export const MonthlyCheck: ObjectDef = {
  name: 'MonthlyCheck',
  label: '月报检查',
  description: '每个项目集每月一次，检查当月处在日常管理中的项目；形成通报。',
  docRef: 'DOC-00 §3.10',
  specializes: 'ManagementActivity',
  implStatus: 'PLANNED',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    projectSetId: p('项目集', ref('ProjectSet'), true, 'BIZ_ADMIN'),
    month: p('年月', str, true, 'BIZ_ADMIN', '如 2026-12'),
    status: p('状态', oneOf('OPEN', 'CLOSED'), true, 'SYSTEM'),
  },
  states: [
    {
      name: 'checkStatus',
      label: '月报检查状态',
      property: 'status',
      states: [
        { code: 'OPEN', label: '检查中' },
        { code: 'CLOSED', label: '已完成' },
      ],
      initial: 'OPEN',
      transitions: [{ from: 'OPEN', to: 'CLOSED', by: '业务管理员完成检查' }],
    },
  ],
};

export const MonthlyReport: ObjectDef = {
  name: 'MonthlyReport',
  label: '月报',
  description: '月报检查 × 项目；四个检查项各有结果。月报是交付内容的一部分。',
  docRef: 'DOC-00 §3.10',
  implStatus: 'PLANNED',
  implNote: '具体指标与计算方式留空。',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    monthlyCheckId: p('月报检查', ref('MonthlyCheck'), true, 'SYSTEM'),
    projectId: p('项目', ref('Project'), true, 'SYSTEM'),
    documentResult: p('文档', checkResult, true, 'BIZ_ADMIN', '合格、需整改或未提交'),
    codeResult: p('代码', checkResult, true, 'BIZ_ADMIN'),
    hoursResult: p('工时', checkResult, true, 'BIZ_ADMIN'),
    workloadResult: p('工作量指标', checkResult, true, 'BIZ_ADMIN'),
    note: p('说明', str, false, 'BIZ_ADMIN'),
  },
};

export const researchObjects: ObjectDef[] = [
  ProjectSet,
  Project,
  Stage,
  ReviewKind,
  ManagementActivity,
  MonthlyCheck,
  MonthlyReport,
];

export const researchRelations: RelationDef[] = [
  {
    name: 'projectOfSet',
    label: '项目属于项目集',
    from: 'Project',
    to: 'ProjectSet',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectSetId',
    note: '建立后不可改',
  },
  {
    name: 'projectOwner',
    label: '项目负责人',
    from: 'Project',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'ownerId',
  },
  {
    name: 'kindOfStage',
    label: '评审种类属于环节',
    from: 'ReviewKind',
    to: 'Stage',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'stageCode',
    note: '同一环节内有先后顺序',
  },
  {
    name: 'activityInStage',
    label: '研发管理活动在环节上',
    from: 'ManagementActivity',
    to: 'Stage',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'stageCode',
  },
  {
    name: 'monthlyOfSet',
    label: '月报检查属于项目集',
    from: 'MonthlyCheck',
    to: 'ProjectSet',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectSetId',
    note: '项目集 × 月份唯一',
  },
  {
    name: 'reportOfCheck',
    label: '月报属于月报检查',
    from: 'MonthlyReport',
    to: 'MonthlyCheck',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'monthlyCheckId',
    note: '月报检查 × 项目唯一',
  },
  {
    name: 'reportOfProject',
    label: '月报属于项目',
    from: 'MonthlyReport',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectId',
  },
];
