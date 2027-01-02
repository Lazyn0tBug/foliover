import { DomainError } from '../common/errors.ts';
import type { TaskConfig } from '../common/extensions.ts';
import type { MaterialKind, MaterialSubmitter } from '../materials/material-kinds.ts';
import type { MaterialSet } from '../materials/material-sets.ts';
import {
  effectivePresetMetaTasks,
  type CommonFlow,
  type CompletionMode,
  type MetaTaskActor,
  type MaterialRole,
  type MetaTaskCondition,
  type MetaTaskPhase,
  type MetaTaskTemplate,
  type NotifyAt,
  type NotifyRole,
} from './meta-task-templates.ts';
import { requiresStageParent, taskKindSpec } from './task-kind-spec.ts';
import {
  isFixedTemplate,
  sortTemplateTree,
  type CheckKind,
  type TaskKind,
  type TaskTemplate,
} from './task-templates.ts';

/**
 * 项目集里的任务（DOC-02 §4.2、§8.2）。创建项目集时按当时的任务模板复制出任务树，连同预设元任务
 * 与按默认材料集复制的材料清单；复制后与模板无关。之后业务管理员可以增加、修改、废弃任务。
 *
 * 必要的任务不能废弃，要先改为不必要；任务开始后不能废弃。前置任务没有完成的，任务不能开始。
 * 任务在每个项目上各有一份任务项，完成情况见 progress.ts。
 */

