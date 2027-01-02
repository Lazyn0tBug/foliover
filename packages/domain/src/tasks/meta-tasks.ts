import { DomainError } from '../common/errors.ts';
import { textList } from '../common/text-list.ts';
import {
  COMPLETION_MODES,
  META_TASK_ACTORS,
  META_TASK_PHASES,
  NOTIFY_ATS,
  NOTIFY_ROLES,
  normalizeMaterialRole,
  type CompletionMode,
  type MetaTaskActor,
  type MetaTaskPhase,
  type MetaTaskTemplate,
  type NotifyAt,
  type NotifyRole,
} from './meta-task-templates.ts';
import type { MetaTaskProgress } from './progress.ts';
import { isContainerTask } from './progress.ts';
import { taskKindSpec } from './task-kind-spec.ts';
import type { MetaTask, NotifyMemberScope, Task } from './tasks.ts';

/**
 * 任务里的元任务的调整（DOC-02 §8.2 adjustMetaTasks）。元任务只是属性：还没有完成记录的
 * 随时可以增加、修改、删除，任务开始后也可以；有完成记录的不再改。必要的要先改为不必要才能删除。
 * 增加时可以从启用的元任务模板复制，也可以临时写一项。通知的实际范围在这里设定。
 */

export interface MetaTaskInput {
  templateCode?: unknown;
  name?: unknown;
  phase?: unknown;
  sortOrder?: unknown;
  actor?: unknown;
  provides?: unknown;
  completionMode?: unknown;
  notifyRoles?: unknown;
  notifyAt?: unknown;
  notifyMemberScope?: unknown;
  notifyAdminIds?: unknown;
  note?: unknown;
  materialRole?: unknown;
  isRequired?: unknown;
}

export type MetaTaskPatch = Partial<
  Pick<
    MetaTask,
    | 'name'
    | 'phase'
    | 'sortOrder'
    | 'actor'
    | 'provides'
    | 'completionMode'
    | 'notifyRoles'
    | 'notifyAt'
    | 'notifyMemberScope'
    | 'notifyAdminIds'
    | 'note'
    | 'materialRole'
    | 'isRequired'
  >
>;

/** 通知对象里有没有业务管理员、项目人员、专家（前端不直接写角色编码） */
export const notifiesAdmins = (roles: readonly NotifyRole[]) => roles.includes('BIZ_ADMIN');
export const notifiesMembers = (roles: readonly NotifyRole[]) => roles.includes('PROJECT_MEMBER');
export const notifiesExperts = (roles: readonly NotifyRole[]) => roles.includes('EXPERT');

function invalid(message: string): never {
  throw new DomainError('VALIDATION_ERROR', message);
}

/** 评审与检查的元任务分准备、实施、确认三段，其他任务不分段 */
const needsPhase = (task: Pick<Task, 'taskKind'>) => taskKindSpec(task.taskKind).phasedMetaTasks;

/** 以 base 为底，覆盖提交了的项，按整体校验，返回完整的字段。 */
function normalize(task: Task, input: MetaTaskInput, base: MetaTask): MetaTask {
  const has = (k: keyof MetaTaskInput) => input[k] !== undefined;
  const out: MetaTask = { ...base };

  if (has('name')) out.name = String(input.name ?? '').trim();
  if (!out.name || out.name.length > 60) invalid('元任务名称长度必须在 1~60 字符之间');

  if (has('phase')) {
    const p = input.phase === null || input.phase === '' ? null : String(input.phase);
    out.phase = p as MetaTaskPhase | null;
  }
  if (needsPhase(task)) {
    if (!out.phase || !(META_TASK_PHASES as readonly string[]).includes(out.phase)) {
      invalid('评审与检查的元任务须选择准备、实施或确认');
    }
  } else out.phase = null;

  if (has('sortOrder')) out.sortOrder = Number(input.sortOrder);
  if (!Number.isInteger(out.sortOrder) || out.sortOrder < 1 || out.sortOrder > 999) {
    invalid('次序须为 1~999 的整数');
  }

  if (has('actor')) out.actor = String(input.actor) as MetaTaskActor;
  if (!(META_TASK_ACTORS as readonly string[]).includes(out.actor)) {
    invalid('执行人员须为业务管理员、项目人员、专家或系统');
  }

  if (has('provides')) out.provides = textList(input.provides, '提供的资料', 10, 40);

  if (has('completionMode')) out.completionMode = String(input.completionMode) as CompletionMode;
  else if (has('actor') && out.actor === 'SYSTEM') out.completionMode = 'SYSTEM';
  if (!(COMPLETION_MODES as readonly string[]).includes(out.completionMode)) {
    invalid('完成方式取值不正确');
  }
  if (out.actor === 'SYSTEM' && out.completionMode !== 'SYSTEM') {
    invalid('系统执行的元任务只能由系统完成');
  }
  if (out.completionMode === 'PROVIDED' && out.provides.length === 0) {
    invalid('「提供资料后完成」须列出提供的资料');
  }

  // 材料清单：改了执行人员而没有一起改的，与新的执行人员不配时去掉
  if (has('materialRole')) out.materialRole = normalizeMaterialRole(input.materialRole, out.actor);
  else if (out.materialRole) {
    try {
      out.materialRole = normalizeMaterialRole(out.materialRole, out.actor);
    } catch {
      out.materialRole = null;
    }
  }

  if (has('notifyRoles')) {
    if (!Array.isArray(input.notifyRoles)) invalid('通知对象必须为列表');
    const roles: NotifyRole[] = [];
    for (const r of input.notifyRoles) {
      if (!(NOTIFY_ROLES as readonly unknown[]).includes(r)) {
        invalid('通知对象只能是业务管理员、项目人员或专家');
      }
      if (!roles.includes(r as NotifyRole)) roles.push(r as NotifyRole);
    }
    out.notifyRoles = roles.sort((a, b) => NOTIFY_ROLES.indexOf(a) - NOTIFY_ROLES.indexOf(b));
  }
  if (has('notifyAt')) {
    out.notifyAt =
      input.notifyAt === null || input.notifyAt === ''
        ? null
        : (String(input.notifyAt) as NotifyAt);
  }
  if (out.notifyRoles.length === 0) out.notifyAt = null;
  else {
    out.notifyAt ??= 'DONE';
    if (!(NOTIFY_ATS as readonly string[]).includes(out.notifyAt)) invalid('通知时机取值不正确');
  }

  if (has('notifyMemberScope')) {
    const s = String(input.notifyMemberScope);
    if (s !== 'OWNER' && s !== 'ALL') invalid('项目人员的通知范围须为负责人或全部成员');
    out.notifyMemberScope = s as NotifyMemberScope;
  }
  if (has('notifyAdminIds')) {
    if (!Array.isArray(input.notifyAdminIds)) invalid('通知的业务管理员必须为列表');
    const ids = [...new Set(input.notifyAdminIds.map((x) => String(x)).filter(Boolean))];
    if (ids.length > 20) invalid('指定通知的业务管理员最多 20 人');
    out.notifyAdminIds = ids;
  }
  if (!out.notifyRoles.includes('BIZ_ADMIN')) out.notifyAdminIds = [];
  if (!out.notifyRoles.includes('PROJECT_MEMBER')) out.notifyMemberScope = 'ALL';

  if (has('note')) {
    const n = input.note === null ? '' : String(input.note).trim();
    if (n.length > 200) invalid('说明不超过 200 字');
    out.note = n || null;
  }
  if (has('isRequired')) out.isRequired = input.isRequired === true;
  return out;
}

