import { DomainError } from '../common/errors.ts';
import { textList } from '../common/text-list.ts';
import { isStageCode, type StageCode } from '../research/stages.ts';
import {
  normalizePresetMetaTasks,
  type MetaTaskTemplate,
  type PresetMetaTask,
} from './meta-task-templates.ts';

/**
 * 任务模板：一种任务的预设，按上下级组成研发管理的任务层次（DOC-02 §4.2）。
 * 研发管理之下是五个环节与月报检查，环节之下是具体的任务。创建项目集时按模板复制任务树，
 * 复制后与模板无关，模板的修改只影响之后新建的项目集。
 *
 * 任务模板以编码为标识，编码建立后不改；只停用、不删除。研发管理与五个环节随迁移写入，
 * 不能新增、停用，也不能改种类与上级。
 */

export type TaskKind =
  | 'MANAGEMENT'
  | 'STAGE'
  | 'GENERAL'
  | 'REVIEW'
  | 'CHECK'
  | 'CONFIRM'
  | 'CAPABILITY_INTAKE';
export type CheckKind = 'MONTHLY' | 'ACCEPTANCE_TEST' | 'OUTCOME';

export const TASK_KINDS: readonly TaskKind[] = [
  'MANAGEMENT',
  'STAGE',
  'GENERAL',
  'REVIEW',
  'CHECK',
  'CONFIRM',
  'CAPABILITY_INTAKE',
];
export const CHECK_KINDS: readonly CheckKind[] = ['MONTHLY', 'ACCEPTANCE_TEST', 'OUTCOME'];

export const TASK_KIND_LABELS: Record<TaskKind, string> = {
  MANAGEMENT: '研发管理',
  STAGE: '环节',
  GENERAL: '一般任务',
  REVIEW: '评审',
  CHECK: '检查',
  CONFIRM: '确认',
  CAPABILITY_INTAKE: '能力入库',
};
export const CHECK_KIND_LABELS: Record<CheckKind, string> = {
  MONTHLY: '月报检查',
  ACCEPTANCE_TEST: '初验测试',
  OUTCOME: '成果检查',
};

/** 研发管理的编码；五个环节的模板编码即环节编码 */
export const MANAGEMENT_TEMPLATE_CODE = 'RD_MANAGEMENT';

export interface TaskTemplate {
  code: string;
  name: string;
  taskKind: TaskKind;
  /** 上级的编码；研发管理为空 */
  parentCode: string | null;
  /** 次序相同的同时进行；只提示，不拦截 */
  sortOrder: number;
  checkKind: CheckKind | null;
  /** 确认任务登记可选的结果 */
  confirmOptions: string[];
  /** 环节的结束点：这些下级任务都完成，环节即完成 */
  exitCodes: string[];
  defaultReviewModelId: string | null;
  defaultRubricId: string | null;
  /** 默认材料集：创建项目集时按它复制出任务的材料清单；研发管理与环节为空 */
  defaultMaterialSetCode: string | null;
  /** 评审进行中可否加入项目（一般只给立项评审） */
  allowLateJoin: boolean;
  /** 评审是否沿用评审通用流程；沿用时 presetMetaTasks 为空 */
  usesCommonFlow: boolean;
  /** 预设的元任务（不沿用通用流程时）：评审与检查分准备、实施、确认三段 */
  presetMetaTasks: PresetMetaTask[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type TaskTemplateFields = Omit<TaskTemplate, 'code' | 'createdAt' | 'updatedAt'>;

export type TaskTemplateInput = Partial<{
  code: unknown;
  name: unknown;
  taskKind: unknown;
  parentCode: unknown;
  sortOrder: unknown;
  checkKind: unknown;
  confirmOptions: unknown;
  exitCodes: unknown;
  defaultReviewModelId: unknown;
  defaultRubricId: unknown;
  defaultMaterialSetCode: unknown;
  allowLateJoin: unknown;
  usesCommonFlow: unknown;
  presetMetaTasks: unknown;
  isActive: unknown;
}>;

function invalid(message: string): never {
  throw new DomainError('VALIDATION_ERROR', message);
}

/** 是否为随迁移写入、结构固定的模板：研发管理与五个环节 */
export function isFixedTemplate(t: Pick<TaskTemplate, 'taskKind'>): boolean {
  return t.taskKind === 'MANAGEMENT' || t.taskKind === 'STAGE';
}

/** 模板所在的环节：自身或最近的上级环节；研发管理与月报检查等不在环节内的为空。 */
export function stageOfTemplate(
  byCode: ReadonlyMap<string, Pick<TaskTemplate, 'code' | 'taskKind' | 'parentCode'>>,
  code: string,
): StageCode | null {
  const seen = new Set<string>();
  let cur = byCode.get(code);
  while (cur && !seen.has(cur.code)) {
    if (cur.taskKind === 'STAGE') return isStageCode(cur.code) ? cur.code : null;
    seen.add(cur.code);
    cur = cur.parentCode ? byCode.get(cur.parentCode) : undefined;
  }
  return null;
}

/** 按上下级与次序排好的列表：先上级后下级，同级按次序、编码。 */
export function sortTemplateTree<T extends Pick<TaskTemplate, 'code' | 'parentCode' | 'sortOrder'>>(
  templates: readonly T[],
): T[] {
  const children = new Map<string | null, T[]>();
  for (const t of templates) {
    const key =
      t.parentCode && templates.some((p) => p.code === t.parentCode) ? t.parentCode : null;
    const list = children.get(key) ?? [];
    list.push(t);
    children.set(key, list);
  }
  for (const list of children.values()) {
    list.sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code));
  }
  const out: T[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null) => {
    for (const t of children.get(parent) ?? []) {
      if (seen.has(t.code)) continue;
      seen.add(t.code);
      out.push(t);
      walk(t.code);
    }
  };
  walk(null);
  return out;
}

