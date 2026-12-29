import {
  CHECK_KIND_LABELS,
  TASK_KIND_LABELS,
  isFixedTemplate,
  sortTemplateTree,
  type CheckKind,
  type TaskKind,
} from '../../../packages/domain/src/tasks/task-templates.ts';
import type { TaskTemplate } from '../../api/templates.ts';
import type { Body } from '../../api/http.ts';

export { CHECK_KIND_LABELS, TASK_KIND_LABELS, isFixedTemplate };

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
  checkKind: CheckKind | '';
  confirmOptionsText: string;
  exitCodes: string[];
  defaultReviewModelId: string;
  defaultRubricId: string;
  allowLateJoin: boolean;
  isActive: boolean;
}

export function emptyDraft(parentCode = ''): TaskTemplateDraft {
  return {
    code: '',
    name: '',
    taskKind: 'GENERAL',
    parentCode,
    sortOrder: '1',
    checkKind: '',
    confirmOptionsText: '',
    exitCodes: [],
    defaultReviewModelId: '',
    defaultRubricId: '',
    allowLateJoin: false,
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
    checkKind: t.checkKind ?? '',
    confirmOptionsText: t.confirmOptions.join('\n'),
    exitCodes: [...t.exitCodes],
    defaultReviewModelId: t.defaultReviewModelId ?? '',
    defaultRubricId: t.defaultRubricId ?? '',
    allowLateJoin: t.allowLateJoin,
    isActive: t.isActive,
  };
}

/** 只提交与种类有关的项；其余由后端按种类清空。 */
export function draftToBody(d: TaskTemplateDraft): Body<'updateTaskTemplate'> {
  const review = d.taskKind === 'REVIEW';
  return {
    name: d.name.trim(),
    taskKind: d.taskKind,
    parentCode: d.parentCode || null,
    sortOrder: Number(d.sortOrder),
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
    allowLateJoin: review ? d.allowLateJoin : false,
    isActive: d.isActive,
  };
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

/** 一行模板的说明：检查种类、登记项、结束点、默认评审模型等。 */
export function templateSummary(
  t: TaskTemplate,
  names: { templates: ReadonlyMap<string, string>; reviewModels: ReadonlyMap<string, string> },
): string {
  const parts: string[] = [];
  if (t.checkKind) parts.push(CHECK_KIND_LABELS[t.checkKind]);
  if (t.confirmOptions.length > 0) parts.push(`登记：${t.confirmOptions.join('、')}`);
  if (t.exitCodes.length > 0) {
    parts.push(`结束点：${t.exitCodes.map((c) => names.templates.get(c) ?? c).join('、')}`);
  }
  if (t.defaultReviewModelId) {
    parts.push(`评审模型：${names.reviewModels.get(t.defaultReviewModelId) ?? '已停用或不存在'}`);
  }
  if (t.allowLateJoin) parts.push('进行中可加入项目');
  return parts.join('；');
}
