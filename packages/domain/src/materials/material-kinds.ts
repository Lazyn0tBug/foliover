import { DomainError } from '../common/errors.ts';
import { textList } from '../common/text-list.ts';
import { STAGES, type StageCode } from '../research/stages.ts';
import { META_TASK_CONDITIONS, type MetaTaskCondition } from '../tasks/meta-task-templates.ts';
import type { TaskKind } from '../tasks/task-templates.ts';

/**
 * 材料名录：要求提交的各种材料（DOC-02 §4.5），例如系统设计文档、测试报告、签字材料。
 * 材料天然归属项目；提交的资料按材料归类，不与某个任务绑死；标签用于归类与查找，
 * 例如需求规格说明书标为「系统设计」。评审要哪些材料由材料清单给出。名录是共享目录，引用、不复制；
 * 以编码为标识，编码建立后不改；只停用、不删除。
 *
 * - 默认提交方提示材料由谁提供；
 * - 适用建议（环节、任务种类）只是建议，挑选材料时用来提示，不拦截；
 * - 适用条件与元任务的同一套，例如签字材料只在确认依据为签字材料时要求。
 */
export type MaterialSubmitter = 'PROJECT_MEMBER' | 'BIZ_ADMIN';
export const MATERIAL_SUBMITTERS: readonly MaterialSubmitter[] = ['PROJECT_MEMBER', 'BIZ_ADMIN'];
export const MATERIAL_SUBMITTER_LABELS: Record<MaterialSubmitter, string> = {
  PROJECT_MEMBER: '项目人员',
  BIZ_ADMIN: '业务管理员',
};

/** 适用建议里可选的任务种类：研发管理与环节是任务层次的结构，不要求材料 */
export const MATERIAL_TASK_KINDS: readonly TaskKind[] = [
  'GENERAL',
  'REVIEW',
  'CHECK',
  'CONFIRM',
  'CAPABILITY_INTAKE',
];

export interface MaterialKind {
  code: string;
  name: string;
  /** 标签，提交的资料按标签归类与取用 */
  tags: string[];
  defaultSubmitter: MaterialSubmitter;
  /** 适用建议：环节；空为不限 */
  suggestedStages: StageCode[];
  /** 适用建议：任务种类；空为不限 */
  suggestedTaskKinds: TaskKind[];
  /** 适用条件；空为总是适用 */
  condition: MetaTaskCondition | null;
  note: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type MaterialKindFields = Omit<MaterialKind, 'code' | 'createdAt' | 'updatedAt'>;

export type MaterialKindInput = Partial<Record<keyof MaterialKindFields | 'code', unknown>>;

function invalid(message: string): never {
  throw new DomainError('VALIDATION_ERROR', message);
}

function subsetOf<T extends string>(value: unknown, allowed: readonly T[], label: string): T[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) invalid(`${label}必须为列表`);
  const out: T[] = [];
  for (const v of value) {
    if (!(allowed as readonly unknown[]).includes(v)) invalid(`${label}取值不正确`);
    if (!out.includes(v as T)) out.push(v as T);
  }
  // 按固定的先后排好，便于比较与显示
  return allowed.filter((a) => out.includes(a));
}

/**
 * 校验并规整材料种类（DOC-02 §8.1 editMaterialKinds）。修改时以原有内容为底，只覆盖提交了的项。
 * - 编码 2~40 位大写字母、数字或下划线，不重复，建立后不改；名称 1~40 字，不重名；
 * - 标签最多 10 个，每个 20 字以内；说明 200 字以内；次序 1~999，不写时排在最后；
 * - 默认提交方默认项目人员；适用建议取五个环节与研发管理、环节之外的任务种类；适用条件取已有的值。
 */
export function normalizeMaterialKind(
  input: MaterialKindInput,
  all: readonly MaterialKind[],
  current?: MaterialKind,
): { code: string } & MaterialKindFields {
  const has = (key: keyof MaterialKindInput) => input[key] !== undefined;
  const take = (key: keyof MaterialKindFields): unknown => (has(key) ? input[key] : current?.[key]);

  let code: string;
  if (current) {
    if (has('code') && String(input.code).trim().toUpperCase() !== current.code) {
      invalid('材料的编码建立后不能修改');
    }
    code = current.code;
  } else {
    code = String(input.code ?? '')
      .trim()
      .toUpperCase();
    if (!/^[A-Z0-9_]{2,40}$/.test(code)) {
      invalid(`材料编码 "${String(input.code ?? '')}" 仅支持 2~40 位大写字母、数字或下划线`);
    }
    if (all.some((k) => k.code === code)) invalid(`材料编码 ${code} 已存在`);
  }

  const name = String(take('name') ?? '').trim();
  if (!name || name.length > 40) invalid('材料名称长度必须在 1~40 字符之间');
  if (all.some((k) => k.code !== code && k.name === name)) invalid(`名录里已有「${name}」`);

  const rawSubmitter = take('defaultSubmitter');
  const defaultSubmitter = (
    rawSubmitter === undefined || rawSubmitter === null || rawSubmitter === ''
      ? 'PROJECT_MEMBER'
      : rawSubmitter
  ) as MaterialSubmitter;
  if (!MATERIAL_SUBMITTERS.includes(defaultSubmitter)) {
    invalid('默认提交方须为项目人员或业务管理员');
  }

  const rawCondition = take('condition');
  let condition: MetaTaskCondition | null = null;
  if (rawCondition !== undefined && rawCondition !== null && rawCondition !== '') {
    if (!(META_TASK_CONDITIONS as readonly unknown[]).includes(rawCondition)) {
      invalid('适用条件取值不正确');
    }
    condition = rawCondition as MetaTaskCondition;
  }

  const rawNote = take('note');
  const note = rawNote === undefined || rawNote === null ? null : String(rawNote).trim() || null;
  if (note && note.length > 200) invalid('说明不超过 200 字');

  const rawSort = take('sortOrder');
  const sortOrder =
    rawSort === undefined ? Math.max(0, ...all.map((k) => k.sortOrder)) + 1 : Number(rawSort);
  if (!Number.isInteger(sortOrder) || sortOrder < 1 || sortOrder > 999) {
    invalid('次序须为 1~999 的整数');
  }

  const rawActive = take('isActive');
  return {
    code,
    name,
    tags: textList(take('tags'), '标签', 10, 20),
    defaultSubmitter,
    suggestedStages: subsetOf(
      take('suggestedStages'),
      STAGES.map((s) => s.stageCode),
      '适用环节',
    ),
    suggestedTaskKinds: subsetOf(take('suggestedTaskKinds'), MATERIAL_TASK_KINDS, '适用任务种类'),
    condition,
    note,
    sortOrder,
    isActive: rawActive === undefined ? true : rawActive === true,
  };
}

/** 材料种类是否在建议的范围内：没有建议即不限。只作提示。 */
export function materialKindSuggestedFor(
  kind: Pick<MaterialKind, 'suggestedStages' | 'suggestedTaskKinds'>,
  where: { stage: StageCode | null; taskKind: TaskKind },
): boolean {
  const stageOk =
    kind.suggestedStages.length === 0 ||
    (where.stage !== null && kind.suggestedStages.includes(where.stage));
  const kindOk =
    kind.suggestedTaskKinds.length === 0 || kind.suggestedTaskKinds.includes(where.taskKind);
  return stageOk && kindOk;
}
