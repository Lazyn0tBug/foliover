import {
  COMPLETION_MODE_LABELS,
  MATERIAL_ROLE_LABELS,
  META_TASK_ACTORS,
  META_TASK_ACTOR_LABELS,
  META_TASK_CONDITION_LABELS,
  META_TASK_PHASE_LABELS,
  NOTIFY_AT_LABELS,
  NOTIFY_ROLES,
  materialRolesFor,
  type CompletionMode,
  type MaterialRole,
  type MetaTaskActor,
  type MetaTaskCondition,
  type MetaTaskTemplate as MetaTaskShape,
  type NotifyAt,
  type NotifyRole,
} from '../../../packages/domain/src/tasks/meta-task-templates.ts';
import type { MetaTaskTemplate, TaskTemplate } from '../../api/templates.ts';
import type { Body } from '../../api/http.ts';

export {
  COMPLETION_MODE_LABELS,
  MATERIAL_ROLE_LABELS,
  materialRolesFor,
  META_TASK_ACTOR_LABELS,
  META_TASK_CONDITION_LABELS,
  META_TASK_PHASE_LABELS,
  NOTIFY_AT_LABELS,
  NOTIFY_ROLES,
};

/** 编辑弹窗里的表单：资料一行一个，次序以文字保存，空白的适用条件为总是适用。 */
export interface MetaTaskDraft {
  code: string;
  name: string;
  actor: MetaTaskActor;
  providesText: string;
  citesText: string;
  condition: MetaTaskCondition | '';
  completionMode: CompletionMode;
  notifyRoles: NotifyRole[];
  notifyAt: NotifyAt;
  note: string;
  materialRole: MaterialRole | '';
  sortOrder: string;
  isActive: boolean;
}

export function emptyDraft(nextSort: number): MetaTaskDraft {
  return {
    code: '',
    name: '',
    // 默认取第一种执行人员（业务管理员）
    actor: META_TASK_ACTORS[0]!,
    providesText: '',
    citesText: '',
    condition: '',
    completionMode: 'CONFIRMED',
    notifyRoles: [],
    notifyAt: 'DONE',
    note: '',
    materialRole: '',
    sortOrder: String(nextSort),
    isActive: true,
  };
}

export function draftOf(m: MetaTaskTemplate): MetaTaskDraft {
  return {
    code: m.code,
    name: m.name,
    actor: m.actor,
    providesText: m.provides.join('\n'),
    citesText: m.cites.join('\n'),
    condition: m.condition ?? '',
    completionMode: m.completionMode,
    notifyRoles: [...m.notifyRoles],
    notifyAt: m.notifyAt ?? 'DONE',
    note: m.note ?? '',
    materialRole: m.materialRole ?? '',
    sortOrder: String(m.sortOrder),
    isActive: m.isActive,
  };
}

const lines = (text: string) =>
  text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

export function draftToBody(d: MetaTaskDraft): Omit<Body<'createMetaTaskTemplate'>, 'code'> {
  return {
    name: d.name.trim(),
    actor: d.actor,
    provides: lines(d.providesText),
    cites: lines(d.citesText),
    condition: d.condition || null,
    // 系统执行的只能由系统完成
    completionMode: d.actor === 'SYSTEM' ? 'SYSTEM' : d.completionMode,
    notifyRoles: d.notifyRoles,
    notifyAt: d.notifyRoles.length > 0 ? d.notifyAt : null,
    note: d.note.trim() || null,
    // 与执行人员不配的关系不提交（改了执行人员时）
    materialRole:
      d.materialRole && materialRolesFor(d.actor).includes(d.materialRole) ? d.materialRole : null,
    sortOrder: Number(d.sortOrder),
    isActive: d.isActive,
  };
}

/** 完成方式（连同材料清单的关系）与通知合成一句说明，列表里显示。 */
export function completionSummary(
  m: Pick<MetaTaskShape, 'completionMode' | 'notifyRoles' | 'notifyAt'> &
    Partial<Pick<MetaTaskShape, 'materialRole'>>,
): string {
  const mode = COMPLETION_MODE_LABELS[m.completionMode];
  const done = m.materialRole ? `${mode}（${MATERIAL_ROLE_LABELS[m.materialRole]}）` : mode;
  if (m.notifyRoles.length === 0 || !m.notifyAt) return done;
  const who = m.notifyRoles.map((r) => META_TASK_ACTOR_LABELS[r]).join('、');
  return `${done}；${NOTIFY_AT_LABELS[m.notifyAt]}通知${who}`;
}

/** 每个元任务被哪些任务模板预设（名称），按任务模板的顺序；沿用通用流程的算作用到通用流程。 */
export function usageByMetaTask(
  templates: readonly TaskTemplate[],
  commonFlow: readonly { metaTaskCode: string }[] = [],
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (code: string, name: string) => {
    const list = out.get(code) ?? [];
    if (!list.includes(name)) list.push(name);
    out.set(code, list);
  };
  for (const p of commonFlow) add(p.metaTaskCode, '评审通用流程');
  for (const t of templates) {
    for (const p of t.presetMetaTasks) add(p.metaTaskCode, t.name);
  }
  return out;
}
