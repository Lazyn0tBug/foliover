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
      '用于归类与查找，例如需求规格说明书标为系统设计；评审要哪些材料由材料清单给出',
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
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    taskId: p('任务', ref('Task'), true, 'SYSTEM', '复制时写入'),
    sourceSetId: p('来源材料集', ref('MaterialSet'), false, 'SYSTEM', '记下复制来源'),
    publishedAt: p('发布时间', time, false, 'SYSTEM', '发布后项目人员才看到清单'),
    status: p('状态', oneOf('EDITING', 'PUBLISHED'), true, 'DERIVED'),
  },
  states: [
    {
      name: 'materialListStatus',
      label: '材料清单状态',
      property: 'status',
      states: [
        { code: 'EDITING', label: '编辑中' },
        { code: 'PUBLISHED', label: '已发布' },
      ],
      initial: 'EDITING',
      transitions: [
        { from: 'EDITING', to: 'PUBLISHED', by: '发布材料要求' },
        { from: 'PUBLISHED', to: 'EDITING', by: '撤回元任务的完成（发布清单的那一项）' },
      ],
    },
  ],
};

export const MaterialListEntry: ObjectDef = {
  name: 'MaterialListEntry',
  label: '清单条目',
  description: '材料清单中的一项，引用名录里的一种材料',
  docRef: 'DOC-02 §4.5',
  implStatus: 'IMPLEMENTED',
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
    '外部以文件或链接提供的一份资料的一个版本；按材料清单提交的即材料，归属项目，按材料归类',
  docRef: 'DOC-02 §4.5',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    projectId: p('项目', ref('Project'), true, 'SYSTEM', '资料归属项目'),
    materialKindId: p('材料', ref('MaterialKind'), true, ['BIZ_ADMIN', 'PROJECT_MEMBER']),
    seriesId: p('份', str, true, 'SYSTEM', '同一份资料的各版本相同；分册就新增一份'),
    versionNo: p('版本号', int, true, 'SYSTEM', '同一份内从 1 递增'),
    title: p('名称', str, true, ['BIZ_ADMIN', 'PROJECT_MEMBER'], '不填取文件名或链接'),
    form: p('形式', oneOf('FILE', 'LINK'), true, ['BIZ_ADMIN', 'PROJECT_MEMBER']),
    url: p('链接', str, false, ['BIZ_ADMIN', 'PROJECT_MEMBER'], '链接时必填，http 或 https'),
    fileName: p('文件名', str, false, 'SYSTEM', '文件时必填'),
    fileSize: p('大小', int, false, 'SYSTEM', '文件时必填'),
    mimeType: p('文件类型', str, false, 'SYSTEM', '文件时必填'),
    checksum: p('校验值', str, false, 'SYSTEM', '文件时必填'),
    storagePath: p(
      '存放位置',
      str,
      false,
      'SYSTEM',
      '文件时必填；文件系统中的位置，数据库只存文件信息；内容相同的文件只存一份',
    ),
    note: p('说明', str, false, ['BIZ_ADMIN', 'PROJECT_MEMBER']),
    uploadedBy: p('提供人', ref('Person'), true, 'SYSTEM'),
    uploadedAt: p('提供时间', time, true, 'SYSTEM'),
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
    name: 'materialProject',
    label: '资料的项目',
    from: 'Material',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectId',
  },
  {
    name: 'materialKind',
    label: '资料的材料',
    from: 'Material',
    to: 'MaterialKind',
    cardinality: 'MANY_TO_ONE',
    required: true,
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
