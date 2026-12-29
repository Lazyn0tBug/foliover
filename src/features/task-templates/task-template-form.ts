import {
  CHECK_KIND_LABELS,
  TASK_KIND_LABELS,
  isFixedTemplate,
  sortTemplateTree,
  type CheckKind,
  type TaskKind,
} from '../../../packages/domain/src/tasks/task-templates.ts';
import {
  META_TASK_PHASE_LABELS,
  isPhasedKind,
  sortPresetMetaTasks,
  type MetaTaskPhase,
  type PresetMetaTask,
} from '../../../packages/domain/src/tasks/meta-task-templates.ts';
import type { MetaTaskTemplate, TaskTemplate } from '../../api/templates.ts';
import type { Body } from '../../api/http.ts';

export {
  CHECK_KIND_LABELS,
  META_TASK_PHASE_LABELS,
  TASK_KIND_LABELS,
  isFixedTemplate,
  isPhasedKind,
};

/** 新增时可选的种类（研发管理与五个环节随系统提供） */
export const CREATABLE_TASK_KINDS: readonly TaskKind[] = [
  'GENERAL',
  'REVIEW',
  'CHECK',
  'CONFIRM',
  'CAPABILITY_INTAKE',
];

/** 编辑弹窗里的表单：次序以文字保存，登记项一行一个。 */
export interface TaskTemplateDraft {
  code: string;
  name: string;
  taskKind: TaskKind;
  parentCode: string;
  sortOrder: string;
  isRequired: boolean;
  predecessorCodes: string[];
  checkKind: CheckKind | '';
  confirmOptionsText: string;
  exitCodes: string[];
  defaultReviewModelId: string;
  defaultRubricId: string;
  defaultMaterialSetCode: string;
  allowLateJoin: boolean;
  usesCommonFlow: boolean;
  presetMetaTasks: PresetDraft[];
  isActive: boolean;
}

/** 一项预设元任务；次序以文字保存 */
export interface PresetDraft {
  metaTaskCode: string;
  phase: MetaTaskPhase;
  sortOrder: string;
}

export function emptyDraft(parentCode = ''): TaskTemplateDraft {
  return {
    code: '',
    name: '',
    taskKind: 'GENERAL',
    parentCode,
    sortOrder: '1',
    isRequired: false,
    predecessorCodes: [],
    checkKind: '',
    confirmOptionsText: '',
    exitCodes: [],
    defaultReviewModelId: '',
    defaultRubricId: '',
    defaultMaterialSetCode: '',
    allowLateJoin: false,
    // 新的评审默认沿用评审通用流程
    usesCommonFlow: true,
    presetMetaTasks: [],
    isActive: true,
  };
}

export function draftOf(t: TaskTemplate): TaskTemplateDraft {
  return {
    code: t.code,
    name: t.name,
    taskKind: t.taskKind,
    parentCode: t.parentCode ?? '',
    sortOrder: String(t.sortOrder),
    isRequired: t.isRequired,
    predecessorCodes: [...t.predecessorCodes],
    checkKind: t.checkKind ?? '',
    confirmOptionsText: t.confirmOptions.join('\n'),
    exitCodes: [...t.exitCodes],
    defaultReviewModelId: t.defaultReviewModelId ?? '',
    defaultRubricId: t.defaultRubricId ?? '',
    defaultMaterialSetCode: t.defaultMaterialSetCode ?? '',
    allowLateJoin: t.allowLateJoin,
    usesCommonFlow: t.usesCommonFlow,
    presetMetaTasks: presetDraftsOf(t.presetMetaTasks),
    isActive: t.isActive,
  };
}

/** 只提交与种类有关的项；其余由后端按种类清空。 */
export function draftToBody(d: TaskTemplateDraft): Omit<Body<'createTaskTemplate'>, 'code'> {
  const review = d.taskKind === 'REVIEW';
  return {
    name: d.name.trim(),
    taskKind: d.taskKind,
    parentCode: d.parentCode || null,
    sortOrder: Number(d.sortOrder),
    isRequired: d.isRequired,
    predecessorCodes: isFixedTemplate({ taskKind: d.taskKind }) ? [] : d.predecessorCodes,
    checkKind: d.taskKind === 'CHECK' && d.checkKind ? d.checkKind : null,
    confirmOptions:
      d.taskKind === 'CONFIRM'
        ? d.confirmOptionsText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean)
        : [],
    exitCodes: d.taskKind === 'STAGE' ? d.exitCodes : [],
    defaultReviewModelId: review && d.defaultReviewModelId ? d.defaultReviewModelId : null,
    defaultRubricId: review && d.defaultRubricId ? d.defaultRubricId : null,
    defaultMaterialSetCode:
      !isFixedTemplate({ taskKind: d.taskKind }) && d.defaultMaterialSetCode
        ? d.defaultMaterialSetCode
        : null,
    allowLateJoin: review ? d.allowLateJoin : false,
    usesCommonFlow: review && d.usesCommonFlow,
    presetMetaTasks:
      carriesMetaTasks(d.taskKind) && !(review && d.usesCommonFlow)
        ? d.presetMetaTasks.map((p) => ({
            metaTaskCode: p.metaTaskCode,
            phase: isPhasedKind(d.taskKind) ? p.phase : null,
            sortOrder: Number(p.sortOrder),
          }))
        : [],
    isActive: d.isActive,
  };
}

/** 预设元任务转成表单里的一行行（次序为文字，不分段的先记为准备，提交时清掉） */
export function presetDraftsOf(presets: readonly PresetMetaTask[]): PresetDraft[] {
  return presets.map((p) => ({
    metaTaskCode: p.metaTaskCode,
    phase: p.phase ?? 'PREPARE',
    sortOrder: String(p.sortOrder),
  }));
}

