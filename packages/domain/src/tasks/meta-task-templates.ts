import { DomainError } from '../common/errors.ts';
import { textList } from '../common/text-list.ts';
import type { TaskKind } from './task-templates.ts';

/**
 * 元任务模板：定义好的一项工作，例如立项通知、会议室准备、选择专家、评审签字（DOC-02 §4.2）。
 * 元任务模板是约定，以编码为标识，编码建立后不改；只停用、不删除。任务模板按准备、实施、
 * 确认三段（评审与检查）或不分段（其他任务）列出预设的元任务；创建任务时照预设复制，
 * 之后的修改只影响新建的任务。
 */

export type MetaTaskActor = 'BIZ_ADMIN' | 'PROJECT_MEMBER' | 'EXPERT' | 'SYSTEM';
export type MetaTaskPhase = 'PREPARE' | 'EXECUTE' | 'CONFIRM';

export const META_TASK_ACTORS: readonly MetaTaskActor[] = [
  'BIZ_ADMIN',
  'PROJECT_MEMBER',
  'EXPERT',
  'SYSTEM',
];
export const META_TASK_PHASES: readonly MetaTaskPhase[] = ['PREPARE', 'EXECUTE', 'CONFIRM'];

export const META_TASK_ACTOR_LABELS: Record<MetaTaskActor, string> = {
  BIZ_ADMIN: '业务管理员',
  PROJECT_MEMBER: '项目人员',
  EXPERT: '专家',
  SYSTEM: '系统',
};
export const META_TASK_PHASE_LABELS: Record<MetaTaskPhase, string> = {
  PREPARE: '准备',
  EXECUTE: '实施',
  CONFIRM: '确认',
};

