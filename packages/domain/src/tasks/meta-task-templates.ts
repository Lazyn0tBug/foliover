import { DomainError } from '../common/errors.ts';
import { textList } from '../common/text-list.ts';
import { taskKindSpec } from './task-kind-spec.ts';
import type { TaskKind } from './task-templates.ts';

/**
 * 元任务模板：定义好的一项工作，例如立项通知、会议室准备、选择专家、评审签字（DOC-02 §4.2）。
 * 元任务模板是约定，以编码为标识，编码建立后不改；只停用、不删除。任务模板按准备、实施、
 * 确认三段（评审与检查）或不分段（其他任务）列出预设的元任务；评审共用一套通用流程，
 * 评审模板默认沿用。创建任务时照预设复制，之后模板的修改与停用只影响新建的任务，
 * 已建任务保存的是复制下来的元任务，不受影响。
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

/** 适用条件：评审时按所选的评审模型与评分模型判断，不满足的元任务在任务里不适用 */
export type MetaTaskCondition = 'FORMAL_MEETING' | 'SIGNED_MATERIAL' | 'RUBRIC_HAS_OBJECTIVE';
/** 完成方式 */
export type CompletionMode = 'PROVIDED' | 'CONFIRMED' | 'SYSTEM';
/** 通知的对象：执行人员中的人 */
export type NotifyRole = Exclude<MetaTaskActor, 'SYSTEM'>;
/** 通知的时机 */
export type NotifyAt = 'START' | 'DONE';

/**
 * 与任务的材料清单的关系：发布清单（办理即发布这个任务的材料清单，只能是业务管理员的元任务）、
 * 按清单提交（完成时检查本项目必需的材料都已提交，只能是项目人员的元任务）；为空即无关。
 */
export type MaterialRole = 'PUBLISH_LIST' | 'SUBMIT_BY_LIST';
export const MATERIAL_ROLES: readonly MaterialRole[] = ['PUBLISH_LIST', 'SUBMIT_BY_LIST'];
export const MATERIAL_ROLE_LABELS: Record<MaterialRole, string> = {
  PUBLISH_LIST: '发布材料清单',
  SUBMIT_BY_LIST: '按材料清单提交',
};

/** 这种执行人员可选的材料清单关系（发布清单只给业务管理员，按清单提交只给项目人员） */
export function materialRolesFor(actor: MetaTaskActor): MaterialRole[] {
  if (actor === 'BIZ_ADMIN') return ['PUBLISH_LIST'];
  if (actor === 'PROJECT_MEMBER') return ['SUBMIT_BY_LIST'];
  return [];
}

/**
 * 校验材料清单的关系：取值已知；发布清单的执行人员是业务管理员，按清单提交的是项目人员。
 * 有这项关系的元任务，完成时不必另填资料说明（清单与项目材料就是提供的资料）。
 */
export function normalizeMaterialRole(value: unknown, actor: MetaTaskActor): MaterialRole | null {
  if (value === undefined || value === null || value === '') return null;
  if (!(MATERIAL_ROLES as readonly unknown[]).includes(value)) {
    throw new DomainError('VALIDATION_ERROR', '材料清单的取值不正确');
  }
  const role = value as MaterialRole;
  if (!materialRolesFor(actor).includes(role)) {
    throw new DomainError(
      'VALIDATION_ERROR',
      role === 'PUBLISH_LIST'
        ? '「发布材料清单」的执行人员须为业务管理员'
        : '「按材料清单提交」的执行人员须为项目人员',
    );
  }
  return role;
}

export const META_TASK_CONDITIONS: readonly MetaTaskCondition[] = [
  'FORMAL_MEETING',
  'SIGNED_MATERIAL',
  'RUBRIC_HAS_OBJECTIVE',
];
export const COMPLETION_MODES: readonly CompletionMode[] = ['PROVIDED', 'CONFIRMED', 'SYSTEM'];
export const NOTIFY_ROLES: readonly NotifyRole[] = ['BIZ_ADMIN', 'PROJECT_MEMBER', 'EXPERT'];
export const NOTIFY_ATS: readonly NotifyAt[] = ['START', 'DONE'];

