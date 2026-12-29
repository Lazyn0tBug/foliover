/**
 * 资料与材料的对象与关系（DOC-02 §4.5）。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { bool, int, listOf, oneOf, p, ref, str, time } from '../define.ts';

const CONDITIONS = ['FORMAL_MEETING', 'SIGNED_MATERIAL', 'RUBRIC_HAS_OBJECTIVE'] as const;

export const MaterialKind: ObjectDef = {
  name: 'MaterialKind',
  label: '材料',
  description:
    '材料名录中的一种材料，例如系统设计文档、测试报告、签字材料；提交的资料按材料与标签归类',
  docRef: 'DOC-02 §4.5',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    code: p('编码', str, true, 'BIZ_ADMIN', '唯一'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    tags: p(
      '标签',
      listOf(str),
      false,
      'BIZ_ADMIN',
      '评审时按标签取用，例如需求规格说明书标为系统设计',
    ),
    defaultSubmitter: p(
      '默认提交方',
      oneOf('PROJECT_MEMBER', 'BIZ_ADMIN'),
      true,
      'BIZ_ADMIN',
      '提示材料由谁提供',
    ),
    suggestedStages: p('适用建议·环节', listOf(str), false, 'BIZ_ADMIN', '只作提示；空为不限'),
    suggestedTaskKinds: p(
      '适用建议·任务种类',
      listOf(str),
      false,
      'BIZ_ADMIN',
      '只作提示；空为不限',
    ),
    condition: p(
      '适用条件',
      oneOf(...CONDITIONS),
      false,
      'BIZ_ADMIN',
      '与元任务的相同；空为总是适用',
    ),
    note: p('说明', str, false, 'BIZ_ADMIN'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN'),
    isActive: p('启用', bool, true, 'BIZ_ADMIN', '停用后不能再加入材料集'),
  },
};

export const MaterialSet: ObjectDef = {
  name: 'MaterialSet',
  label: '材料集',
  description: '一组要求提交的材料，作为模板预设、可以定制；任务模板选它为默认材料集',
  docRef: 'DOC-02 §4.5',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    code: p('编码', str, true, 'BIZ_ADMIN', '唯一'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    description: p('说明', str, false, 'BIZ_ADMIN'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN'),
    isActive: p('启用', bool, true, 'BIZ_ADMIN', '停用后不能再被任务模板新选'),
  },
};

export const MaterialSetEntry: ObjectDef = {
  name: 'MaterialSetEntry',
  label: '材料集条目',
  description: '材料集中的一项，引用名录里的一种材料',
  docRef: 'DOC-02 §4.5',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    setId: p('材料集', ref('MaterialSet'), true, 'BIZ_ADMIN'),
    materialKindId: p('材料', ref('MaterialKind'), true, 'BIZ_ADMIN'),
    required: p('必需', bool, true, 'BIZ_ADMIN', '用于齐缺提示'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN'),
    note: p('说明', str, false, 'BIZ_ADMIN'),
  },
};

export const MaterialList: ObjectDef = {
  name: 'MaterialList',
  label: '材料清单',
  description: '任务要求提交的材料：创建项目集时按任务模板的默认材料集复制，在项目集里调整、发布',
  docRef: 'DOC-02 §4.5',
  implStatus: 'PARTIAL',
  implNote: '随任务复制，编辑中；维护、发布、提交与齐缺在资料一步实现。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    taskId: p('任务', ref('Task'), true, 'SYSTEM', '复制时写入'),
    sourceSetId: p('来源材料集', ref('MaterialSet'), false, 'SYSTEM', '记下复制来源'),
    publishedAt: p('发布时间', time, false, 'SYSTEM'),
    status: p('状态', oneOf('DRAFT', 'PUBLISHED'), true, 'DERIVED'),
  },
  states: [
    {
      name: 'materialListStatus',
      label: '材料清单状态',
      property: 'status',
      states: [
        { code: 'DRAFT', label: '编辑中' },
        { code: 'PUBLISHED', label: '已发布' },
      ],
      initial: 'DRAFT',
      transitions: [{ from: 'DRAFT', to: 'PUBLISHED', by: '发布材料要求' }],
    },
  ],
};

export const MaterialListEntry: ObjectDef = {
  name: 'MaterialListEntry',
  label: '清单条目',
  description: '材料清单中的一项，引用名录里的一种材料',
  docRef: 'DOC-02 §4.5',
  implStatus: 'PARTIAL',
  implNote: '随材料清单复制；维护在资料一步实现。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    listId: p('材料清单', ref('MaterialList'), true, 'SYSTEM'),
    materialKindId: p('材料', ref('MaterialKind'), true, 'BIZ_ADMIN'),
    submitter: p(
      '提交方',
      oneOf('BIZ_ADMIN', 'PROJECT_MEMBER'),
      true,
      'BIZ_ADMIN',
      '复制自名录的默认提交方，可改',
    ),
    required: p('必需', bool, true, 'BIZ_ADMIN', '用于齐缺提示'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN'),
    note: p('说明', str, false, 'BIZ_ADMIN'),
  },
};

export const Material: ObjectDef = {
  name: 'Material',
  label: '资料',
  description:
    '外部以文件或链接提供的一份资料的一个版本；按材料清单提交的即材料，归属项目，按材料与标签归类',
  docRef: 'DOC-02 §4.5',
  implStatus: 'PLANNED',
  implNote: '现行文件按评审会附件保存；按元任务与清单条目、文件系统存文件、链接待实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    metaTaskId: p('元任务', ref('MetaTask'), false, 'SYSTEM', '由哪个元任务提供'),
    entryId: p('清单条目', ref('MaterialListEntry'), false, 'SYSTEM', '按材料清单提交时必填'),
    materialKindId: p(
      '材料',
      ref('MaterialKind'),
      false,
      'SYSTEM',
      '按材料清单提交时写入，评审按它与标签取用',
    ),
    form: p('形式', oneOf('FILE', 'LINK'), true, ['BIZ_ADMIN', 'PROJECT_MEMBER']),
    url: p('链接', str, false, ['BIZ_ADMIN', 'PROJECT_MEMBER'], '链接时必填'),
    ownerType: p(
      '归属类型',
      oneOf('PROJECT', 'TASK_ITEM', 'TASK', 'CHECK_ROUND'),
      true,
      'SYSTEM',
      '材料归项目；通报等任务的结果归任务或检查轮次',
    ),
    ownerId: p('归属对象', str, true, 'SYSTEM'),
    versionNo: p('版本号', int, true, 'SYSTEM', '同一项目、同一材料内递增；分册与新旧版本可以并存'),
    fileName: p('文件名', str, false, 'SYSTEM', '文件时必填'),
    fileSize: p('大小', int, false, 'SYSTEM', '文件时必填'),
    mimeType: p('文件类型', str, false, 'SYSTEM', '文件时必填'),
    checksum: p('校验值', str, false, 'SYSTEM', '文件时必填'),
    storagePath: p(
      '存放位置',
      str,
      false,
      'SYSTEM',
      '文件时必填；文件系统中的位置，数据库只存文件信息',
    ),
    note: p('说明', str, false, ['BIZ_ADMIN', 'PROJECT_MEMBER']),
    uploadedBy: p('提供人', ref('Person'), true, 'SYSTEM'),
    uploadedAt: p('提供时间', time, true, 'SYSTEM'),
    removedAt: p(
      '清理时间',
      time,
      false,
      ['BIZ_ADMIN', 'PROJECT_MEMBER'],
      '清理后不再列出；被开评引用过的只隐藏、不删除',
    ),
  },
};

export const materialsObjects: ObjectDef[] = [
  MaterialKind,
  MaterialSet,
  MaterialSetEntry,
  MaterialList,
  MaterialListEntry,
  Material,
];

export const materialsRelations: RelationDef[] = [
  {
    name: 'materialSetEntrySet',
    label: '材料集条目的材料集',
    from: 'MaterialSetEntry',
    to: 'MaterialSet',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'setId',
  },
  {
    name: 'materialSetEntryKind',
    label: '材料集条目的材料',
    from: 'MaterialSetEntry',
    to: 'MaterialKind',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'materialKindId',
  },
  {
    name: 'materialListTask',
    label: '材料清单的任务',
    from: 'MaterialList',
    to: 'Task',
    cardinality: 'ONE_TO_ONE',
    required: true,
    viaProperty: 'taskId',
  },
  {
    name: 'materialListSourceSet',
    label: '材料清单的来源材料集',
    from: 'MaterialList',
    to: 'MaterialSet',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'sourceSetId',
  },
  {
    name: 'materialListEntryList',
    label: '清单条目的材料清单',
    from: 'MaterialListEntry',
    to: 'MaterialList',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'listId',
  },
  {
    name: 'materialListEntryKind',
    label: '清单条目的材料',
    from: 'MaterialListEntry',
    to: 'MaterialKind',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'materialKindId',
  },
  {
    name: 'materialMetaTask',
    label: '资料的元任务',
    from: 'Material',
    to: 'MetaTask',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'metaTaskId',
  },
  {
    name: 'materialEntry',
    label: '资料的清单条目',
    from: 'Material',
    to: 'MaterialListEntry',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'entryId',
  },
  {
    name: 'materialKind',
    label: '资料的材料',
    from: 'Material',
    to: 'MaterialKind',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'materialKindId',
  },
  {
    name: 'materialUploadedBy',
    label: '资料的提供人',
    from: 'Material',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'uploadedBy',
  },
];