export interface Task {
  id: string;
  projectSetId: string;
  /** 复制来源 */
  templateCode: string;
  /** 上级任务；研发管理为空 */
  parentId: string | null;
  name: string;
  taskKind: TaskKind;
  checkKind: CheckKind | null;
  sortOrder: number;
  isRequired: boolean;
  /** 线下事务任务可选的登记项 */
  confirmOptions: string[];
  /** 种类专属扩展配置（受控 JSON） */
  config?: TaskConfig;
  /** 环节的结束点：这些下级任务 */
  exitTaskIds: string[];
  /** 前置任务：这些任务没有完成，本任务不能开始 */
  predecessorIds: string[];
  reviewModelId: string | null;
  rubricId: string | null;
  /** 开始时间：第一项元任务完成或第一个项目标记完成时；开始后前置任务不能再改，任务不能废弃 */
  startedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MetaTask {
  id: string;
  taskId: string;
  /** 复制来源；临时新增的为空 */
  templateCode: string | null;
  phase: MetaTaskPhase | null;
  sortOrder: number;
  name: string;
  actor: MetaTaskActor;
  provides: string[];
  cites: string[];
  /** 适用条件：只作提示，由业务管理员判断 */
  condition: MetaTaskCondition | null;
  completionMode: CompletionMode;
  notifyRoles: NotifyRole[];
  notifyAt: NotifyAt | null;
  /** 通知项目人员时：负责人或全部成员 */
  notifyMemberScope: NotifyMemberScope;
  /** 通知业务管理员时：指定的人；为空即全部业务管理员 */
  notifyAdminIds: string[];
  note: string | null;
  /** 与任务的材料清单的关系：发布清单、按清单提交 */
  materialRole: MaterialRole | null;
  /** 必要的元任务不能删除，要先改为不必要；只为防止误删，不影响完成 */
  isRequired: boolean;
}

export type NotifyMemberScope = 'OWNER' | 'ALL';

export type MaterialListStatus = 'EDITING' | 'PUBLISHED';

export interface MaterialListEntry {
  materialKindCode: string;
  submitter: MaterialSubmitter;
  required: boolean;
  note: string | null;
}

export interface MaterialList {
  id: string;
  taskId: string;
  /** 复制来源的材料集 */
  sourceSetCode: string | null;
  status: MaterialListStatus;
  /** 发布的时间；编辑中为空 */
  publishedAt: string | null;
  entries: MaterialListEntry[];
}

export type NewTask = Omit<Task, 'startedAt' | 'createdAt' | 'updatedAt'>;

/** 复制出来、待写入的任务、元任务与材料清单 */
export interface TaskTreePlan {
  tasks: NewTask[];
  metaTasks: MetaTask[];
  materialLists: MaterialList[];
}

/** 复制任务时用到的模板与目录 */
export interface TaskCatalog {
  templates: readonly TaskTemplate[];
  flows: readonly CommonFlow[];
  metaTemplates: readonly MetaTaskTemplate[];
  materialSets: readonly MaterialSet[];
  materialKinds: readonly MaterialKind[];
}

function invalid(message: string): never {
  throw new DomainError('VALIDATION_ERROR', message);
}

/** 启用、上级也都启用的模板，按上下级排好 */
export function activeTemplateTree(templates: readonly TaskTemplate[]): TaskTemplate[] {
  const byCode = new Map(templates.map((t) => [t.code, t]));
  const usable = (t: TaskTemplate): boolean => {
    const seen = new Set<string>();
    let cur: TaskTemplate | undefined = t;
    while (cur) {
      if (!cur.isActive || seen.has(cur.code)) return false;
      seen.add(cur.code);
      if (!cur.parentCode) return cur.taskKind === 'MANAGEMENT';
      cur = byCode.get(cur.parentCode);
    }
    return false;
  };
  return sortTemplateTree(templates.filter(usable));
}

/** 按一个模板复制出任务本身与它的元任务、材料清单；上级、前置与结束点由调用方填写。 */
function copyOne(
  t: TaskTemplate,
  catalog: TaskCatalog,
  projectSetId: string,
  newId: () => string,
): { task: NewTask; metaTasks: MetaTask[]; materialList: MaterialList | null } {
  const id = newId();
  const spec = taskKindSpec(t.taskKind);
  const task: NewTask = {
    id,
    projectSetId,
    templateCode: t.code,
    parentId: null,
    name: t.name,
    taskKind: t.taskKind,
    checkKind: t.checkKind,
    sortOrder: t.sortOrder,
    isRequired: t.isRequired,
    confirmOptions: spec.supportsConfirmOptions ? [...t.confirmOptions] : [],
    config: t.config ? { ...t.config } : {},
    exitTaskIds: [],
    predecessorIds: [],
    reviewModelId: spec.supportsRubric ? t.defaultReviewModelId : null,
    rubricId: spec.supportsRubric ? t.defaultRubricId : null,
  };
  const metaByCode = new Map(catalog.metaTemplates.map((m) => [m.code, m]));
  const metaTasks: MetaTask[] = [];
  for (const p of effectivePresetMetaTasks(t, catalog.flows)) {
    const m = metaByCode.get(p.metaTaskCode);
    if (!m || !m.isActive) continue;
    metaTasks.push({
      id: newId(),
      taskId: id,
      templateCode: m.code,
      phase: p.phase,
      sortOrder: p.sortOrder,
      name: m.name,
      actor: m.actor,
      provides: [...m.provides],
      cites: [...m.cites],
      condition: m.condition,
      completionMode: m.completionMode,
      notifyRoles: [...m.notifyRoles],
      notifyAt: m.notifyAt,
      notifyMemberScope: 'ALL',
      notifyAdminIds: [],
      note: m.note,
      materialRole: m.materialRole,
      isRequired: false,
    });
  }
  const set = t.defaultMaterialSetCode
    ? catalog.materialSets.find((s) => s.code === t.defaultMaterialSetCode && s.isActive)
    : undefined;
  const kinds = new Map(catalog.materialKinds.map((k) => [k.code, k]));
  const materialList: MaterialList | null = set
    ? {
        id: newId(),
        taskId: id,
        sourceSetCode: set.code,
        status: 'EDITING',
        publishedAt: null,
        entries: set.entries
          .filter((e) => kinds.has(e.materialKindCode))
          .map((e) => ({
            materialKindCode: e.materialKindCode,
            submitter: kinds.get(e.materialKindCode)!.defaultSubmitter,
            required: e.required,
            note: e.note,
          })),
      }
    : null;
  return { task, metaTasks, materialList };
}

/**
 * 创建项目集时复制任务树：启用的模板（上级也都启用）各复制一个任务，连同启用的预设元任务
 * （沿用通用流程的取通用流程）与按启用的默认材料集复制的材料清单；前置任务与结束点换成复制出的任务。
 */
export function planTaskTree(
  catalog: TaskCatalog,
  projectSetId: string,
  newId: () => string,
): TaskTreePlan {
  const templates = activeTemplateTree(catalog.templates);
  const plan: TaskTreePlan = { tasks: [], metaTasks: [], materialLists: [] };
  const idByCode = new Map<string, string>();
  for (const t of templates) {
    const one = copyOne(t, catalog, projectSetId, newId);
    idByCode.set(t.code, one.task.id);
    plan.tasks.push(one.task);
    plan.metaTasks.push(...one.metaTasks);
    if (one.materialList) plan.materialLists.push(one.materialList);
  }
  const byCode = new Map(templates.map((t) => [t.code, t]));
  for (const task of plan.tasks) {
    const t = byCode.get(task.templateCode)!;
    task.parentId = t.parentCode ? (idByCode.get(t.parentCode) ?? null) : null;
    task.predecessorIds = t.predecessorCodes.flatMap((c) => idByCode.get(c) ?? []);
    if (t.taskKind === 'STAGE')
      task.exitTaskIds = t.exitCodes.flatMap((c) => idByCode.get(c) ?? []);
  }
  return plan;
}

/** 任务与它的全部下级（含自己） */
export function subtreeIds(tasks: readonly Pick<Task, 'id' | 'parentId'>[], rootId: string) {
  const out = new Set<string>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of tasks) {
      if (t.parentId && out.has(t.parentId) && !out.has(t.id)) {
        out.add(t.id);
        grew = true;
      }
    }
  }
  return out;
}