export const META_TASK_CONDITION_LABELS: Record<MetaTaskCondition, string> = {
  FORMAL_MEETING: '评审模型为正式评审会',
  SIGNED_MATERIAL: '确认依据为签字材料',
  RUBRIC_HAS_OBJECTIVE: '评分模型含客观项',
};
export const COMPLETION_MODE_LABELS: Record<CompletionMode, string> = {
  PROVIDED: '提供资料后完成',
  CONFIRMED: '执行人确认完成',
  SYSTEM: '系统完成',
};
export const NOTIFY_AT_LABELS: Record<NotifyAt, string> = {
  START: '开始时',
  DONE: '完成时',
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
  /** 适用条件；为空即总是适用 */
  condition: MetaTaskCondition | null;
  /** 怎样算完成 */
  completionMode: CompletionMode;
  /** 通知谁；执行人员自己总能看到待办，不必列入 */
  notifyRoles: NotifyRole[];
  /** 何时通知；没有通知对象时为空 */
  notifyAt: NotifyAt | null;
  /** 说明：完成条件与通知的补充 */
  note: string | null;
  /** 与任务的材料清单的关系 */
  materialRole: MaterialRole | null;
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
 * - 提供与引用的资料各最多 10 项，每项 40 字以内；说明 200 字以内；
 * - 适用条件、完成方式、通知对象与时机取已有的值；系统执行的只能由系统完成；
 *   「提供资料后完成」须列出提供的资料；有通知对象才有通知时机，不写时机默认完成时；
 * - 材料清单：发布清单的执行人员是业务管理员，按清单提交的是项目人员。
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

  const provides = textList(take('provides'), '提供的资料', 10, 40);

  const rawCondition = take('condition');
  let condition: MetaTaskCondition | null = null;
  if (rawCondition !== undefined && rawCondition !== null && rawCondition !== '') {
    if (!(META_TASK_CONDITIONS as readonly unknown[]).includes(rawCondition)) {
      invalid('适用条件取值不正确');
    }
    condition = rawCondition as MetaTaskCondition;
  }

  const rawMode = take('completionMode');
  const completionMode = (
    rawMode === undefined || rawMode === null
      ? actor === 'SYSTEM'
        ? 'SYSTEM'
        : provides.length > 0
          ? 'PROVIDED'
          : 'CONFIRMED'
      : rawMode
  ) as CompletionMode;
  if (!(COMPLETION_MODES as readonly unknown[]).includes(completionMode)) {
    invalid('完成方式取值不正确');
  }
  if (actor === 'SYSTEM' && completionMode !== 'SYSTEM') invalid('系统执行的元任务只能由系统完成');
  if (completionMode === 'PROVIDED' && provides.length === 0) {
    invalid('「提供资料后完成」须列出提供的资料');
  }

  const rawRoles = take('notifyRoles');
  const notifyRoles: NotifyRole[] = [];
  if (rawRoles !== undefined && rawRoles !== null) {
    if (!Array.isArray(rawRoles)) invalid('通知对象必须为列表');
    for (const r of rawRoles) {
      if (!(NOTIFY_ROLES as readonly unknown[]).includes(r)) {
        invalid('通知对象只能是业务管理员、项目人员或专家');
      }
      if (!notifyRoles.includes(r as NotifyRole)) notifyRoles.push(r as NotifyRole);
    }
  }
  const rawAt = take('notifyAt');
  let notifyAt: NotifyAt | null = null;
  if (notifyRoles.length > 0) {
    notifyAt = (rawAt === undefined || rawAt === null || rawAt === '' ? 'DONE' : rawAt) as NotifyAt;
    if (!(NOTIFY_ATS as readonly unknown[]).includes(notifyAt)) invalid('通知时机取值不正确');
  }

  const rawActive = take('isActive');
  return {
    code,
    name,
    actor: actor as MetaTaskActor,
    provides,
    cites: textList(take('cites'), '引用的资料', 10, 40),
    condition,
    completionMode,
    notifyRoles: sortRoles(notifyRoles),
    notifyAt,
    note: optionalText(take('note'), '说明', 200),
    materialRole: normalizeMaterialRole(take('materialRole'), actor as MetaTaskActor),
    sortOrder,
    isActive: rawActive === undefined ? true : rawActive === true,
  };
}

const sortRoles = (roles: NotifyRole[]) =>
  [...roles].sort((a, b) => NOTIFY_ROLES.indexOf(a) - NOTIFY_ROLES.indexOf(b));

/** 评审的事实：判断适用条件用；未定的项为 undefined */
export interface ReviewFacts {
  reviewMode?: 'EXPERT_GROUP' | 'FORMAL_MEETING';
  confirmBasis?: 'SIGNED_MATERIAL' | 'SCORE_RESULT';
  rubricHasObjective?: boolean;
}

/**
 * 元任务在某个评审中是否适用：没有条件即适用；条件所依据的评审模型或评分模型
 * 还没有选定时为 null（待定），选定后按事实判断。
 */
export function metaTaskApplies(
  condition: MetaTaskCondition | null,
  facts: ReviewFacts,
): boolean | null {
  switch (condition) {
    case null:
      return true;
    case 'FORMAL_MEETING':
      return facts.reviewMode === undefined ? null : facts.reviewMode === 'FORMAL_MEETING';
    case 'SIGNED_MATERIAL':
      return facts.confirmBasis === undefined ? null : facts.confirmBasis === 'SIGNED_MATERIAL';
    case 'RUBRIC_HAS_OBJECTIVE':
      return facts.rubricHasObjective === undefined ? null : facts.rubricHasObjective;
  }
}

/** 有通用流程的任务种类：评审 */
export type CommonFlowKind = 'REVIEW';
export const COMMON_FLOW_KINDS: readonly CommonFlowKind[] = ['REVIEW'];

/** 一类任务共用的预设元任务；评审模板默认沿用 */
export interface CommonFlow {
  taskKind: CommonFlowKind;
  presetMetaTasks: PresetMetaTask[];
  updatedAt: string;
}

/** 模板实际的预设元任务：沿用通用流程的取通用流程，否则取自身。 */
export function effectivePresetMetaTasks(
  template: { taskKind: TaskKind; usesCommonFlow: boolean; presetMetaTasks: PresetMetaTask[] },
  flows: readonly CommonFlow[],
): PresetMetaTask[] {
  if (!template.usesCommonFlow) return template.presetMetaTasks;
  return flows.find((f) => f.taskKind === template.taskKind)?.presetMetaTasks ?? [];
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
  if (taskKindSpec(taskKind).isContainer) {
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
