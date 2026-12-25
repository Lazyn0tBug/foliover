/**
 * 研发管理中子环节一侧的对象与关系（DOC-02 §4.1）：子环节、节点项、确认节点与确认项、组织安排、确认登记。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { bool, int, listOf, oneOf, p, ref, str, time } from '../define.ts';

export const Node: ObjectDef = {
  name: 'Node',
  label: '子环节',
  description: '抽象对象：一个项目集里的一个子环节，面向全部项目组织一次',
  docRef: 'DOC-02 §4.1',
  implStatus: 'PLANNED',
  abstract: true,
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    projectSetId: p('项目集', ref('ProjectSet'), true, 'SYSTEM', '创建项目集或增加子环节时写入'),
    nodeDefId: p('子环节约定', ref('NodeDef'), true, 'SYSTEM', '复制来源'),
    name: p('名称', str, true, 'BIZ_ADMIN', '复制自约定，可改'),
    stageCode: p('环节', ref('Stage'), true, 'SYSTEM', '复制自约定'),
    nodeType: p(
      '节点类型',
      oneOf('PRE', 'OPERATION', 'CONFIRM', 'VIRTUAL_CONFIRM'),
      true,
      'SYSTEM',
      '复制自约定',
    ),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN', '复制自约定，可改'),
    status: p('状态', oneOf('ORGANIZING', 'IN_PROGRESS', 'COMPLETED'), true, 'DERIVED'),
  },
  states: [
    {
      name: 'nodeStatus',
      label: '子环节状态',
      property: 'status',
      states: [
        { code: 'ORGANIZING', label: '组织中' },
        { code: 'IN_PROGRESS', label: '进行中' },
        { code: 'COMPLETED', label: '已完成' },
      ],
      initial: 'ORGANIZING',
      transitions: [
        { from: 'ORGANIZING', to: 'IN_PROGRESS', by: '有了开始的轮次或提交' },
        { from: 'IN_PROGRESS', to: 'COMPLETED', by: '范围内每个节点项都有了结论并完成确认登记' },
      ],
    },
  ],
};

export const NodeItem: ObjectDef = {
  name: 'NodeItem',
  label: '节点项',
  description: '抽象对象：一个项目在一个子环节中的那一份，结果落在它上面',
  docRef: 'DOC-02 §4.1',
  implStatus: 'PLANNED',
  abstract: true,
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    nodeId: p('子环节', ref('Node'), true, 'SYSTEM'),
    projectId: p('项目', ref('Project'), true, 'BIZ_ADMIN', '确定范围时加入'),
    addedAt: p('加入时间', time, true, 'SYSTEM'),
  },
};

export const ConfirmNode: ObjectDef = {
  name: 'ConfirmNode',
  label: '确认节点',
  description: '细化子环节：前置、确认、虚拟确认三种节点',
  docRef: 'DOC-02 §4.1',
  implStatus: 'PLANNED',
  specializes: 'Node',
  properties: {
    confirmOptions: p('登记项', listOf(str), false, 'BIZ_ADMIN', '复制自约定，可改'),
  },
};

export const ConfirmItem: ObjectDef = {
  name: 'ConfirmItem',
  label: '确认项',
  description: '细化节点项：项目在确认节点中的那一份，例如某项目的立项确认',
  docRef: 'DOC-02 §4.1',
  implStatus: 'PLANNED',
  specializes: 'NodeItem',
  properties: {
    status: p('状态', oneOf('PENDING', 'REGISTERED'), true, 'DERIVED'),
  },
  states: [
    {
      name: 'confirmItemStatus',
      label: '确认项状态',
      property: 'status',
      states: [
        { code: 'PENDING', label: '待登记' },
        { code: 'REGISTERED', label: '已登记' },
      ],
      initial: 'PENDING',
      transitions: [{ from: 'PENDING', to: 'REGISTERED', by: '登记确认结果' }],
    },
  ],
};

export const Arrangement: ObjectDef = {
  name: 'Arrangement',
  label: '组织安排',
  description: '子环节的一次安排：时间、地点或线上方式、参与人员；可分批、可调整',
  docRef: 'DOC-02 §4.1',
  implStatus: 'PLANNED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    nodeId: p('子环节', ref('Node'), true, 'BIZ_ADMIN'),
    title: p('名称', str, true, 'BIZ_ADMIN'),
    projectIds: p('参与的项目', listOf(ref('Project')), false, 'BIZ_ADMIN', '可分批确定'),
    scheduledAt: p('时间', time, false, 'BIZ_ADMIN'),
    mode: p('方式', oneOf('OFFLINE', 'ONLINE'), false, 'BIZ_ADMIN'),
    location: p('地点', str, false, 'BIZ_ADMIN', '线上时为会议方式'),
    participantIds: p('参与人员', listOf(ref('Person')), false, 'BIZ_ADMIN'),
    noticeSentAt: p('通知发出时间', time, false, 'SYSTEM'),
    noticeStale: p('通知须重发', bool, true, 'DERIVED', '通知发出后安排又有调整'),
    status: p('状态', oneOf('PLANNING', 'IN_PROGRESS', 'CLOSED'), true, 'BIZ_ADMIN'),
  },
  states: [
    {
      name: 'arrangementStatus',
      label: '组织安排状态',
      property: 'status',
      states: [
        { code: 'PLANNING', label: '安排中' },
        { code: 'IN_PROGRESS', label: '进行中' },
        { code: 'CLOSED', label: '已关闭' },
      ],
      initial: 'PLANNING',
      transitions: [
        { from: 'PLANNING', to: 'IN_PROGRESS', by: '开始进行' },
        { from: 'IN_PROGRESS', to: 'CLOSED', by: '关闭' },
      ],
    },
  ],
};

export const Confirmation: ObjectDef = {
  name: 'Confirmation',
  label: '确认登记',
  description: '确认步骤登记的结果，例如已立项、稽核结论、评审确认、月报通报',
  docRef: 'DOC-02 §4.1',
  implStatus: 'PLANNED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    targetType: p('登记对象类型', oneOf('NODE_ITEM', 'CHECK_ROUND'), true, 'SYSTEM'),
    targetId: p('登记对象', str, true, 'SYSTEM'),
    result: p('结果', str, true, 'BIZ_ADMIN', '取登记项的值'),
    materialIds: p('依据材料', listOf(ref('Material')), false, 'BIZ_ADMIN'),
    note: p('说明', str, false, 'BIZ_ADMIN'),
    supersedesId: p('更正的上一条', ref('Confirmation'), false, 'BIZ_ADMIN', '更正时填写'),
    registeredBy: p('登记人', ref('Person'), true, 'SYSTEM'),
    registeredAt: p('登记时间', time, true, 'SYSTEM'),
    status: p('状态', oneOf('VALID', 'SUPERSEDED'), true, 'DERIVED', '被后一条更正即为已更正'),
  },
  states: [
    {
      name: 'confirmationStatus',
      label: '确认登记状态',
      property: 'status',
      states: [
        { code: 'VALID', label: '有效' },
        { code: 'SUPERSEDED', label: '已更正' },
      ],
      initial: 'VALID',
      transitions: [{ from: 'VALID', to: 'SUPERSEDED', by: '被后一条登记更正' }],
    },
  ],
};

export const nodeObjects: ObjectDef[] = [
  Node,
  NodeItem,
  ConfirmNode,
  ConfirmItem,
  Arrangement,
  Confirmation,
];

export const nodeRelations: RelationDef[] = [
  {
    name: 'nodeProjectSet',
    label: '子环节的项目集',
    from: 'Node',
    to: 'ProjectSet',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectSetId',
  },
  {
    name: 'nodeNodeDef',
    label: '子环节的子环节约定',
    from: 'Node',
    to: 'NodeDef',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'nodeDefId',
  },
  {
    name: 'nodeStageCode',
    label: '子环节的环节',
    from: 'Node',
    to: 'Stage',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'stageCode',
  },
  {
    name: 'nodeItemNode',
    label: '节点项的子环节',
    from: 'NodeItem',
    to: 'Node',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'nodeId',
  },
  {
    name: 'nodeItemProject',
    label: '节点项的项目',
    from: 'NodeItem',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectId',
  },
  {
    name: 'arrangementNode',
    label: '组织安排的子环节',
    from: 'Arrangement',
    to: 'Node',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'nodeId',
  },
  {
    name: 'arrangementProject',
    label: '组织安排的参与的项目',
    from: 'Arrangement',
    to: 'Project',
    cardinality: 'MANY_TO_MANY',
    required: false,
    viaProperty: 'projectIds',
  },
  {
    name: 'arrangementParticipant',
    label: '组织安排的参与人员',
    from: 'Arrangement',
    to: 'Person',
    cardinality: 'MANY_TO_MANY',
    required: false,
    viaProperty: 'participantIds',
  },
  {
    name: 'confirmationMaterial',
    label: '确认登记的依据材料',
    from: 'Confirmation',
    to: 'Material',
    cardinality: 'MANY_TO_MANY',
    required: false,
    viaProperty: 'materialIds',
  },
  {
    name: 'confirmationSupersedes',
    label: '确认登记的更正的上一条',
    from: 'Confirmation',
    to: 'Confirmation',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'supersedesId',
  },
  {
    name: 'confirmationRegisteredBy',
    label: '确认登记的登记人',
    from: 'Confirmation',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'registeredBy',
  },
];
