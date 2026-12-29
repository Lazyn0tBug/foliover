import {
  META_TASK_ACTORS,
  META_TASK_ACTOR_LABELS,
  META_TASK_PHASE_LABELS,
  type MetaTaskActor,
} from '../../../packages/domain/src/tasks/meta-task-templates.ts';
import type { MetaTaskTemplate, TaskTemplate } from '../../api/templates.ts';
import type { Body } from '../../api/http.ts';

export { META_TASK_ACTOR_LABELS, META_TASK_PHASE_LABELS };

/** 编辑弹窗里的表单：资料一行一个，次序以文字保存。 */
export interface MetaTaskDraft {
  code: string;
  name: string;
  actor: MetaTaskActor;
  providesText: string;
  citesText: string;
  completion: string;
  notifies: string;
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
    completion: '',
    notifies: '',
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
    completion: m.completion ?? '',
    notifies: m.notifies ?? '',
    sortOrder: String(m.sortOrder),
    isActive: m.isActive,
  };
}

const lines = (text: string) =>
  text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

export function draftToBody(d: MetaTaskDraft): Body<'updateMetaTaskTemplate'> {
  return {
    name: d.name.trim(),
    actor: d.actor,
    provides: lines(d.providesText),
    cites: lines(d.citesText),
    completion: d.completion.trim() || null,
    notifies: d.notifies.trim() || null,
    sortOrder: Number(d.sortOrder),
    isActive: d.isActive,
  };
}

/** 每个元任务被哪些任务模板预设（名称），按任务模板的顺序。 */
export function usageByMetaTask(templates: readonly TaskTemplate[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const t of templates) {
    for (const p of t.presetMetaTasks) {
      const list = out.get(p.metaTaskCode) ?? [];
      if (!list.includes(t.name)) list.push(t.name);
      out.set(p.metaTaskCode, list);
    }
  }
  return out;
}
