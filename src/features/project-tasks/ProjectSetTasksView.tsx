import { Fragment, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Info } from 'lucide-react';
import { listProjectSetTasks, type ProjectSetTaskTree } from '../../api/project-tasks.ts';
import { listRubrics, type RubricModel } from '../../api/rubrics.ts';
import {
  listMaterialKinds,
  listReviewModels,
  listTaskTemplates,
  type MaterialKind,
  type ReviewModel,
  type TaskTemplate,
} from '../../api/templates.ts';
import type { ProjectSetTask } from '../../api/project-tasks.ts';
import { errorMessage } from '../../lib/errors.ts';
import { useCurrentUser } from '../../app/session.tsx';
import { can } from '../../app/permissions.ts';
import { FeedbackNotice, type Feedback } from '../../components/Notice.tsx';
import { PageHeader } from '../../components/ui/page-header.tsx';
import { AddTaskModal, DiscardTaskModal, EditTaskModal } from './TaskModals.tsx';
import {
  TASK_KIND_LABELS,
  metaTaskLabel,
  metaTasksOf,
  taskRows,
  taskSummary,
} from './task-tree-form.ts';

/**
 * 项目集的任务树（业务管理员维护）：建立项目集时按当时的模板复制，之后增加、修改、废弃；
 * 复制后与模板无关。点开一行看它的元任务与材料清单。
 */
export function ProjectSetTasksView({ projectSetId }: { projectSetId: string }) {
  const [tree, setTree] = useState<ProjectSetTaskTree | null>(null);
  const [templates, setTemplates] = useState<TaskTemplate[]>([]);
  const [kinds, setKinds] = useState<MaterialKind[]>([]);
  const [reviewModels, setReviewModels] = useState<ReviewModel[]>([]);
  const [rubrics, setRubrics] = useState<RubricModel[]>([]);
  const [banner, setBanner] = useState<Feedback | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ProjectSetTask | null>(null);
  const [discarding, setDiscarding] = useState<ProjectSetTask | null>(null);
  const canManage = can(useCurrentUser(), 'PROJECT_MANAGE');

  const load = async () => {
    try {
      const [t, tpl, k, m, r] = await Promise.all([
        listProjectSetTasks(projectSetId),
        listTaskTemplates(),
        listMaterialKinds(),
        listReviewModels({ includeInactive: true }),
        listRubrics({ pageSize: 100 }),
      ]);
      setTree(t);
      setTemplates(tpl.taskTemplates);
      setKinds(k.materialKinds);
      setReviewModels(m.reviewModels);
      setRubrics(r.items);
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '加载任务树失败') });
    }
  };

  useEffect(() => {
    void load();
  }, [projectSetId]);

  const kindNames = useMemo(() => new Map(kinds.map((k) => [k.code, k.name])), [kinds]);
  const tasks = tree?.tasks ?? [];
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const saved = async (text: string) => {
    setBanner({ type: 'ok', text });
    setAdding(false);
    setEditing(null);
    setDiscarding(null);
    await load();
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={tree ? `任务树 · ${tree.projectSet.name}` : '任务树'}
        description="建立项目集时按当时的任务模板复制出任务树，连同元任务与材料清单；之后修改模板不影响这里。"
        actions={
          canManage
            ? [{ children: '增加任务', variant: 'default', onClick: () => setAdding(true) }]
            : undefined
        }
      />

      <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-blue-900">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" />
        <div>
          次序只作提示；前置任务没有完成的，任务不能开始。必要的任务要先改为不必要才能废弃，
          开始后的任务不能废弃。
        </div>
      </div>

      <FeedbackNotice feedback={banner} />

      <section className="card overflow-x-auto">
        {!tree ? (
          <div className="p-8 text-center text-xs text-slate-400">正在加载任务树...</div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left font-medium px-4 py-2">任务</th>
                <th className="text-left font-medium px-3 py-2">种类</th>
                <th className="text-left font-medium px-3 py-2">说明</th>
                <th className="text-left font-medium px-3 py-2">元任务</th>
                {canManage && <th className="px-3 py-2" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {taskRows(tasks).map(({ task, depth }) => {
                const metas = metaTasksOf(tree.metaTasks, task.id);
                const list = tree.materialLists.find((l) => l.taskId === task.id);
                const expanded = open.has(task.id);
                return (
                  <Fragment key={task.id}>
                    <tr>
                      <td className="px-4 py-2">
                        <button
                          type="button"
                          onClick={() => toggle(task.id)}
                          className="flex items-center gap-1 text-left font-medium text-slate-900"
                          style={{ paddingLeft: `${depth * 1.25}rem` }}
                        >
                          {expanded ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                          )}
                          {task.name}
                        </button>
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {TASK_KIND_LABELS[task.taskKind]}
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {taskSummary(task, tasks, list, kindNames) || '—'}
                      </td>
                      <td className="px-3 py-2 text-slate-600">{metas.length || '—'}</td>
                      {canManage && (
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setEditing(task)}
                            className="text-xs font-medium text-blue-600 hover:text-blue-700"
                          >
                            修改
                          </button>
                          <button
                            type="button"
                            onClick={() => setDiscarding(task)}
                            className="ml-3 text-xs font-medium text-red-600 hover:text-red-700"
                          >
                            废弃
                          </button>
                        </td>
                      )}
                    </tr>
                    {expanded && (
                      <tr className="bg-slate-50/60">
                        <td colSpan={canManage ? 5 : 4} className="px-4 py-2">
                          {metas.length === 0 ? (
                            <p className="text-slate-400">没有元任务</p>
                          ) : (
                            <ol className="space-y-0.5">
                              {metas.map((m) => (
                                <li key={m.id} className="text-slate-700">
                                  {m.name}
                                  <span className="ml-2 text-slate-400">{metaTaskLabel(m)}</span>
                                </li>
                              ))}
                            </ol>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {adding && tree && (
        <AddTaskModal
          projectSetId={projectSetId}
          tasks={tasks}
          templates={templates}
          onClose={() => setAdding(false)}
          onSaved={() => void saved('任务已增加。')}
        />
      )}
      {editing && (
        <EditTaskModal
          projectSetId={projectSetId}
          task={editing}
          tasks={tasks}
          reviewModels={reviewModels}
          rubrics={rubrics}
          onClose={() => setEditing(null)}
          onSaved={() => void saved('任务已修改。')}
        />
      )}
      {discarding && (
        <DiscardTaskModal
          projectSetId={projectSetId}
          task={discarding}
          tasks={tasks}
          onClose={() => setDiscarding(null)}
          onSaved={() => void saved('任务已废弃。')}
        />
      )}
    </div>
  );
}
