/**
 * 材料的推出值与不变量（DOC-02 §7）：齐缺、项目材料基线、版本只增不改。
 * 提供、清理、发布与维护清单的动作在研发管理的动作里（DOC-02 §8.1、§8.2）。
 */
import type { LogicDef } from '../kernel.ts';
import { at } from '../define.ts';

const FILE = 'packages/ontology/src/materials/model.ts';

export interface VersionRef {
  /** 同一份资料 */
  key: string;
  versionNo: number;
  uploadedAt: string;
}

/** 清单中必需、尚无材料的条目 */
export function missingMaterials(
  entries: readonly { id: string; name: string; required: boolean }[],
  submittedEntryIds: ReadonlySet<string>,
): string[] {
  return entries.filter((e) => e.required && !submittedEntryIds.has(e.id)).map((e) => e.name);
}

/** 版本只增：同一个键内按上传时间排列，版本号严格递增；返回违反的键 */
export function checkVersionsAppendOnly(versions: readonly VersionRef[]): string[] {
  const byKey = new Map<string, VersionRef[]>();
  for (const v of versions) byKey.set(v.key, [...(byKey.get(v.key) ?? []), v]);
  const bad: string[] = [];
  for (const [key, list] of byKey) {
    const sorted = [...list].sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt));
    if (sorted.some((v, i) => i > 0 && v.versionNo <= sorted[i - 1].versionNo)) bad.push(key);
  }
  return bad;
}

export const materialLogic: LogicDef[] = [
  {
    name: 'materialsMissing',
    label: '材料齐缺',
    kind: 'DERIVED',
    on: ['MaterialListEntry', 'Material'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PLANNED',
    rule: '清单中必需的条目，尚无材料的列出；只提示，不拦截。',
    implementedBy: at(FILE, 'missingMaterials'),
  },
  {
    name: 'documentBaseline',
    label: '项目材料基线',
    kind: 'DERIVED',
    on: ['Material', 'MaterialKind'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'IMPLEMENTED',
    rule: '项目每一份资料的最新版本；评审在线下进行，始终以它为准，开评不引用。',
    implementedBy: at('packages/domain/src/materials/materials.ts', 'latestBaseline'),
  },
  {
    name: 'versionsAppendOnly',
    label: '材料与确认登记只增不改',
    kind: 'INVARIANT',
    on: ['Material', 'Confirmation'],
    docRef: 'DOC-02 §7.2 第 6 条',
    implStatus: 'PARTIAL',
    rule: '更新资料新增版本，版本号在同一份内递增；清理删除版本与文件，只在审计中留下记录；更正登记新增一条。',
    implementedBy: at(FILE, 'checkVersionsAppendOnly'),
  },
];