/** 研发管理与环节不直接带元任务 */
export function carriesMetaTasks(taskKind: TaskKind): boolean {
  return taskKind !== 'MANAGEMENT' && taskKind !== 'STAGE';
}

/** 加入一项预设元任务：排在该段（或不分段时整个列表）的最后。 */
export function addPreset(
  presets: readonly PresetDraft[],
  metaTaskCode: string,
  phase: MetaTaskPhase,
  phased: boolean,
): PresetDraft[] {
  if (presets.some((p) => p.metaTaskCode === metaTaskCode)) return [...presets];
  const sameGroup = presets.filter((p) => !phased || p.phase === phase);
  const last = Math.max(0, ...sameGroup.map((p) => Number(p.sortOrder) || 0));
  return [...presets, { metaTaskCode, phase, sortOrder: String(last + 1) }];
}

/** 预设元任务按段、次序排好，并带上元任务的名称与执行人员。 */
export function presetRows(
  presets: readonly PresetDraft[],
  phased: boolean,
  metaTasks: readonly MetaTaskTemplate[],
): Array<PresetDraft & { meta: MetaTaskTemplate | undefined }> {
  const byCode = new Map(metaTasks.map((m) => [m.code, m]));
  const sorted = sortPresetMetaTasks(
    presets.map((p) => ({
      ...p,
      phase: phased ? p.phase : null,
      sortOrder: Number(p.sortOrder) || 0,
      draft: p,
    })),
  );
  return sorted.map((r) => ({ ...r.draft, meta: byCode.get(r.metaTaskCode) }));
}

export interface TemplateRow {
  template: TaskTemplate;
  depth: number;
}

/** 按上下级排成带缩进层级的行，上级在前、同级按次序。 */
export function treeRows(templates: readonly TaskTemplate[]): TemplateRow[] {
  const byCode = new Map(templates.map((t) => [t.code, t]));
  const depthOf = (t: TaskTemplate): number => {
    let depth = 0;
    let p = t.parentCode ? byCode.get(t.parentCode) : undefined;
    while (p && depth < 20) {
      depth += 1;
      p = p.parentCode ? byCode.get(p.parentCode) : undefined;
    }
    return depth;
  };
  return sortTemplateTree(templates).map((template) => ({ template, depth: depthOf(template) }));
}

/** 可作为上级的模板：排除自己与自己的下级（防止成环）。 */
export function parentOptions(
  templates: readonly TaskTemplate[],
  selfCode: string | null,
): TaskTemplate[] {
  if (!selfCode) return treeRows(templates).map((r) => r.template);
  const byCode = new Map(templates.map((t) => [t.code, t]));
  const isUnderSelf = (t: TaskTemplate): boolean => {
    let p: TaskTemplate | undefined = t;
    while (p) {
      if (p.code === selfCode) return true;
      p = p.parentCode ? byCode.get(p.parentCode) : undefined;
    }
    return false;
  };
  return treeRows(templates)
    .map((r) => r.template)
    .filter((t) => !isUnderSelf(t));
}

/**
 * 可作为前置任务的模板：启用的（已选的停用模板保留），不是研发管理与环节，
 * 也不是自己、自己的上级或下级。
 */
export function predecessorOptions(
  templates: readonly TaskTemplate[],
  selfCode: string | null,
  parentCode: string,
  selected: readonly string[],
): TaskTemplate[] {
  const byCode = new Map(templates.map((t) => [t.code, t]));
  const chainOf = (code: string | null): Set<string> => {
    const out = new Set<string>();
    let cur = code;
    while (cur && !out.has(cur)) {
      out.add(cur);
      cur = byCode.get(cur)?.parentCode ?? null;
    }
    return out;
  };
  const above = chainOf(parentCode || null);
  return treeRows(templates)
    .map((r) => r.template)
    .filter(
      (t) =>
        !isFixedTemplate(t) &&
        (t.isActive || selected.includes(t.code)) &&
        t.code !== selfCode &&
        !above.has(t.code) &&
        !(selfCode && chainOf(t.code).has(selfCode)),
    );
}

/** 一行模板的说明：检查种类、登记项、结束点、默认评审模型等。 */
export function templateSummary(
  t: TaskTemplate,
  names: {
    templates: ReadonlyMap<string, string>;
    reviewModels: ReadonlyMap<string, string>;
    materialSets?: ReadonlyMap<string, string>;
  },
): string {
  const parts: string[] = [];
  if (t.isRequired) parts.push('必要');
  if (t.checkKind) parts.push(CHECK_KIND_LABELS[t.checkKind]);
  if (t.confirmOptions.length > 0) parts.push(`登记：${t.confirmOptions.join('、')}`);
  if (t.exitCodes.length > 0) {
    parts.push(`结束点：${t.exitCodes.map((c) => names.templates.get(c) ?? c).join('、')}`);
  }
  if (t.predecessorCodes.length > 0) {
    parts.push(`前置：${t.predecessorCodes.map((c) => names.templates.get(c) ?? c).join('、')}`);
  }
  if (t.defaultReviewModelId) {
    parts.push(`评审模型：${names.reviewModels.get(t.defaultReviewModelId) ?? '已停用或不存在'}`);
  }
  if (t.defaultMaterialSetCode) {
    parts.push(
      `材料集：${names.materialSets?.get(t.defaultMaterialSetCode) ?? t.defaultMaterialSetCode}`,
    );
  }
  if (t.allowLateJoin) parts.push('进行中可加入项目');
  if (t.usesCommonFlow) parts.push('沿用评审通用流程');
  else if (t.presetMetaTasks.length > 0) parts.push(`预设元任务 ${t.presetMetaTasks.length} 项`);
  return parts.join('；');
}
