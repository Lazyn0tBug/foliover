import { DomainError } from '../common/errors.ts';
import { metaTaskApplies, type ReviewFacts } from '../tasks/meta-task-templates.ts';
import type { MaterialList, MaterialListEntry } from '../tasks/tasks.ts';
import {
  MATERIAL_SUBMITTERS,
  type MaterialKind,
  type MaterialSubmitter,
} from './material-kinds.ts';

/**
 * 任务的材料清单（DOC-02 §4.5、§8.2）：创建项目集时按默认材料集复制，业务管理员在项目集里
 * 调整、发布。发布后项目人员才看到；发布后仍可修改，立即生效。齐缺按项目的最新基线推出：
 * 项目里有这种材料的任何一份即算已交，不论为哪个任务交的；只提示，不拦截评审。
 */

export const MAX_LIST_ENTRIES = 50;

function invalid(message: string): never {
  throw new DomainError('VALIDATION_ERROR', message);
}

/**
 * 校验整体保存的清单条目（editMaterialList）：材料在名录里；新加入的材料须已启用
 * （原有的停用材料可以留着，但发布前要去掉）；提交方为业务管理员或项目人员；说明 200 字以内；
 * 最多 50 项。同一种材料可以出现多次，用说明区分。
 */
export function normalizeMaterialListEntries(
  input: ReadonlyArray<{
    materialKindCode: unknown;
    submitter: unknown;
    required: unknown;
    note?: unknown;
  }>,
  current: readonly MaterialListEntry[],
  kinds: readonly MaterialKind[],
): MaterialListEntry[] {
  if (input.length > MAX_LIST_ENTRIES) invalid(`材料清单最多 ${MAX_LIST_ENTRIES} 项`);
  const byCode = new Map(kinds.map((k) => [k.code, k]));
  const had = new Set(current.map((e) => e.materialKindCode));
  return input.map((e) => {
    const code = String(e.materialKindCode ?? '').trim();
    const kind = byCode.get(code);
    if (!kind) invalid(`材料名录里没有「${code}」`);
    if (!kind.isActive && !had.has(code)) invalid(`「${kind.name}」已停用，不能加入清单`);
    if (!(MATERIAL_SUBMITTERS as readonly unknown[]).includes(e.submitter)) {
      invalid('提交方须为业务管理员或项目人员');
    }
    const note = e.note === undefined || e.note === null ? null : String(e.note).trim() || null;
    if (note && note.length > 200) invalid('清单条目的说明不超过 200 字');
    return {
      materialKindCode: code,
      submitter: e.submitter as MaterialSubmitter,
      required: e.required === true,
      note,
    };
  });
}

/** 发布前的检查：至少一个条目，没有停用的材料 */
export function assertPublishable(list: MaterialList, kinds: readonly MaterialKind[]) {
  if (list.entries.length === 0) invalid('材料清单还没有条目，不能发布');
  const byCode = new Map(kinds.map((k) => [k.code, k]));
  const inactive = list.entries
    .map((e) => byCode.get(e.materialKindCode))
    .filter((k): k is MaterialKind => !k || !k.isActive);
  if (inactive.length > 0) {
    invalid(`清单里有停用的材料：${inactive.map((k) => `「${k.name}」`).join('、')}，请先去掉`);
  }
}

export interface MissingEntry {
  materialKindCode: string;
  name: string;
  submitter: MaterialSubmitter;
  note: string | null;
}

/**
 * 某个项目在一个清单上缺的材料（materialsMissing）：必需的条目，项目里还没有这种材料的任何一份；
 * 材料的适用条件按任务的评审事实判断，确定不适用的不算，还不能判断的照算。
 */
export function missingEntries(
  list: Pick<MaterialList, 'entries'>,
  kinds: readonly MaterialKind[],
  submittedKindCodes: ReadonlySet<string>,
  facts: ReviewFacts,
): MissingEntry[] {
  const byCode = new Map(kinds.map((k) => [k.code, k]));
  const out: MissingEntry[] = [];
  for (const e of list.entries) {
    if (!e.required || submittedKindCodes.has(e.materialKindCode)) continue;
    const kind = byCode.get(e.materialKindCode);
    if (kind && metaTaskApplies(kind.condition, facts) === false) continue;
    out.push({
      materialKindCode: e.materialKindCode,
      name: kind?.name ?? e.materialKindCode,
      submitter: e.submitter,
      note: e.note,
    });
  }
  return out;
}

/**
 * 完成「按材料清单提交」前的检查：清单已发布；提交方为项目人员的必需条目，本项目都已有资料。
 * 提交方为业务管理员的只算进齐缺，不拦项目人员。
 */
export function assertSubmittedByList(
  list: MaterialList | undefined,
  kinds: readonly MaterialKind[],
  submittedKindCodes: ReadonlySet<string>,
  facts: ReviewFacts,
) {
  if (!list || list.status !== 'PUBLISHED') invalid('这个任务的材料清单还没有发布');
  const missing = missingEntries(list, kinds, submittedKindCodes, facts).filter(
    (m) => m.submitter === 'PROJECT_MEMBER',
  );
  if (missing.length > 0) {
    invalid(
      `本项目还缺 ${missing.length} 项必需的材料：${missing.map((m) => `「${m.name}」`).join('、')}`,
    );
  }
}
