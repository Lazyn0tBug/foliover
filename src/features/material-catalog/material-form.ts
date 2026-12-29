import {
  MATERIAL_SUBMITTER_LABELS,
  MATERIAL_TASK_KINDS,
  type MaterialSubmitter,
} from '../../../packages/domain/src/materials/material-kinds.ts';
import { STAGES, type StageCode } from '../../../packages/domain/src/research/stages.ts';
import {
  META_TASK_CONDITION_LABELS,
  type MetaTaskCondition,
} from '../../../packages/domain/src/tasks/meta-task-templates.ts';
import {
  TASK_KIND_LABELS,
  type TaskKind,
} from '../../../packages/domain/src/tasks/task-templates.ts';
import type { Body } from '../../api/http.ts';
import type { MaterialKind, MaterialSet, TaskTemplate } from '../../api/templates.ts';

export { MATERIAL_SUBMITTER_LABELS, MATERIAL_TASK_KINDS, META_TASK_CONDITION_LABELS, STAGES };
export { TASK_KIND_LABELS };

/** 标签、取值等以顿号、逗号或换行分开 */
export const splitWords = (text: string): string[] =>
  text
    .split(/[、,，;；\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

/** 列表中的一项上移或下移，越界时不动 */
export function moveItem<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return [...list];
  const next = [...list];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

// ---- 材料名录 ----

export interface MaterialKindDraft {
  code: string;
  name: string;
  tagsText: string;
  defaultSubmitter: MaterialSubmitter;
  suggestedStages: StageCode[];
  suggestedTaskKinds: TaskKind[];
  condition: MetaTaskCondition | '';
  note: string;
  sortOrder: string;
  isActive: boolean;
}

export function emptyKindDraft(nextSort: number): MaterialKindDraft {
  return {
    code: '',
    name: '',
    tagsText: '',
    defaultSubmitter: 'PROJECT_MEMBER',
    suggestedStages: [],
    suggestedTaskKinds: [],
    condition: '',
    note: '',
    sortOrder: String(nextSort),
    isActive: true,
  };
}

export const kindDraftOf = (k: MaterialKind): MaterialKindDraft => ({
  code: k.code,
  name: k.name,
  tagsText: k.tags.join('、'),
  defaultSubmitter: k.defaultSubmitter,
  suggestedStages: [...k.suggestedStages],
  suggestedTaskKinds: [...k.suggestedTaskKinds],
  condition: k.condition ?? '',
  note: k.note ?? '',
  sortOrder: String(k.sortOrder),
  isActive: k.isActive,
});

export function kindBody(d: MaterialKindDraft): Omit<Body<'createMaterialKind'>, 'code'> {
  return {
    name: d.name.trim(),
    tags: splitWords(d.tagsText),
    defaultSubmitter: d.defaultSubmitter,
    suggestedStages: d.suggestedStages,
    suggestedTaskKinds: d.suggestedTaskKinds,
    condition: d.condition || null,
    note: d.note.trim() || null,
    sortOrder: Number(d.sortOrder),
    isActive: d.isActive,
  };
}

/** 多选框的勾选与取消，保持原有次序 */
export function toggle<T>(list: readonly T[], value: T, on: boolean): T[] {
  return on
    ? list.includes(value)
      ? [...list]
      : [...list, value]
    : list.filter((v) => v !== value);
}

const STAGE_NAMES = new Map(STAGES.map((s) => [s.stageCode, s.name]));

/** 适用建议的一句话，例如「初验、终验；评审」；没有建议为「不限」 */
export function suggestionText(
  k: Pick<MaterialKind, 'suggestedStages' | 'suggestedTaskKinds'>,
): string {
  const parts: string[] = [];
  if (k.suggestedStages.length > 0) {
    parts.push(k.suggestedStages.map((s) => STAGE_NAMES.get(s) ?? s).join('、'));
  }
  if (k.suggestedTaskKinds.length > 0) {
    parts.push(k.suggestedTaskKinds.map((t) => TASK_KIND_LABELS[t]).join('、'));
  }
  return parts.join('；') || '不限';
}

/** 每种材料在哪些材料集里 */
export function kindUsage(sets: readonly MaterialSet[]): Map<string, string[]> {
  const usage = new Map<string, string[]>();
  for (const s of sets) {
    for (const e of s.entries) {
      const names = usage.get(e.materialKindCode) ?? [];
      if (!names.includes(s.name)) names.push(s.name);
      usage.set(e.materialKindCode, names);
    }
  }
  return usage;
}

// ---- 材料集 ----

export interface MaterialSetEntryDraft {
  materialKindCode: string;
  required: boolean;
  note: string;
}

export interface MaterialSetDraft {
  code: string;
  name: string;
  description: string;
  entries: MaterialSetEntryDraft[];
  sortOrder: string;
  isActive: boolean;
}

export function emptySetDraft(nextSort: number): MaterialSetDraft {
  return {
    code: '',
    name: '',
    description: '',
    entries: [],
    sortOrder: String(nextSort),
    isActive: true,
  };
}

export const setDraftOf = (s: MaterialSet): MaterialSetDraft => ({
  code: s.code,
  name: s.name,
  description: s.description ?? '',
  entries: s.entries.map((e) => ({
    materialKindCode: e.materialKindCode,
    required: e.required,
    note: e.note ?? '',
  })),
  sortOrder: String(s.sortOrder),
  isActive: s.isActive,
});

export function setBody(d: MaterialSetDraft): Omit<Body<'createMaterialSet'>, 'code'> {
  return {
    name: d.name.trim(),
    description: d.description.trim() || null,
    entries: d.entries.map((e) => ({
      materialKindCode: e.materialKindCode,
      required: e.required,
      note: e.note.trim() || null,
    })),
    sortOrder: Number(d.sortOrder),
    isActive: d.isActive,
  };
}

/** 每个材料集被哪些任务模板选为默认 */
export function setUsage(
  templates: readonly Pick<TaskTemplate, 'name' | 'defaultMaterialSetCode'>[],
): Map<string, string[]> {
  const usage = new Map<string, string[]>();
  for (const t of templates) {
    if (!t.defaultMaterialSetCode) continue;
    usage.set(t.defaultMaterialSetCode, [...(usage.get(t.defaultMaterialSetCode) ?? []), t.name]);
  }
  return usage;
}

/** 材料集的条目，按名录的名称列出；非必需的标「可选」 */
export function entriesText(s: MaterialSet, kindNames: ReadonlyMap<string, string>): string {
  return s.entries
    .map(
      (e) =>
        `${kindNames.get(e.materialKindCode) ?? e.materialKindCode}${e.required ? '' : '（可选）'}`,
    )
    .join('、');
}

export const nextSortOrder = (items: readonly { sortOrder: number }[]) =>
  Math.max(0, ...items.map((i) => i.sortOrder)) + 1;
