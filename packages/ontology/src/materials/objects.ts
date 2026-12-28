/**
 * 资料与材料的对象与关系（DOC-02 §4.5）。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { bool, int, oneOf, p, ref, str, time } from '../define.ts';

export const DocumentKind: ObjectDef = {
  name: 'DocumentKind',
  label: '文档类别',
  description: '项目文档的类别，例如系统设计文档；同一类文档在多个任务共用',
  docRef: 'DOC-02 §4.5',
  implStatus: 'PLANNED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    code: p('编码', str, true, 'BIZ_ADMIN', '唯一'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN'),
  },
};

export const MaterialList: ObjectDef = {
  name: 'MaterialList',
  label: '材料清单',
  description: '任务要求项目人员提交的材料；结构由本应用提供，条目由业务管理员提供',
  docRef: 'DOC-02 §4.5',
  implStatus: 'PLANNED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    taskTemplateId: p('任务模板', ref('TaskTemplate'), false, 'BIZ_ADMIN', '与任务二者填一'),
    taskId: p('任务', ref('Task'), false, 'SYSTEM', '复制时写入'),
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
  description: '材料清单中的一项',
  docRef: 'DOC-02 §4.5',
  implStatus: 'PLANNED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    listId: p('材料清单', ref('MaterialList'), true, 'BIZ_ADMIN'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    ownership: p('归属', oneOf('PROJECT_DOCUMENT', 'TASK_MATERIAL'), true, 'BIZ_ADMIN'),
    documentKindId: p('文档类别', ref('DocumentKind'), false, 'BIZ_ADMIN', '项目文档必填'),
    submitter: p('提交方', oneOf('BIZ_ADMIN', 'PROJECT_MEMBER'), true, 'BIZ_ADMIN'),
    granularity: p('份数', oneOf('PER_PROJECT', 'PER_TASK'), true, 'BIZ_ADMIN'),
    required: p('必需', bool, true, 'BIZ_ADMIN', '用于齐缺提示'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN'),
    note: p('说明', str, false, 'BIZ_ADMIN'),
  },
};

export const Material: ObjectDef = {
  name: 'Material',
  label: '资料',
  description: '外部以文件或链接提供的一份资料的一个版本；按材料清单提交的即材料',
  docRef: 'DOC-02 §4.5',
  implStatus: 'PLANNED',
  implNote: '现行文件按评审会附件保存；按元任务与清单条目、文件系统存文件、链接待实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    metaTaskId: p('元任务', ref('MetaTask'), false, 'SYSTEM', '由哪个元任务提供'),
    entryId: p('清单条目', ref('MaterialListEntry'), false, 'SYSTEM', '按材料清单提交时必填'),
    form: p('形式', oneOf('FILE', 'LINK'), true, ['BIZ_ADMIN', 'PROJECT_MEMBER']),
    url: p('链接', str, false, ['BIZ_ADMIN', 'PROJECT_MEMBER'], '链接时必填'),
    ownerType: p(
      '归属类型',
      oneOf('PROJECT', 'TASK_ITEM', 'TASK', 'CHECK_ROUND'),
      true,
      'SYSTEM',
      '项目文档归项目',
    ),
    ownerId: p('归属对象', str, true, 'SYSTEM'),
    versionNo: p(
      '版本号',
      int,
      true,
      'SYSTEM',
      '同一归属内递增；项目文档按文档类别递增，跨任务共用',
    ),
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
  },
};

export const materialsObjects: ObjectDef[] = [
  DocumentKind,
  MaterialList,
  MaterialListEntry,
  Material,
];

export const materialsRelations: RelationDef[] = [
  {
    name: 'materialListTaskTemplate',
    label: '材料清单的任务模板',
    from: 'MaterialList',
    to: 'TaskTemplate',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'taskTemplateId',
  },
  {
    name: 'materialListTask',
    label: '材料清单的任务',
    from: 'MaterialList',
    to: 'Task',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'taskId',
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
    name: 'materialListEntryDocumentKind',
    label: '清单条目的文档类别',
    from: 'MaterialListEntry',
    to: 'DocumentKind',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'documentKindId',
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
    name: 'materialUploadedBy',
    label: '资料的提供人',
    from: 'Material',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'uploadedBy',
  },
];
