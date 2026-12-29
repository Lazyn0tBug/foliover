import { DomainError } from '../common/errors.ts';
import type { MaterialKind } from './material-kinds.ts';

/**
 * 材料集：一组要求提交的材料（DOC-02 §4.5），例如系统设计评审材料集、初验测试材料集。
 * 材料集是模板：随迁移写入预设，业务管理员可以修改、新增、停用；任务模板选一个默认材料集，
 * 几个任务可以共用同一个，例如立项的几个任务共用立项材料集。创建项目集时，任务按默认材料集
 * 复制出自己的材料清单，之后在项目集里按批次调整、发布，与材料集无关。
 *
 * 材料集只引用名录里的材料，可以改「必需」与说明；提交的份数不限，分册与新旧版本可以并存。
 */
export interface MaterialSetEntry {
  materialKindCode: string;
  /** 必需的用于齐缺提示 */
  required: boolean;
  note: string | null;
}

export interface MaterialSet {
  code: string;
  name: string;
  description: string | null;
  /** 次序即列表的次序 */
  entries: MaterialSetEntry[];
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type MaterialSetFields = Omit<MaterialSet, 'code' | 'createdAt' | 'updatedAt'>;

export type MaterialSetInput = Partial<Record<keyof MaterialSetFields | 'code', unknown>>;

/** 一个材料集最多的条目数 */
export const MAX_MATERIAL_SET_ENTRIES = 50;

function invalid(message: string): never {
  throw new DomainError('VALIDATION_ERROR', message);
}

/**
 * 校验并规整材料集（DOC-02 §8.1 editMaterialSet）。修改时以原有内容为底，只覆盖提交了的项。
 * - 编码 2~40 位大写字母、数字或下划线，不重复，建立后不改；名称 1~40 字，不重名；说明 200 字以内；
 * - 条目最多 50 项，每项指向名录里的材料；停用的材料不能新加，原来就在集里的可以保留；
 *   必需默认是；条目说明 200 字以内。同一种材料可以出现多次，用说明区分。
 */
export function normalizeMaterialSet(
  input: MaterialSetInput,
  all: readonly MaterialSet[],
  kinds: readonly MaterialKind[],
  current?: MaterialSet,
): { code: string } & MaterialSetFields {
  const has = (key: keyof MaterialSetInput) => input[key] !== undefined;
  const take = (key: keyof MaterialSetFields): unknown => (has(key) ? input[key] : current?.[key]);

  let code: string;
  if (current) {
    if (has('code') && String(input.code).trim().toUpperCase() !== current.code) {
      invalid('材料集的编码建立后不能修改');
    }
    code = current.code;
  } else {
    code = String(input.code ?? '')
      .trim()
      .toUpperCase();
    if (!/^[A-Z0-9_]{2,40}$/.test(code)) {
      invalid(`材料集编码 "${String(input.code ?? '')}" 仅支持 2~40 位大写字母、数字或下划线`);
    }
    if (all.some((s) => s.code === code)) invalid(`材料集编码 ${code} 已存在`);
  }

  const name = String(take('name') ?? '').trim();
  if (!name || name.length > 40) invalid('材料集名称长度必须在 1~40 字符之间');
  if (all.some((s) => s.code !== code && s.name === name)) invalid(`已有名为「${name}」的材料集`);

  const rawDesc = take('description');
  const description =
    rawDesc === undefined || rawDesc === null ? null : String(rawDesc).trim() || null;
  if (description && description.length > 200) invalid('材料集说明不超过 200 字');

  const rawEntries = take('entries') ?? [];
  if (!Array.isArray(rawEntries)) invalid('材料集的条目必须为列表');
  if (rawEntries.length > MAX_MATERIAL_SET_ENTRIES) {
    invalid(`材料集最多 ${MAX_MATERIAL_SET_ENTRIES} 项`);
  }
  const byCode = new Map(kinds.map((k) => [k.code, k]));
  const kept = new Set((current?.entries ?? []).map((e) => e.materialKindCode));
  const entries: MaterialSetEntry[] = rawEntries.map((raw: unknown) => {
    if (!raw || typeof raw !== 'object') invalid('材料集的每一项必须为对象');
    const item = raw as Record<string, unknown>;
    const kindCode = String(item.materialKindCode ?? '')
      .trim()
      .toUpperCase();
    const kind = byCode.get(kindCode);
    if (!kind) invalid(`名录里没有材料 ${kindCode || '（空）'}`);
    if (!kind.isActive && !kept.has(kindCode)) invalid(`材料「${kind.name}」已停用，不能再加入`);
    const note =
      item.note === undefined || item.note === null ? null : String(item.note).trim() || null;
    if (note && note.length > 200) invalid(`「${kind.name}」的说明不超过 200 字`);
    return {
      materialKindCode: kindCode,
      required: item.required === undefined ? true : item.required === true,
      note,
    };
  });

  const rawSort = take('sortOrder');
  const sortOrder =
    rawSort === undefined ? Math.max(0, ...all.map((s) => s.sortOrder)) + 1 : Number(rawSort);
  if (!Number.isInteger(sortOrder) || sortOrder < 1 || sortOrder > 999) {
    invalid('次序须为 1~999 的整数');
  }

  const rawActive = take('isActive');
  return {
    code,
    name,
    description,
    entries,
    sortOrder,
    isActive: rawActive === undefined ? true : rawActive === true,
  };
}
