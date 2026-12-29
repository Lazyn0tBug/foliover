import {
  COMPLETION_MODE_LABELS,
  MATERIAL_ROLE_LABELS,
  META_TASK_ACTORS,
  META_TASK_ACTOR_LABELS,
  NOTIFY_ROLES,
  materialRolesFor,
  type MaterialRole,
  type MetaTaskActor,
  type MetaTaskPhase,
  type NotifyRole,
} from '../../../packages/domain/src/tasks/meta-task-templates.ts';
import {
  notifiesAdmins,
  notifiesExperts,
  notifiesMembers,
} from '../../../packages/domain/src/tasks/meta-tasks.ts';
import { TASK_PROGRESS_LABELS } from '../../../packages/domain/src/tasks/progress.ts';
import type {
  MetaTaskProgressRow,
  ProjectSetMetaTask,
  TaskItemRow,
  TaskSummary,
} from '../../api/project-tasks.ts';
import type { Body } from '../../api/http.ts';

export {
  COMPLETION_MODE_LABELS,
  MATERIAL_ROLE_LABELS,
  materialRolesFor,
  META_TASK_ACTOR_LABELS,
  NOTIFY_ROLES,
  TASK_PROGRESS_LABELS,
  notifiesAdmins,
  notifiesExperts,
  notifiesMembers,
};

/** 通知对象的勾选项：执行人员的名称，专家指本任务分派的专家 */
export const NOTIFY_ROLE_LABELS: Record<NotifyRole, string> = {
  ...META_TASK_ACTOR_LABELS,
  EXPERT: '本任务的专家',
};

export function toggleRole(roles: readonly NotifyRole[], r: NotifyRole, on: boolean): NotifyRole[] {
  return on
    ? NOTIFY_ROLES.filter((x) => x === r || roles.includes(x))
    : roles.filter((x) => x !== r);
}

/** 「进行中 10/13」：有参与项目时带上完成数 */
export function progressText(s: TaskSummary | undefined): string {
  if (!s) return '—';
  const label = TASK_PROGRESS_LABELS[s.status];
  return s.total > 0 ? `${label} ${s.done}/${s.total}` : label;
}

/** 元任务怎么完成：在任务上办一次、按项目办，或在评审中由系统完成 */
export type MetaTaskWay = 'TASK' | 'PROJECT' | 'REVIEW';

export function metaTaskWay(m: Pick<ProjectSetMetaTask, 'actor' | 'completionMode'>): MetaTaskWay {
  if (m.completionMode === 'SYSTEM' || m.actor === 'EXPERT' || m.actor === 'SYSTEM') {
    return 'REVIEW';
  }
  return m.actor === 'PROJECT_MEMBER' ? 'PROJECT' : 'TASK';
}

/** 一项元任务在各项目上的完成情况：按项目办的，数参与（没有移出）的项目 */
export function metaTaskProgress(
  m: ProjectSetMetaTask,
  progress: readonly MetaTaskProgressRow[],
  rows: readonly TaskItemRow[],
): { done: MetaTaskProgressRow[]; total: number } {
  const mine = progress.filter((p) => p.metaTaskId === m.id);
  // 项目人员与专家的元任务按项目记
  if (m.actor !== 'PROJECT_MEMBER' && m.actor !== 'EXPERT') return { done: mine, total: 1 };
  const active = new Set(
    rows.filter((r) => r.taskId === m.taskId && !r.removedAt).map((r) => r.projectId),
  );
  return { done: mine.filter((p) => p.projectId && active.has(p.projectId)), total: active.size };
}

export interface MetaTaskDraft {
  templateCode: string;
  name: string;
  phase: MetaTaskPhase | '';
  sortOrder: string;
  actor: MetaTaskActor;
  completionMode: 'PROVIDED' | 'CONFIRMED' | 'SYSTEM';
  provides: string;
  notifyRoles: NotifyRole[];
  notifyAt: 'START' | 'DONE';
  notifyMemberScope: 'OWNER' | 'ALL';
  notifyAdminIds: string[];
  note: string;
  materialRole: MaterialRole | '';
  isRequired: boolean;
}

export function metaTaskDraft(m?: ProjectSetMetaTask): MetaTaskDraft {
  return {
    templateCode: m?.templateCode ?? '',
    name: m?.name ?? '',
    phase: m?.phase ?? '',
    sortOrder: m ? String(m.sortOrder) : '',
    actor: m?.actor ?? META_TASK_ACTORS[0]!,
    completionMode: m?.completionMode ?? 'CONFIRMED',
    provides: (m?.provides ?? []).join('、'),
    notifyRoles: [...(m?.notifyRoles ?? [])],
    notifyAt: m?.notifyAt ?? 'DONE',
    notifyMemberScope: m?.notifyMemberScope ?? 'ALL',
    notifyAdminIds: m?.notifyAdminIds ?? [],
    note: m?.note ?? '',
    materialRole: m?.materialRole ?? '',
    isRequired: m?.isRequired ?? false,
  };
}

/** 草稿转成请求体；从模板复制时只带模板编码与段、必要性，其余照模板 */
export function metaTaskBody(d: MetaTaskDraft, fromTemplate: boolean): Body<'addMetaTask'> {
  const phase = d.phase === '' ? null : d.phase;
  if (fromTemplate) return { templateCode: d.templateCode, phase, isRequired: d.isRequired };
  const roles = NOTIFY_ROLES.filter((r) => d.notifyRoles.includes(r));
  return {
    name: d.name.trim(),
    phase,
    ...(d.sortOrder.trim() ? { sortOrder: Number(d.sortOrder) } : {}),
    actor: d.actor,
    completionMode: d.completionMode,
    provides: d.provides
      .split(/[、,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean),
    notifyRoles: roles,
    notifyAt: roles.length > 0 ? d.notifyAt : null,
    notifyMemberScope: d.notifyMemberScope,
    notifyAdminIds: notifiesAdmins(roles) ? d.notifyAdminIds : [],
    note: d.note.trim() || null,
    // 与执行人员不配的关系不提交（改了执行人员时）
    materialRole:
      d.materialRole && materialRolesFor(d.actor).includes(d.materialRole) ? d.materialRole : null,
    isRequired: d.isRequired,
  };
}

/** 一项元任务的通知说明，例如「完成时通知：项目负责人、指定的 2 位业务管理员」 */
export function notifyText(m: ProjectSetMetaTask): string {
  if (m.notifyRoles.length === 0 || !m.notifyAt) return '';
  const who: string[] = [];
  if (notifiesAdmins(m.notifyRoles)) {
    who.push(
      m.notifyAdminIds.length > 0
        ? `指定的 ${m.notifyAdminIds.length} 位业务管理员`
        : '全部业务管理员',
    );
  }
  if (notifiesMembers(m.notifyRoles)) {
    who.push(m.notifyMemberScope === 'OWNER' ? '项目负责人' : '项目全部成员');
  }
  if (notifiesExperts(m.notifyRoles)) who.push('本任务的专家');
  return `${m.notifyAt === 'START' ? '可以办理时' : '完成时'}通知：${who.join('、')}`;
}
