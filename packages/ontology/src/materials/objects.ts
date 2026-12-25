/**
 * 材料的对象与关系（DOC-02 §4.4）。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { bool, int, oneOf, p, ref, str, time } from '../define.ts';

export const DocumentKind: ObjectDef = {
  name: 'DocumentKind',
  label: '文档类别',
  description: '项目文档的类别，例如系统设计文档；同一类文档在多个子环节共用',
  docRef: 'DOC-02 §4.4',
  implStatus: 'PLANNED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    kindCode: p('编码', str, true, 'BIZ_ADMIN', '唯一'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN'),
  },
};

export const MaterialList: ObjectDef = {
  name: 'MaterialList',
  label: '材料清单',
  description: '子环节的材料要求；结构由本应用提供，条目由业务管理员提供',
  docRef: 'DOC-02 §4.4',
  implStatus: 'PLANNED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    nodeDefId: p('子环节约定', ref('NodeDef'), false, 'BIZ_ADMIN', '与子环节二者填一'),
    nodeId: p('子环节', ref('Node'), false, 'SYSTEM', '复制时写入'),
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
  docRef: 'DOC-02 §4.4',
  implStatus: 'PLANNED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    listId: p('材料清单', ref('MaterialList'), true, 'BIZ_ADMIN'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    ownership: p('归属', oneOf('PROJECT_DOCUMENT', 'NODE_MATERIAL'), true, 'BIZ_ADMIN'),
    documentKindCode: p('文档类别', ref('DocumentKind'), false, 'BIZ_ADMIN', '项目文档必填'),
    submitter: p('提交方', oneOf('BIZ_ADMIN', 'PROJECT_MEMBER'), true, 'BIZ_ADMIN'),
    granularity: p('份数', oneOf('PER_PROJECT', 'PER_NODE'), true, 'BIZ_ADMIN'),
    required: p('必需', bool, true, 'BIZ_ADMIN', '用于齐缺提示'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN'),
    note: p('说明', str, false, 'BIZ_ADMIN'),
  },
};

export const Material: ObjectDef = {
  name: 'Material',
  label: '材料',
  description: '按清单条目提交的一个文件版本',
  docRef: 'DOC-02 §4.4',
  implStatus: 'PLANNED',
  implNote: '现行文件按评审会附件保存；按清单条目、文件系统存文件待实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    entryId: p('清单条目', ref('MaterialListEntry'), true, 'SYSTEM'),
    ownerType: p(
      '归属类型',
      oneOf('PROJECT', 'NODE_ITEM', 'NODE', 'CHECK_ROUND'),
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
      '同一归属内递增；项目文档按文档类别递增，跨子环节共用',
    ),
    fileName: p('文件名', str, true, 'SYSTEM'),
    fileSize: p('大小', int, true, 'SYSTEM'),
    mimeType: p('文件类型', str, true, 'SYSTEM'),
    checksum: p('校验值', str, true, 'SYSTEM'),
    storagePath: p('存放位置', str, true, 'SYSTEM', '文件系统中的位置；数据库只存文件信息'),
    note: p('说明', str, false, ['BIZ_ADMIN', 'PROJECT_MEMBER']),
    uploadedBy: p('上传人', ref('Person'), true, 'SYSTEM'),
    uploadedAt: p('上传时间', time, true, 'SYSTEM'),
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
    name: 'materialListNodeDef',
    label: '材料清单的子环节约定',
    from: 'MaterialList',
    to: 'NodeDef',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'nodeDefId',
  },
  {
    name: 'materialListNode',
    label: '材料清单的子环节',
    from: 'MaterialList',
    to: 'Node',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'nodeId',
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
    name: 'materialListEntryDocumentKindCode',
    label: '清单条目的文档类别',
    from: 'MaterialListEntry',
    to: 'DocumentKind',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'documentKindCode',
  },
  {
    name: 'materialEntry',
    label: '材料的清单条目',
    from: 'Material',
    to: 'MaterialListEntry',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'entryId',
  },
  {
    name: 'materialUploadedBy',
    label: '材料的上传人',
    from: 'Material',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'uploadedBy',
  },
];