/**
 * 增加元任务：给了模板编码就从启用的元任务模板复制（名称、执行人员、资料、完成方式、通知可再改），
 * 否则临时写一项。研发管理与环节没有元任务。
 */
export function planMetaTask(
  task: Task,
  existing: readonly MetaTask[],
  input: MetaTaskInput,
  templates: readonly MetaTaskTemplate[],
  newId: () => string,
): MetaTask {
  if (isContainerTask(task)) invalid('研发管理与环节没有元任务');
  const mine = existing.filter((m) => m.taskId === task.id);
  const nextOrder = (phase: MetaTaskPhase | null) =>
    Math.max(0, ...mine.filter((m) => m.phase === phase).map((m) => m.sortOrder)) + 1;
  const phase =
    input.phase === undefined || input.phase === null || input.phase === ''
      ? null
      : (String(input.phase) as MetaTaskPhase);
  let base: MetaTask = {
    id: newId(),
    taskId: task.id,
    templateCode: null,
    phase,
    sortOrder: nextOrder(phase),
    name: '',
    actor: 'BIZ_ADMIN',
    provides: [],
    cites: [],
    condition: null,
    completionMode: 'CONFIRMED',
    notifyRoles: [],
    notifyAt: null,
    notifyMemberScope: 'ALL',
    notifyAdminIds: [],
    note: null,
    materialRole: null,
    isRequired: false,
  };
  if (
    input.templateCode !== undefined &&
    input.templateCode !== null &&
    input.templateCode !== ''
  ) {
    const code = String(input.templateCode).toUpperCase();
    const t = templates.find((x) => x.code === code);
    if (!t) invalid(`元任务模板 ${code} 不存在`);
    if (!t.isActive) invalid(`元任务模板「${t.name}」已停用`);
    base = {
      ...base,
      templateCode: t.code,
      name: t.name,
      actor: t.actor,
      provides: [...t.provides],
      cites: [...t.cites],
      condition: t.condition,
      completionMode: t.completionMode,
      notifyRoles: [...t.notifyRoles],
      notifyAt: t.notifyAt,
      note: t.note,
      materialRole: t.materialRole,
    };
  }
  const { templateCode: _ignored, ...rest } = input;
  return normalize(task, rest, base);
}

/** 修改元任务：没有完成记录才能改。返回改动的字段。 */
export function normalizeMetaTaskEdit(
  task: Task,
  meta: MetaTask,
  input: MetaTaskInput,
  progress: readonly MetaTaskProgress[],
): MetaTaskPatch {
  if (input.templateCode !== undefined) invalid('元任务的复制来源不能修改');
  const done = progress.some((p) => p.metaTaskId === meta.id);
  const onlyRequired = Object.keys(input).every((k) => k === 'isRequired');
  if (done && !onlyRequired) invalid(`「${meta.name}」已经有完成记录，不能再改`);
  const next = normalize(task, input, meta);
  const patch: MetaTaskPatch = {};
  const keys: (keyof MetaTaskPatch)[] = [
    'name',
    'phase',
    'sortOrder',
    'actor',
    'provides',
    'completionMode',
    'notifyRoles',
    'notifyAt',
    'notifyMemberScope',
    'notifyAdminIds',
    'note',
    'materialRole',
    'isRequired',
  ];
  for (const k of keys) {
    if (JSON.stringify(next[k]) !== JSON.stringify(meta[k])) {
      (patch as Record<string, unknown>)[k] = next[k];
    }
  }
  return patch;
}

/** 删除元任务：不是必要的，也没有完成记录。 */
export function assertMetaTaskDeletable(meta: MetaTask, progress: readonly MetaTaskProgress[]) {
  if (meta.isRequired) invalid(`必要的元任务不能删除，请先把「${meta.name}」改为不必要`);
  if (progress.some((p) => p.metaTaskId === meta.id)) {
    invalid(`「${meta.name}」已经有完成记录，不能删除`);
  }
}
