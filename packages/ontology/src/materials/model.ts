/**
 * 材料的推出值与不变量（DOC-02 §7）：齐缺、项目材料基线、版本只增不改。
 * 上传、发布与维护清单的动作在研发管理的动作里（DOC-02 §8.1、§8.2）。
 */
import type { LogicDef } from '../kernel.ts';
import { at } from '../define.ts';

const FILE = 'packages/ontology/src/materials/model.ts';

export interface VersionRef {
  /** 项目与材料；清理过的版本不进入基线 */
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

/** 某一时刻的项目材料基线：每个键取当时最新的版本 */
export function documentBaselineAt(versions: readonly VersionRef[], moment: string): VersionRef[] {
  const best = new Map<string, VersionRef>();
  for (const v of versions) {
    if (v.uploadedAt > moment) continue;
    const cur = best.get(v.key);
    if (!cur || v.versionNo > cur.versionNo) best.set(v.key, v);
  }
  return [...best.values()];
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
    on: ['Material', 'MaterialKind', 'ReviewRound'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PLANNED',
    rule: '项目各材料当时最新、未清理的版本；开评时引用的作为本轮评审依据。',
    implementedBy: at(FILE, 'documentBaselineAt'),
  },
  {
    name: 'versionsAppendOnly',
    label: '材料与确认登记只增不改',
    kind: 'INVARIANT',
    on: ['Material', 'Confirmation'],
    docRef: 'DOC-02 §7.2 第 6 条',
    implStatus: 'PLANNED',
    rule: '更新材料新增版本，版本号在同一项目、同一材料内递增；清理只是不再列出，被开评引用过的版本不删除；更正登记新增一条。',
    implementedBy: at(FILE, 'checkVersionsAppendOnly'),
  },
];
