/**
 * 文档与研发管理材料（DOC-00 §3.9）：文档是项目产出物，归项目，一份最新文档基线；
 * 研发管理材料是活动的产出，归评审项或月报检查。两者版本只增不改。
 */
import type { ActionDef, LogicDef, ObjectDef, RelationDef } from '../kernel.ts';
import { int, listOf, oneOf, p, ref, str, time } from '../define.ts';

const FILE = 'packages/ontology/src/materials/model.ts';
const fileProps = {
  fileName: p('文件名', str, true, 'SYSTEM'),
  fileSize: p('大小', int, true, 'SYSTEM'),
  mimeType: p('类型', str, true, 'SYSTEM'),
  checksum: p('校验值', str, true, 'SYSTEM'),
  storagePath: p('存放位置', str, true, 'SYSTEM', '文件系统中的位置；数据库只存这些信息'),
};

export const DocumentKind: ObjectDef = {
  name: 'DocumentKind',
  label: '文档类别',
  description: '文档清单里的一项，来自基础业务共识；文档清单全程一份，标出哪些环节应交。',
  docRef: 'DOC-00 §3.9',
  implStatus: 'PLANNED',
  properties: {
    kindCode: p('编码', str, true, 'BIZ_ADMIN'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    dueStageCodes: p('应交的环节', listOf(str), true, 'BIZ_ADMIN'),
    sortOrder: p('排序', int, true, 'BIZ_ADMIN'),
  },
};

export const DocumentVersion: ObjectDef = {
  name: 'DocumentVersion',
  label: '文档版本',
  description: '项目 × 文档类别的一次提交；每类可提交多次，版本只增不改。',
  docRef: 'DOC-00 §3.9',
  implStatus: 'PLANNED',
  implNote: '现行只有材料说明 MaterialRef，不保存文件。',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    projectId: p('项目', ref('Project'), true, 'SYSTEM'),
    kindCode: p('文档类别', ref('DocumentKind'), true, 'BIZ_ADMIN'),
    versionNo: p('版本号', int, true, 'SYSTEM', '同一项目同一类别内递增'),
    ...fileProps,
    note: p('说明', str, false, 'BIZ_ADMIN'),
    uploadedBy: p('上传人', ref('Person'), true, 'SYSTEM'),
    uploadedAt: p('上传时间', time, true, 'SYSTEM'),
  },
};

export const ManagementMaterialKind: ObjectDef = {
  name: 'ManagementMaterialKind',
  label: '研发管理材料类别',
  description: '如评审意见汇总、签字件、月报通报；评审种类列出它需要哪些。',
  docRef: 'DOC-00 §3.11',
  implStatus: 'PLANNED',
  properties: {
    kindCode: p('编码', str, true, 'BIZ_ADMIN'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    ownerType: p('归属', oneOf('REVIEW_ITEM', 'MONTHLY_CHECK'), true, 'BIZ_ADMIN'),
  },
};

export const ManagementMaterial: ObjectDef = {
  name: 'ManagementMaterial',
  label: '研发管理材料',
  description: '研发管理活动产生的材料：意见汇总、签字件归评审项，月报通报归月报检查。',
  docRef: 'DOC-00 §3.9',
  implStatus: 'PLANNED',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    ownerType: p('归属类型', oneOf('REVIEW_ITEM', 'MONTHLY_CHECK'), true, 'SYSTEM'),
    ownerId: p('归属对象', str, true, 'SYSTEM', '评审项或月报检查的编号'),
    kindCode: p('材料类别', ref('ManagementMaterialKind'), true, 'BIZ_ADMIN'),
    versionNo: p('版本号', int, true, 'SYSTEM'),
    ...fileProps,
    uploadedBy: p('上传人', ref('Person'), true, 'SYSTEM'),
    uploadedAt: p('上传时间', time, true, 'SYSTEM', '评审项是否结束看它是否晚于最后一轮出分'),
  },
};

export const materialObjects: ObjectDef[] = [
  DocumentKind,
  DocumentVersion,
  ManagementMaterialKind,
  ManagementMaterial,
];

export const materialRelations: RelationDef[] = [
  {
    name: 'versionOfProject',
    label: '文档版本属于项目',
    from: 'DocumentVersion',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectId',
  },
  {
    name: 'versionOfKind',
    label: '文档版本属于文档类别',
    from: 'DocumentVersion',
    to: 'DocumentKind',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'kindCode',
  },
  {
    name: 'materialOfKind',
    label: '研发管理材料属于材料类别',
    from: 'ManagementMaterial',
    to: 'ManagementMaterialKind',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'kindCode',
  },
  {
    name: 'materialOfItem',
    label: '研发管理材料归评审项',
    from: 'ManagementMaterial',
    to: 'ReviewItem',
    cardinality: 'MANY_TO_ONE',
    required: false,
    note: '意见汇总、签字件',
  },
  {
    name: 'materialOfMonthlyCheck',
    label: '研发管理材料归月报检查',
    from: 'ManagementMaterial',
    to: 'MonthlyCheck',
    cardinality: 'MANY_TO_ONE',
    required: false,
    note: '月报通报',
  },
];

export interface VersionRef {
  kindCode: string;
  versionNo: number;
  uploadedAt: string;
}