/** 上级链（不含自己） */
function ancestorIds(tasks: readonly Pick<Task, 'id' | 'parentId'>[], id: string) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const out = new Set<string>();
  let cur = byId.get(id)?.parentId ?? null;
  while (cur && !out.has(cur)) {
    out.add(cur);
    cur = byId.get(cur)?.parentId ?? null;
  }
  return out;
}

/**
 * 增加任务（DOC-02 §8.2 addTask）：按一个启用的模板复制出一个任务，连同它的元任务与材料清单；
 * 上级是本项目集里的任务，默认是模板上级复制出的那个任务；前置任务按模板换成本项目集里同模板的任务。
 */
export function planAddedTask(
  catalog: TaskCatalog,
  existing: readonly Task[],
  input: { projectSetId: string; templateCode: string; parentId?: string | null; name?: string },
  newId: () => string,
): TaskTreePlan {
  const t = catalog.templates.find((x) => x.code === input.templateCode);
  if (!t) invalid(`任务模板 ${input.templateCode} 不存在`);
  if (!t.isActive) invalid(`任务模板「${t.name}」已停用`);
  if (isFixedTemplate(t)) invalid('研发管理与五个环节随项目集建立，不能再增加');
  const inSet = existing.filter((x) => x.projectSetId === input.projectSetId);
  let parent: Task | undefined;
  if (input.parentId) {
    parent = inSet.find((x) => x.id === input.parentId);
    if (!parent) invalid('上级任务不在本项目集中');
  } else {
    parent = inSet.find((x) => x.templateCode === t.parentCode);
    if (!parent) invalid('本项目集中找不到这个模板的上级任务，请选择上级任务');
  }
  if (requiresStageParent(t.taskKind, t.checkKind)) {
    const chain = [parent.id, ...ancestorIds(inSet, parent.id)];
    if (!chain.some((id) => inSet.find((x) => x.id === id)?.taskKind === 'STAGE')) {
      invalid(`「${t.name}」必须放在某个环节之下`);
    }
  }
  const one = copyOne(t, catalog, input.projectSetId, newId);
  one.task.parentId = parent.id;
  const name = input.name?.trim();
  if (name !== undefined && name !== '') {
    if (name.length > 60) invalid('任务名称长度必须在 1~60 字符之间');
    one.task.name = name;
  }
  one.task.predecessorIds = inSet
    .filter((x) => t.predecessorCodes.includes(x.templateCode))
    .map((x) => x.id);
  return {
    tasks: [one.task],
    metaTasks: one.metaTasks,
    materialLists: one.materialList ? [one.materialList] : [],
  };
}

export interface TaskEdit {
  name?: unknown;
  sortOrder?: unknown;
  isRequired?: unknown;
  predecessorIds?: unknown;
  reviewModelId?: unknown;
  rubricId?: unknown;
}

export type TaskPatch = Partial<
  Pick<Task, 'name' | 'sortOrder' | 'isRequired' | 'predecessorIds' | 'reviewModelId' | 'rubricId'>
>;

/**
 * 修改任务（DOC-02 §8.2 editTask）：名称、次序、必要性、前置任务，评审另有评审模型与评分模型。
 * 前置任务是本项目集里的别的任务，不是自己的上级或下级，不成环，开始后不能改；
 * 研发管理与环节没有前置任务。评审模型、评分模型是否存在由用例层检查。
 */
