/**
 * 能力与成果的对象与关系（DOC-02 §4.8）。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { oneOf, p, ref, str, time } from '../define.ts';

export const CapabilityList: ObjectDef = {
  name: 'CapabilityList',
  label: '能力清单',
  description: '项目在交付时可选提交的拟入库能力与成果清单（与研发过程任务解耦）',
  docRef: 'DOC-02 §4.8',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    projectId: p('项目', ref('Project'), true, 'SYSTEM'),
    materialId: p('清单文件', ref('Material'), false, 'SYSTEM', '线下准备的清单文件'),
    uploadedBy: p('上传人', ref('Person'), false, 'SYSTEM'),
    uploadedAt: p('上传时间', time, false, 'SYSTEM'),
    status: p('状态', oneOf('PENDING', 'UPLOADED', 'REGISTERED'), true, 'DERIVED'),
  },
  states: [
    {
      name: 'capabilityListStatus',
      label: '能力清单状态',
      property: 'status',
      states: [
        { code: 'PENDING', label: '待上传' },
        { code: 'UPLOADED', label: '已上传' },
        { code: 'REGISTERED', label: '已登记' },
      ],
      initial: 'PENDING',
      transitions: [
        { from: 'PENDING', to: 'UPLOADED', by: '上传能力清单' },
        { from: 'UPLOADED', to: 'REGISTERED', by: '登记入库' },
      ],
    },
  ],
};

export const CapabilityListEntry: ObjectDef = {
  name: 'CapabilityListEntry',
  label: '拟入库条目',
  description: '能力清单中的一项能力或成果',
  docRef: 'DOC-02 §4.8',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    listId: p('能力清单', ref('CapabilityList'), true, 'SYSTEM'),
    name: p('名称', str, true, ['PROJECT_MEMBER', 'BIZ_ADMIN']),
    entryKind: p('种类', oneOf('CAPABILITY', 'ACHIEVEMENT'), true, ['PROJECT_MEMBER', 'BIZ_ADMIN']),
    typeCode: p('类型', str, true, ['PROJECT_MEMBER', 'BIZ_ADMIN'], '能力类型或成果类型的代码'),
    description: p('说明', str, false, ['PROJECT_MEMBER', 'BIZ_ADMIN']),
    resolution: p('处理方式', oneOf('NEW', 'NEW_VERSION', 'LINK'), false, 'BIZ_ADMIN'),
    targetCapabilityId: p('处理指向', ref('Capability'), false, 'BIZ_ADMIN', '新版本与关联时必填'),
    status: p('状态', oneOf('PENDING', 'REGISTERED'), true, 'SYSTEM'),
  },
  states: [
    {
      name: 'capabilityListEntryStatus',
      label: '拟入库条目状态',
      property: 'status',
      states: [
        { code: 'PENDING', label: '待处理' },
        { code: 'REGISTERED', label: '已登记' },
      ],
      initial: 'PENDING',
      transitions: [{ from: 'PENDING', to: 'REGISTERED', by: '登记入库' }],
    },
  ],
};

export const Capability: ObjectDef = {
  name: 'Capability',
  label: '能力',
  description: '项目交付的可复用的模块、agent、业务模型',
  docRef: 'DOC-02 §4.8',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    capabilityType: p(
      '类型',
      oneOf('MODULE', 'AGENT', 'BUSINESS_MODEL', 'OTHER'),
      true,
      'BIZ_ADMIN',
    ),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    description: p('说明', str, true, 'BIZ_ADMIN'),
    version: p('版本', str, false, 'BIZ_ADMIN'),
    previousVersionId: p('上一版本', ref('Capability'), false, 'SYSTEM', '作为新版本时'),
    sourceProjectId: p('来源项目', ref('Project'), true, 'SYSTEM'),
    sourceEntryId: p('来源条目', ref('CapabilityListEntry'), false, 'SYSTEM', '经清单入库时记下'),
    availabilityOverride: p(
      '可用性手工覆盖',
      oneOf('AVAILABLE', 'DEPRECATED', 'UNAVAILABLE'),
      false,
      'BIZ_ADMIN',
      '为空时默认随来源项目验收进度推出',
    ),
    availability: p(
      '可用性',
      oneOf('PLANNED', 'AVAILABLE', 'DEPRECATED', 'UNAVAILABLE'),
      true,
      'DERIVED',
      '按初验或终验通过依据感知来源项目状态推出，手工覆盖优先',
    ),
  },
};

export const CapabilityRelation: ObjectDef = {
  name: 'CapabilityRelation',
  label: '能力关系',
  description: '能力之间的依赖、派生、复用',
  docRef: 'DOC-02 §4.8',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    fromCapabilityId: p('起点', ref('Capability'), true, 'BIZ_ADMIN'),
    toCapabilityId: p('终点', ref('Capability'), true, 'BIZ_ADMIN'),
    relationType: p('关系类型', oneOf('DEPENDS_ON', 'DERIVED_FROM', 'REUSES'), true, 'BIZ_ADMIN'),
  },
};

export const Achievement: ObjectDef = {
  name: 'Achievement',
  label: '成果',
  description: '专利、软著等可登记的成果',
  docRef: 'DOC-02 §4.8',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    achievementType: p('类型', oneOf('PATENT', 'SOFTWARE_COPYRIGHT', 'OTHER'), true, 'BIZ_ADMIN'),
    title: p('名称', str, true, 'BIZ_ADMIN'),
    status: p(
      '外部认可状态',
      oneOf('APPLYING', 'GRANTED', 'INVALID'),
      true,
      'BIZ_ADMIN',
      '独立于项目状态，按外部受理与获证进度维护',
    ),
    registrationNo: p('登记号', str, false, 'BIZ_ADMIN'),
    registeredAt: p('登记日期', time, false, 'BIZ_ADMIN'),
    sourceProjectId: p('来源项目', ref('Project'), true, 'SYSTEM'),
    sourceEntryId: p('来源条目', ref('CapabilityListEntry'), false, 'SYSTEM', '经清单入库时记下'),
  },
};

export const capabilityObjects: ObjectDef[] = [
  CapabilityList,
  CapabilityListEntry,
  Capability,
  CapabilityRelation,
  Achievement,
];

export const capabilityRelations: RelationDef[] = [
  {
    name: 'capabilityListProject',
    label: '能力清单的项目',
    from: 'CapabilityList',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectId',
  },
  {
    name: 'capabilityListMaterial',
    label: '能力清单的清单文件',
    from: 'CapabilityList',
    to: 'Material',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'materialId',
  },
  {
    name: 'capabilityListUploadedBy',
    label: '能力清单的上传人',
    from: 'CapabilityList',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'uploadedBy',
  },
  {
    name: 'capabilityListEntryList',
    label: '拟入库条目的能力清单',
    from: 'CapabilityListEntry',
    to: 'CapabilityList',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'listId',
  },
  {
    name: 'capabilityListEntryTargetCapability',
    label: '拟入库条目的处理指向',
    from: 'CapabilityListEntry',
    to: 'Capability',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'targetCapabilityId',
  },
  {
    name: 'capabilityPreviousVersion',
    label: '能力的上一版本',
    from: 'Capability',
    to: 'Capability',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'previousVersionId',
  },
  {
    name: 'capabilitySourceProject',
    label: '能力的来源项目',
    from: 'Capability',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'sourceProjectId',
  },
  {
    name: 'capabilitySourceEntry',
    label: '能力的来源条目',
    from: 'Capability',
    to: 'CapabilityListEntry',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'sourceEntryId',
  },
  {
    name: 'capabilityRelationFromCapability',
    label: '能力关系的起点',
    from: 'CapabilityRelation',
    to: 'Capability',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'fromCapabilityId',
  },
  {
    name: 'capabilityRelationToCapability',
    label: '能力关系的终点',
    from: 'CapabilityRelation',
    to: 'Capability',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'toCapabilityId',
  },
  {
    name: 'achievementSourceProject',
    label: '成果的来源项目',
    from: 'Achievement',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'sourceProjectId',
  },
  {
    name: 'achievementSourceEntry',
    label: '成果的来源条目',
    from: 'Achievement',
    to: 'CapabilityListEntry',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'sourceEntryId',
  },
];
