/**
 * 项目集与项目的对象与关系（DOC-02 §4.1）。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 * 任务一侧的对象在 tasks/objects.ts。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { bool, int, listOf, oneOf, p, ref, str, time } from '../define.ts';

export const ProjectSet: ObjectDef = {
  name: 'ProjectSet',
  label: '项目集',
  description: '机构统一审批的一批科创项目，研发管理的工作对象',
  docRef: 'DOC-02 §4.1',
  implStatus: 'PARTIAL',
  implNote:
    '原项目批次已升格为项目集，每个项目必属一个；批复日期与状态（研发管理中、已结束）待实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    code: p('编码', str, true, 'BIZ_ADMIN', '唯一'),
    name: p('名称', str, true, 'BIZ_ADMIN', '如「25 年第一批」'),
    approvedAt: p('批复日期', time, false, 'BIZ_ADMIN'),
    description: p('说明', str, false, 'BIZ_ADMIN'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN'),
    status: p('状态', oneOf('ACTIVE', 'ENDED'), true, 'DERIVED', '由项目集是否结束推出'),
  },
  states: [
    {
      name: 'projectSetStatus',
      label: '项目集状态',
      property: 'status',
      states: [
        { code: 'ACTIVE', label: '研发管理中' },
        { code: 'ENDED', label: '已结束' },
      ],
      initial: 'ACTIVE',
      transitions: [{ from: 'ACTIVE', to: 'ENDED', by: '每个项目的结局都不是进行中' }],
    },
  ],
};

export const Project: ObjectDef = {
  name: 'Project',
  label: '项目',
  description: '项目集中的一个科创项目',
  docRef: 'DOC-02 §4.1',
  implStatus: 'PARTIAL',
  implNote:
    '项目必属一个项目集，业务管理员仍可移到另一个项目集；当前环节与结局暂由评审项的结果推出，确认登记落地后改由确认登记推出，已交付待实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    code: p('编码', str, true, 'BIZ_ADMIN', '唯一'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    description: p('说明', str, false, 'BIZ_ADMIN'),
    projectSetId: p('项目集', ref('ProjectSet'), true, 'BIZ_ADMIN', '建立后不改'),
    deptCode: p('部门', str, true, 'BIZ_ADMIN', '回避用'),
    industryCode: p('行业', str, true, 'BIZ_ADMIN', '回避用'),
    ownerId: p('负责人', ref('Person'), true, 'BIZ_ADMIN'),
    visibilityScope: p(
      '可见范围',
      oneOf('PUBLIC_INTERNAL', 'DEPT_ONLY', 'RESTRICTED'),
      true,
      'BIZ_ADMIN',
    ),
    currentStage: p(
      '当前环节',
      oneOf('INITIATION', 'DAILY', 'INITIAL_ACCEPTANCE', 'FINAL_ACCEPTANCE', 'DELIVERY'),
      false,
      'DERIVED',
      '结局不是进行中时为空',
    ),
    inMonthlyCheck: p('在月报检查范围内', bool, true, 'DERIVED', '从立项到终验评审确认'),
    outcome: p(
      '结局',
      oneOf('ONGOING', 'DELIVERED', 'NOT_INITIATED', 'TERMINATED'),
      true,
      'DERIVED',
    ),
  },
  states: [
    {
      name: 'projectOutcome',
      label: '项目结局',
      property: 'outcome',
      states: [
        { code: 'ONGOING', label: '进行中' },
        { code: 'DELIVERED', label: '已交付' },
        { code: 'NOT_INITIATED', label: '未立项' },
        { code: 'TERMINATED', label: '研发中止' },
      ],
      initial: 'ONGOING',
      transitions: [
        { from: 'ONGOING', to: 'DELIVERED', by: '成果归集确认完成' },
        {
          from: 'ONGOING',
          to: 'NOT_INITIATED',
          by: '业务管理员退回、项目人员撤回，或立项确认登记未立项',
        },
        { from: 'ONGOING', to: 'TERMINATED', by: '业务管理员登记研发中止' },
      ],
    },
  ],
};

export const ProjectMember: ObjectDef = {
  name: 'ProjectMember',
  label: '项目人员',
  description: '项目的负责人与成员',
  docRef: 'DOC-02 §4.1',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    projectId: p('项目', ref('Project'), true, 'BIZ_ADMIN'),
    personId: p('人员', ref('Person'), true, 'BIZ_ADMIN'),
    role: p('角色', oneOf('OWNER', 'MEMBER'), true, 'BIZ_ADMIN', '每个项目一位负责人'),
  },
};

export const ProjectTermination: ObjectDef = {
  name: 'ProjectTermination',
  label: '项目终止登记',
  description: '项目异常终止的登记记录：研发中止（可撤销）、立项退回、立项撤回',
  docRef: 'DOC-02 §4.1',
  implStatus: 'PARTIAL',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    projectId: p('项目', ref('Project'), true, 'SYSTEM'),
    terminationKind: p(
      '终止种类',
      oneOf('RESEARCH_TERMINATION', 'INITIATION_RETURN', 'INITIATION_WITHDRAW'),
      true,
      'SYSTEM',
    ),
    reason: p('原因', str, true, ['BIZ_ADMIN', 'PROJECT_MEMBER']),
    materialIds: p('依据资料', listOf(ref('Material')), false, 'BIZ_ADMIN'),
    registeredBy: p('登记人', ref('Person'), true, 'SYSTEM'),
    registeredAt: p('登记时间', time, true, 'SYSTEM'),
    status: p('状态', oneOf('ACTIVE', 'REVOKED'), true, 'SYSTEM'),
  },
  states: [
    {
      name: 'projectTerminationStatus',
      label: '项目终止状态',
      property: 'status',
      states: [
        { code: 'ACTIVE', label: '生效中' },
        { code: 'REVOKED', label: '已撤销' },
      ],
      initial: 'ACTIVE',
      transitions: [{ from: 'ACTIVE', to: 'REVOKED', by: '撤销研发中止' }],
    },
  ],
};

export const researchObjects: ObjectDef[] = [
  ProjectSet,
  Project,
  ProjectMember,
  ProjectTermination,
];

export const researchRelations: RelationDef[] = [
  {
    name: 'projectProjectSet',
    label: '项目的项目集',
    from: 'Project',
    to: 'ProjectSet',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectSetId',
  },
  {
    name: 'projectOwner',
    label: '项目的负责人',
    from: 'Project',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'ownerId',
  },
  {
    name: 'projectMemberProject',
    label: '项目人员的项目',
    from: 'ProjectMember',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectId',
  },
  {
    name: 'projectMemberPerson',
    label: '项目人员的人员',
    from: 'ProjectMember',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'personId',
  },
  {
    name: 'projectTerminationProject',
    label: '项目终止登记的项目',
    from: 'ProjectTermination',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectId',
  },
  {
    name: 'projectTerminationMaterials',
    label: '项目终止登记的依据资料',
    from: 'ProjectTermination',
    to: 'Material',
    cardinality: 'MANY_TO_MANY',
    required: false,
    viaProperty: 'materialIds',
  },
  {
    name: 'projectTerminationRegisteredBy',
    label: '项目终止登记的登记人',
    from: 'ProjectTermination',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'registeredBy',
  },
];
