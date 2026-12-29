import {
  MATERIAL_ROLE_LABELS,
  META_TASK_ACTOR_LABELS,
  META_TASK_PHASE_LABELS,
  type MetaTaskPhase,
} from '../../../packages/domain/src/tasks/meta-task-templates.ts';
import {
  TASK_KIND_LABELS,
  isFixedTemplate,
} from '../../../packages/domain/src/tasks/task-templates.ts';
import type {
  ProjectSetMaterialList,
  ProjectSetMetaTask,
  ProjectSetTask,
} from '../../api/project-tasks.ts';
import type { TaskTemplate } from '../../api/templates.ts';

export { META_TASK_ACTOR_LABELS, TASK_KIND_LABELS };

export interface TaskRow {
  task: ProjectSetTask;
  depth: number;
}

/** 任务树排成带缩进的行：后端已按上下级与次序排好，这里只算层级。 */
export function taskRows(tasks: readonly ProjectSetTask[]): TaskRow[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return tasks.map((task) => {
    let depth = 0;
    let p = task.parentId ? byId.get(task.parentId) : undefined;
    while (p && depth < 20) {
      depth += 1;
      p = p.parentId ? byId.get(p.parentId) : undefined;
    }
    return { task, depth };
  });
}

/** 研发管理与环节是任务层次的结构，没有前置任务，也不作为前置任务 */
export const isStructural = (t: Pick<ProjectSetTask, 'taskKind'>) =>
  t.taskKind === 'MANAGEMENT' || t.taskKind === 'STAGE';

/** 自己、上级链与下级（不能作为前置任务） */
function relatives(tasks: readonly ProjectSetTask[], id: string): Set<string> {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const out = new Set<string>([id]);
  let cur = byId.get(id)?.parentId ?? null;
  while (cur && !out.has(cur)) {
    out.add(cur);
    cur = byId.get(cur)?.parentId ?? null;
  }
  const below = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of tasks) {
      if (t.parentId && below.has(t.parentId) && !below.has(t.id)) {
        below.add(t.id);
        grew = true;
      }
    }
  }
  for (const b of below) out.add(b);
  return out;
}

/** 可作为前置任务的任务：同一项目集里的，不是研发管理、环节，也不是自己的上级或下级 */
export function predecessorChoices(
  tasks: readonly ProjectSetTask[],
  task: ProjectSetTask,
): ProjectSetTask[] {
  const skip = relatives(tasks, task.id);
  return tasks.filter((t) => !isStructural(t) && !skip.has(t.id));
}

/** 增加任务时可选的模板：启用的，研发管理与五个环节除外 */
export function addableTemplates(templates: readonly TaskTemplate[]): TaskTemplate[] {
  return templates.filter((t) => t.isActive && !isFixedTemplate(t));
}

/** 模板默认的上级任务：本项目集里由模板上级复制出的任务 */
export function defaultParentId(
  tasks: readonly ProjectSetTask[],
  template: TaskTemplate | undefined,
): string {
  if (!template?.parentCode) return '';
  return tasks.find((t) => t.templateCode === template.parentCode)?.id ?? '';
}

/** 一个任务的元任务按段、次序排好 */
export function metaTasksOf(
  metaTasks: readonly ProjectSetMetaTask[],
  taskId: string,
): ProjectSetMetaTask[] {
  const order: Record<MetaTaskPhase, number> = { PREPARE: 1, EXECUTE: 2, CONFIRM: 3 };
  return metaTasks
    .filter((m) => m.taskId === taskId)
    .sort(
      (a, b) =>
        (a.phase ? order[a.phase] : 0) - (b.phase ? order[b.phase] : 0) ||
        a.sortOrder - b.sortOrder,
    );
}

/** 一项元任务的说明：段、执行人员 */
export function metaTaskLabel(m: ProjectSetMetaTask): string {
  const parts = [META_TASK_ACTOR_LABELS[m.actor]];
  if (m.phase) parts.unshift(META_TASK_PHASE_LABELS[m.phase]);
  if (m.materialRole) parts.push(MATERIAL_ROLE_LABELS[m.materialRole]);
  return parts.join(' · ');
}

/** 一行任务的说明：必要、前置任务、材料清单 */
export function taskSummary(
  task: ProjectSetTask,
  tasks: readonly ProjectSetTask[],
  list: ProjectSetMaterialList | undefined,
  kindNames: ReadonlyMap<string, string>,
): string {
  const names = new Map(tasks.map((t) => [t.id, t.name]));
  const parts: string[] = [];
  if (task.isRequired) parts.push('必要');
  if (task.predecessorIds.length > 0) {
    parts.push(`前置：${task.predecessorIds.map((id) => names.get(id) ?? '已删除').join('、')}`);
  }
  if (task.exitTaskIds.length > 0) {
    parts.push(`结束点：${task.exitTaskIds.map((id) => names.get(id) ?? '已删除').join('、')}`);
  }
  if (list && list.entries.length > 0) {
    parts.push(
      `材料：${list.entries.map((e) => kindNames.get(e.materialKindCode) ?? e.materialKindCode).join('、')}`,
    );
  }
  return parts.join('；');
}