/** 任意时刻的文档基线：每类取上传时间不晚于该时刻的最新版本；基线是推算值，不存储 */
export function documentBaselineAt(
  versions: readonly VersionRef[],
  at: string,
): Map<string, VersionRef> {
  const t = Date.parse(at);
  const out = new Map<string, VersionRef>();
  for (const v of versions) {
    if (Date.parse(v.uploadedAt) > t) continue;
    const cur = out.get(v.kindCode);
    if (!cur || v.versionNo > cur.versionNo) out.set(v.kindCode, v);
  }
  return out;
}

/** 该环节应交、基线里还没有版本的文档类别（材料收集的齐缺提示） */
export function missingDueDocuments(
  kinds: readonly { kindCode: string; dueStageCodes: readonly string[] }[],
  stageCode: string,
  baseline: ReadonlyMap<string, VersionRef>,
): string[] {
  return kinds
    .filter((k) => k.dueStageCodes.includes(stageCode) && !baseline.has(k.kindCode))
    .map((k) => k.kindCode);
}

/** 版本只增：同一项目同一类别的版本号不重复，且上传越晚版本号越大 */
export function checkVersionsAppendOnly(
  versions: readonly (VersionRef & { ownerId: string })[],
): { invariant: string; message: string }[] {
  const out: { invariant: string; message: string }[] = [];
  const groups = new Map<string, (VersionRef & { ownerId: string })[]>();
  for (const v of versions) {
    const key = `${v.ownerId}|${v.kindCode}`;
    groups.set(key, [...(groups.get(key) ?? []), v]);
  }
  for (const [key, list] of groups) {
    const sorted = [...list].sort((a, b) => Date.parse(a.uploadedAt) - Date.parse(b.uploadedAt));
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].versionNo <= sorted[i - 1].versionNo) {
        out.push({ invariant: 'versionsAppendOnly', message: `${key} 的版本号没有随上传递增` });
        break;
      }
    }
  }
  return out;
}

export const materialLogic: LogicDef[] = [
  {
    name: 'documentBaseline',
    label: '项目的文档基线',
    kind: 'DERIVED',
    on: ['Project', 'DocumentVersion'],
    docRef: 'DOC-00 §3.9',
    implStatus: 'PLANNED',
    rule: '每类文档取最新版本，合起来是文档整体的有效版本；任意时刻的基线按上传时间推出，每一轮开评时的文档由开评时间推出。',
    implementedBy: { file: FILE, exportName: 'documentBaselineAt' },
  },
  {
    name: 'dueDocumentsMissing',
    label: '该环节应交而未交的文档',
    kind: 'DERIVED',
    on: ['DocumentKind', 'DocumentVersion'],
    docRef: 'DOC-00 §2.2',
    implStatus: 'PLANNED',
    rule: '文档清单里该环节应交、项目文档基线里还没有版本的类别；只提示，不拦截。',
    implementedBy: { file: FILE, exportName: 'missingDueDocuments' },
  },
  {
    name: 'versionsAppendOnly',
    label: '文档与研发管理材料只追加',
    kind: 'INVARIANT',
    on: ['DocumentVersion', 'ManagementMaterial'],
    docRef: 'DOC-00 §5.5 第 10 条',
    implStatus: 'PLANNED',
    rule: '版本只增不改，同一归属同一类别的版本号随上传递增。',
    implementedBy: { file: FILE, exportName: 'checkVersionsAppendOnly' },
  },
];

export interface UploadContext {
  kindKnown: boolean;
  fileAccepted: boolean;
}

export const uploadDocumentVersion: ActionDef<UploadContext> = {
  name: 'uploadDocumentVersion',
  label: '上传文档新版本',
  on: 'DocumentVersion',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §3.9',
  implStatus: 'PLANNED',
  params: {
    projectId: p('项目', ref('Project'), true, 'BIZ_ADMIN'),
    kindCode: p('文档类别', ref('DocumentKind'), true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'kindKnown',
      level: 'BLOCK',
      label: '文档类别在文档清单里',
      implStatus: 'PLANNED',
      holds: (c) => c.kindKnown,
    },
    {
      id: 'fileAccepted',
      level: 'BLOCK',
      label: '文件通过类型与大小检查',
      implStatus: 'PLANNED',
      holds: (c) => c.fileAccepted,
    },
  ],
  effects: ['文件存入文件系统，新增一个版本，版本号加一', '项目的文档基线随之更新'],
  audit: '记录上传人、时间、项目、类别与版本号',
};

export interface UploadMaterialContext {
  kindRequiredByOwner: boolean;
  fileAccepted: boolean;
}

export const uploadManagementMaterial: ActionDef<UploadMaterialContext> = {
  name: 'uploadManagementMaterial',
  label: '上传研发管理材料',
  on: 'ManagementMaterial',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §3.9',
  implStatus: 'PLANNED',
  params: {
    ownerId: p('评审项或月报检查', str, true, 'BIZ_ADMIN'),
    kindCode: p('材料类别', ref('ManagementMaterialKind'), true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'kindRequired',
      level: 'WARN',
      label: '这类材料是该评审活动所需的类别',
      implStatus: 'PLANNED',
      holds: (c) => c.kindRequiredByOwner,
    },
    {
      id: 'fileAccepted',
      level: 'BLOCK',
      label: '文件通过类型与大小检查',
      implStatus: 'PLANNED',
      holds: (c) => c.fileAccepted,
    },
  ],
  effects: ['文件存入文件系统，新增一个版本', '评审项的「结束」随之重新推出'],
  audit: '记录上传人、时间、归属对象、类别与版本号',
};

export const materialActions = [
  uploadDocumentVersion,
  uploadManagementMaterial,
] as ActionDef<unknown>[];