export function normalizeTaskEdit(task: Task, input: TaskEdit, all: readonly Task[]): TaskPatch {
  const patch: TaskPatch = {};
  if (input.name !== undefined) {
    const name = String(input.name ?? '').trim();
    if (!name || name.length > 60) invalid('任务名称长度必须在 1~60 字符之间');
    patch.name = name;
  }
  if (input.sortOrder !== undefined) {
    const n = Number(input.sortOrder);
    if (!Number.isInteger(n) || n < 1 || n > 999) invalid('次序须为 1~999 的整数');
    patch.sortOrder = n;
  }
  if (input.isRequired !== undefined) patch.isRequired = input.isRequired === true;
  if (input.predecessorIds !== undefined) {
    if (!Array.isArray(input.predecessorIds)) invalid('前置任务必须为列表');
    const ids = [...new Set(input.predecessorIds.map((x) => String(x)))];
    if (ids.length > 10) invalid('前置任务最多 10 项');
    if (task.startedAt) invalid('任务已经开始，前置任务不能再改');
    if (ids.length > 0 && taskKindSpec(task.taskKind).isContainer) {
      invalid('研发管理与环节没有前置任务');
    }
    const inSet = all.filter((x) => x.projectSetId === task.projectSetId);
    const below = subtreeIds(inSet, task.id);
    const above = ancestorIds(inSet, task.id);
    for (const id of ids) {
      const p = inSet.find((x) => x.id === id);
      if (!p) invalid('前置任务不在本项目集中');
      if (id === task.id) invalid('前置任务不能是自己');
      if (taskKindSpec(p.taskKind).isContainer) {
        invalid('研发管理与环节不能作为前置任务');
      }
      if (below.has(id) || above.has(id)) {
        invalid(`「${p.name}」是本任务的上级或下级，不能作为前置任务`);
      }
    }
    const preds = new Map(inSet.map((x) => [x.id, x.predecessorIds]));
    preds.set(task.id, ids);
    const seen = new Set<string>();
    const stack = [...ids];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (id === task.id) invalid('前置任务不能成环');
      if (seen.has(id)) continue;
      seen.add(id);
      stack.push(...(preds.get(id) ?? []));
    }
    patch.predecessorIds = ids;
  }
  if (input.reviewModelId !== undefined || input.rubricId !== undefined) {
    if (!taskKindSpec(task.taskKind).supportsRubric) invalid('只有评审任务有评审模型与评分模型');
    const opt = (v: unknown) => (v === null || v === '' ? null : String(v));
    if (input.reviewModelId !== undefined) patch.reviewModelId = opt(input.reviewModelId);
    if (input.rubricId !== undefined) patch.rubricId = opt(input.rubricId);
  }
  return patch;
}

/**
 * 废弃任务（DOC-02 §8.2 discardTask）前的检查：任务与它的下级都不是必要的、都还没有开始，
 * 也不是子树以外的任务的前置任务或结束点。返回要删除的任务（含下级）。
 */
export function assertDiscardable(task: Task, all: readonly Task[]): Set<string> {
  const inSet = all.filter((x) => x.projectSetId === task.projectSetId);
  const ids = subtreeIds(inSet, task.id);
  const doomed = inSet.filter((x) => ids.has(x.id));
  const required = doomed.filter((x) => x.isRequired);
  if (required.length > 0) {
    invalid(
      `必要的任务不能废弃，请先改为不必要：${required.map((x) => `「${x.name}」`).join('、')}`,
    );
  }
  const started = doomed.filter((x) => x.startedAt);
  if (started.length > 0) {
    invalid(`任务已经开始，不能废弃：${started.map((x) => `「${x.name}」`).join('、')}`);
  }
  const dependents = inSet.filter(
    (x) =>
      !ids.has(x.id) &&
      (x.predecessorIds.some((p) => ids.has(p)) || x.exitTaskIds.some((p) => ids.has(p))),
  );
  if (dependents.length > 0) {
    invalid(
      `以下任务以它为前置任务或结束点，请先去掉：${dependents.map((x) => `「${x.name}」`).join('、')}`,
    );
  }
  return ids;
}

/** 按上下级与次序排好：先上级后下级，同级按次序、名称 */
export function sortTaskTree<T extends Pick<Task, 'id' | 'parentId' | 'sortOrder' | 'name'>>(
  tasks: readonly T[],
): T[] {
  const ids = new Set(tasks.map((t) => t.id));
  const children = new Map<string | null, T[]>();
  for (const t of tasks) {
    const key = t.parentId && ids.has(t.parentId) ? t.parentId : null;
    const list = children.get(key) ?? [];
    list.push(t);
    children.set(key, list);
  }
  for (const list of children.values()) {
    list.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh'));
  }
  const out: T[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null) => {
    for (const t of children.get(parent) ?? []) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      out.push(t);
      walk(t.id);
    }
  };
  walk(null);
  return out;
}