export interface MetaTaskTemplate {
  code: string;
  name: string;
  /** 执行人员，一位 */
  actor: MetaTaskActor;
  /** 由执行人员提供的资料；业务管理员可以代为提供 */
  provides: string[];
  /** 前面已经提供、直接使用的资料 */
  cites: string[];
  /** 怎样算完成 */
  completion: string | null;
  /** 完成或开始时通知谁 */
  notifies: string | null;
  /** 元任务列表中的次序 */
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type MetaTaskTemplateFields = Omit<MetaTaskTemplate, 'code' | 'createdAt' | 'updatedAt'>;

export type MetaTaskTemplateInput = Partial<Record<keyof MetaTaskTemplateFields | 'code', unknown>>;

/** 任务模板里的一项预设元任务 */
export interface PresetMetaTask {
  metaTaskCode: string;
  /** 评审与检查必填，其他任务为空 */
  phase: MetaTaskPhase | null;
  /** 段内的次序，次序相同的同时进行 */
  sortOrder: number;
}

function invalid(message: string): never {
  throw new DomainError('VALIDATION_ERROR', message);
}

const optionalText = (value: unknown, label: string, maxLen: number): string | null => {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  if (s.length > maxLen) invalid(`${label}不超过 ${maxLen} 字`);
  return s || null;
};

/**
 * 校验并规整元任务模板（DOC-02 §8.1 editMetaTaskTemplate）。修改时以原有内容为底，
 * 只覆盖提交了的项，再按整体校验。
 * - 编码 2~40 位大写字母、数字或下划线，不重复，建立后不改；
 * - 执行人员取业务管理员、项目人员、专家或系统；
 * - 提供与引用的资料各最多 10 项，每项 40 字以内；完成条件 200 字、通知 100 字以内。
 */
export function normalizeMetaTaskTemplate(
  input: MetaTaskTemplateInput,
  all: readonly MetaTaskTemplate[],
  current?: MetaTaskTemplate,
): { code: string } & MetaTaskTemplateFields {
  const has = (key: keyof MetaTaskTemplateInput) => input[key] !== undefined;
  const take = (key: keyof MetaTaskTemplateFields): unknown =>
    has(key) ? input[key] : current?.[key];

  let code: string;
  if (current) {
    if (has('code') && String(input.code).trim().toUpperCase() !== current.code) {
      invalid('元任务的编码建立后不能修改');
    }
    code = current.code;
  } else {
    code = String(input.code ?? '')
      .trim()
      .toUpperCase();
    if (!/^[A-Z0-9_]{2,40}$/.test(code)) {
      invalid(`元任务编码 "${String(input.code ?? '')}" 仅支持 2~40 位大写字母、数字或下划线`);
    }
    if (all.some((m) => m.code === code)) invalid(`元任务编码 ${code} 已存在`);
  }

  const name = String(take('name') ?? '').trim();
  if (!name || name.length > 60) invalid('元任务名称长度必须在 1~60 字符之间');

  const actor = take('actor');
  if (typeof actor !== 'string' || !(META_TASK_ACTORS as readonly string[]).includes(actor)) {
    invalid('执行人员须为业务管理员、项目人员、专家或系统');
  }

  const rawSort = take('sortOrder');
  const sortOrder =
    rawSort === undefined ? Math.max(0, ...all.map((m) => m.sortOrder)) + 1 : Number(rawSort);
  if (!Number.isInteger(sortOrder) || sortOrder < 1 || sortOrder > 999) {
    invalid('次序须为 1~999 的整数');
  }

  const rawActive = take('isActive');
  return {
    code,
    name,
    actor: actor as MetaTaskActor,
    provides: textList(take('provides'), '提供的资料', 10, 40),
    cites: textList(take('cites'), '引用的资料', 10, 40),
    completion: optionalText(take('completion'), '完成条件', 200),
    notifies: optionalText(take('notifies'), '通知', 100),
    sortOrder,
    isActive: rawActive === undefined ? true : rawActive === true,
  };
}

/** 是否按准备、实施、确认三段组织：评审与检查 */
export function isPhasedKind(taskKind: TaskKind): boolean {
  return taskKind === 'REVIEW' || taskKind === 'CHECK';
}

/**
 * 校验并规整任务模板的预设元任务（DOC-02 §4.2 presetMetaTasks）。
 * - 研发管理与环节不直接带元任务；
 * - 元任务须存在，新加入的须启用（已在列表中的停用元任务可以留着，复制任务时跳过）；
 * - 同一个元任务只出现一次，最多 30 项；
 * - 评审与检查的每一项都要写段，其他任务不分段；段内次序 1~99。
 * 结果按段、次序排好。
 */
export function normalizePresetMetaTasks(
  raw: unknown,
  taskKind: TaskKind,
  metaTasks: readonly Pick<MetaTaskTemplate, 'code' | 'name' | 'isActive'>[],
  previous: readonly PresetMetaTask[] = [],
): PresetMetaTask[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) invalid('预设元任务必须为列表');
  if (raw.length === 0) return [];
  if (taskKind === 'MANAGEMENT' || taskKind === 'STAGE') {
    invalid('研发管理与环节不直接带元任务，请放在环节下的任务里');
  }
  if (raw.length > 30) invalid('预设元任务最多 30 项');
  const phased = isPhasedKind(taskKind);
  const byCode = new Map(metaTasks.map((m) => [m.code, m]));
  const kept = new Set(previous.map((p) => p.metaTaskCode));
  const seen = new Set<string>();
  const out: PresetMetaTask[] = [];
  for (const item of raw as Array<Record<string, unknown>>) {
    const code = String(item?.metaTaskCode ?? '')
      .trim()
      .toUpperCase();
    const meta = byCode.get(code);
    if (!meta) invalid(`元任务 ${code || '（空）'} 不存在`);
    if (!meta.isActive && !kept.has(code)) invalid(`元任务「${meta.name}」已停用，不能加入`);
    if (seen.has(code)) invalid(`元任务「${meta.name}」重复`);
    seen.add(code);

    const rawPhase = item?.phase ?? null;
    let phase: MetaTaskPhase | null = null;
    if (phased) {
      if (
        typeof rawPhase !== 'string' ||
        !(META_TASK_PHASES as readonly string[]).includes(rawPhase)
      ) {
        invalid(`评审与检查的元任务「${meta.name}」须选准备、实施或确认`);
      }
      phase = rawPhase as MetaTaskPhase;
    } else if (rawPhase !== null && rawPhase !== '') {
      invalid('只有评审与检查分准备、实施、确认三段');
    }

    const sortOrder = item?.sortOrder === undefined ? 1 : Number(item.sortOrder);
    if (!Number.isInteger(sortOrder) || sortOrder < 1 || sortOrder > 99) {
      invalid('元任务的次序须为 1~99 的整数');
    }
    out.push({ metaTaskCode: code, phase, sortOrder });
  }
  return sortPresetMetaTasks(out);
}

/** 按段（准备、实施、确认）与段内次序排好；不分段的按次序。 */
export function sortPresetMetaTasks<T extends PresetMetaTask>(items: readonly T[]): T[] {
  const phaseIndex = (p: MetaTaskPhase | null) => (p ? META_TASK_PHASES.indexOf(p) : -1);
  return [...items].sort(
    (a, b) =>
      phaseIndex(a.phase) - phaseIndex(b.phase) ||
      a.sortOrder - b.sortOrder ||
      a.metaTaskCode.localeCompare(b.metaTaskCode),
  );
}