const optionalId = (value: unknown): string | null =>
  value === undefined || value === null || value === '' ? null : String(value);

/**
 * 校验并规整任务模板（DOC-02 §8.1 editTaskTemplate）。新建时 base 为空；修改时以原有内容为底，
 * 只覆盖提交了的项，再按整体校验。templates 是现有的全部模板（修改时含本模板的旧内容）。
 * - 编码 2~32 位大写字母、数字或下划线，不重复，建立后不改；
 * - 任务种类、检查种类取已有的值；研发管理与环节随迁移写入，不能新增，也不能改种类与上级、不能停用；
 * - 上级必须存在，且不成环；评审、确认、初验测试与成果检查必须在某个环节之下；
 * - 检查必须写检查种类，其他种类不写；确认必须有登记项；
 * - 结束点只给环节，且只能是该环节的下级；默认评审模型、评分模型与「允许后加入项目」只给评审；
 * - 评审默认沿用评审通用流程，沿用时不另设预设元任务；其余按 normalizePresetMetaTasks 校验，
 *   metaTasks 是现有的全部元任务模板。
 * 评审模型、评分模型是否存在由用例层检查。
 */
export function normalizeTaskTemplate(
  input: TaskTemplateInput,
  templates: readonly TaskTemplate[],
  current?: TaskTemplate,
  metaTasks: readonly Pick<MetaTaskTemplate, 'code' | 'name' | 'isActive'>[] = [],
): { code: string } & TaskTemplateFields {
  const has = (key: keyof TaskTemplateInput) => input[key] !== undefined;
  const take = <K extends keyof TaskTemplateFields>(key: K): unknown =>
    has(key as keyof TaskTemplateInput) ? input[key as keyof TaskTemplateInput] : current?.[key];

  let code: string;
  if (current) {
    if (has('code') && String(input.code).trim().toUpperCase() !== current.code) {
      invalid('任务模板的编码建立后不能修改');
    }
    code = current.code;
  } else {
    code = String(input.code ?? '')
      .trim()
      .toUpperCase();
    if (!/^[A-Z0-9_]{2,32}$/.test(code)) {
      invalid(`任务模板编码 "${String(input.code ?? '')}" 仅支持 2~32 位大写字母、数字或下划线`);
    }
    if (templates.some((t) => t.code === code)) invalid(`任务模板编码 ${code} 已存在`);
  }

  const name = String(take('name') ?? '').trim();
  if (!name || name.length > 60) invalid('任务模板名称长度必须在 1~60 字符之间');

  const rawKind = take('taskKind');
  if (typeof rawKind !== 'string' || !(TASK_KINDS as readonly string[]).includes(rawKind)) {
    invalid('任务种类取值不正确');
  }
  const taskKind = rawKind as TaskKind;
  const parentCode = optionalId(take('parentCode'))?.toUpperCase() ?? null;

  if (current && isFixedTemplate(current)) {
    if (taskKind !== current.taskKind || parentCode !== current.parentCode) {
      invalid(`「${current.name}」的种类与上级固定，不能修改`);
    }
  } else if (isFixedTemplate({ taskKind })) {
    invalid('研发管理与五个环节随系统提供，不能新增，也不能把任务改成这两种');
  }

  const byCode = new Map(templates.map((t) => [t.code, t]));
  if (taskKind !== 'MANAGEMENT') {
    if (!parentCode) invalid('请选择上级任务');
    if (parentCode === code) invalid('上级不能是自己');
    if (!byCode.has(parentCode)) invalid(`上级任务 ${parentCode} 不存在`);
    // 上级链上不能出现自己（修改上级时防止成环）
    const seen = new Set<string>([code]);
    let p = byCode.get(parentCode);
    while (p) {
      if (seen.has(p.code)) invalid('上下级不能成环');
      seen.add(p.code);
      p = p.parentCode ? byCode.get(p.parentCode) : undefined;
    }
  }

  const rawCheck = take('checkKind');
  let checkKind: CheckKind | null = null;
  if (taskKind === 'CHECK') {
    if (typeof rawCheck !== 'string' || !(CHECK_KINDS as readonly string[]).includes(rawCheck)) {
      invalid('检查任务必须选择检查种类');
    }
    checkKind = rawCheck as CheckKind;
  }

  const inStage = parentCode !== null && stageOfTemplate(byCode, parentCode) !== null;
  const needsStage =
    taskKind === 'REVIEW' ||
    taskKind === 'CONFIRM' ||
    (taskKind === 'CHECK' && checkKind !== 'MONTHLY');
  if (needsStage && !inStage) {
    invalid(`${TASK_KIND_LABELS[taskKind]}任务必须放在某个环节之下`);
  }

  const confirmOptions =
    taskKind === 'CONFIRM' ? textList(take('confirmOptions'), '登记项', 10, 20) : [];
  if (taskKind === 'CONFIRM' && confirmOptions.length === 0) {
    invalid('确认任务至少要有一个登记项，例如「已立项、未立项」');
  }

  const exitCodes =
    taskKind === 'STAGE'
      ? textList(take('exitCodes'), '结束点', 20, 32).map((c) => c.toUpperCase())
      : [];
  for (const exit of exitCodes) {
    const t = byCode.get(exit);
    if (!t || t.parentCode !== code || !t.isActive) {
      invalid(`结束点 ${exit} 必须是本环节下启用的任务`);
    }
  }

  const isReview = taskKind === 'REVIEW';
  const defaultReviewModelId = isReview ? optionalId(take('defaultReviewModelId')) : null;
  const defaultRubricId = isReview ? optionalId(take('defaultRubricId')) : null;
  const allowLateJoin = isReview ? take('allowLateJoin') === true : false;
  // 研发管理与环节是任务层次的结构，不要求材料
  const defaultMaterialSetCode = isFixedTemplate({ taskKind })
    ? null
    : (optionalId(take('defaultMaterialSetCode'))?.toUpperCase() ?? null);

  const rawActive = take('isActive');
  const isActive = rawActive === undefined ? true : rawActive === true;
  if (!isActive && isFixedTemplate({ taskKind })) invalid('研发管理与五个环节不能停用');
  if (current && (!isActive || parentCode !== current.parentCode)) {
    // 结束点要一直是本环节下启用的任务：停用或移走之前先从结束点中去掉
    const oldStage = current.parentCode ? byCode.get(current.parentCode) : undefined;
    if (oldStage?.taskKind === 'STAGE' && oldStage.exitCodes.includes(code)) {
      invalid(`「${name}」是「${oldStage.name}」的结束点，请先从结束点中去掉再停用或移动`);
    }
  }

  // 评审默认沿用通用流程；沿用时不另设预设元任务
  const rawCommon = take('usesCommonFlow');
  const usesCommonFlow =
    taskKind === 'REVIEW' && (rawCommon === undefined ? !current : rawCommon === true);
  if (usesCommonFlow && Array.isArray(input.presetMetaTasks) && input.presetMetaTasks.length > 0) {
    invalid('沿用评审通用流程时不另设预设元任务');
  }
  const presetMetaTasks = usesCommonFlow
    ? []
    : normalizePresetMetaTasks(
        take('presetMetaTasks'),
        taskKind,
        metaTasks,
        current?.presetMetaTasks,
      );

  const rawSort = take('sortOrder');
  const sortOrder = rawSort === undefined ? 1 : Number(rawSort);
  if (!Number.isInteger(sortOrder) || sortOrder < 1 || sortOrder > 999) {
    invalid('次序须为 1~999 的整数');
  }

  return {
    code,
    name,
    taskKind,
    parentCode,
    sortOrder,
    checkKind,
    confirmOptions,
    exitCodes,
    defaultReviewModelId,
    defaultRubricId,
    defaultMaterialSetCode,
    allowLateJoin,
    usesCommonFlow,
    presetMetaTasks,
    isActive,
  };
}
