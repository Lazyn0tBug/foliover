import { Fragment, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Info } from 'lucide-react';
import {
  deleteMetaTask,
  listProjectSetTasks,
  publishMaterialList,
  taskItemAction,
  undoMetaTask,
  type ProjectSetTaskTree,
} from '../../api/project-tasks.ts';
import { listRubrics, type RubricModel } from '../../api/rubrics.ts';
import {
  listMaterialKinds,
  listMetaTaskTemplates,
  listReviewModels,
  listTaskTemplates,
  type MaterialKind,
  type MetaTaskTemplate,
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
import { MetaTaskModal } from './MetaTaskModals.tsx';
import { CompleteMetaTaskModal, ReasonModal } from './TaskActionModals.tsx';
import { MaterialListModal } from './MaterialListModal.tsx';
import { TaskProgressPanel, type PanelAction } from './TaskProgressPanel.tsx';
import { progressText } from './progress-form.ts';
import { TASK_KIND_LABELS, metaTasksOf, taskRows, taskSummary } from './task-tree-form.ts';

/**
 * 项目集的任务树：建立项目集时按当时的模板复制，之后增加、修改、废弃；复制后与模板无关。
 * 每个任务在每个项目上各有一份，进度一栏显示完成数，例如「进行中 10/13」。
 * 点开一行看元任务（调整与办理）与各项目的任务项（标记完成、撤回、移出、放回）。
 * 评审任务对应一个评审，评审任务建立时评审同时建立；名称旁「评审」打开它。
 */
export function ProjectSetTasksView({
  projectSetId,
  onNavigate,
}: {
  projectSetId: string;
  onNavigate: (path: string) => void;
}) {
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
  const [metaTemplates, setMetaTemplates] = useState<MetaTaskTemplate[]>([]);
  const [action, setAction] = useState<{ task: ProjectSetTask; a: PanelAction } | null>(null);
  const me = useCurrentUser();
  const canManage = can(me, 'PROJECT_MANAGE');
  const canRun = can(me, 'TASK_MANAGE');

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
      if (canManage) setMetaTemplates((await listMetaTaskTemplates()).metaTaskTemplates);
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
    setAction(null);
    await load();
  };
  const projectName = (id: string) => tree?.projects.find((p) => p.id === id)?.name ?? '';
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      await saved(ok);
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '操作失败') });
      setAction(null);
    }
  };
  const onPanelAction = (task: ProjectSetTask, a: PanelAction) => {
    if (a.kind === 'deleteMeta') {
      if (!window.confirm(`删除元任务「${a.meta.name}」？`)) return;
      void run(() => deleteMetaTask(projectSetId, task.id, a.meta.id), '元任务已删除。');
    } else if (a.kind === 'completeProject') {
      if (!window.confirm(`标记「${projectName(a.projectId)}」的${task.name}已完成？`)) return;
      void run(
        () => taskItemAction(projectSetId, task.id, a.projectId, 'complete'),
        '已标记完成。',
      );
    } else if (a.kind === 'publishList') {
      if (!window.confirm(`发布「${task.name}」的材料清单？发布后项目人员即可看到并按清单提交。`)) {
        return;
      }
      void run(() => publishMaterialList(projectSetId, task.id), '材料清单已发布。');
    } else if (a.kind === 'restoreProject') {
      void run(
        () => taskItemAction(projectSetId, task.id, a.projectId, 'restore'),
        '项目已放回任务。',
      );
    } else setAction({ task, a });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={tree ? `任务树 · ${tree.projectSet.name}` : '任务树'}
        description="建立项目集时按当时的任务模板复制出任务树，连同元任务与材料清单；之后修改模板不影响这里。每个任务在每个项目上各有一份。"
        actions={
          canManage
            ? [{ children: '增加任务', variant: 'default', onClick: () => setAdding(true) }]
            : undefined
        }
      />

      <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-blue-900">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" />
        <div>
          前置任务按项目判断：本项目的前置任务完成了，本项目的任务才能开始。业务管理员完成第一项元任务即开始任务，
          项目人员的元任务在任务开始后按项目办理；各项目由业务管理员标记完成，全部项目完成任务才完成。
          元任务之间不设前置，次序只作排列；必要的任务与元任务要先改为不必要才能废弃或删除。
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
                <th className="text-left font-medium px-3 py-2">进度</th>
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
                        <div
                          className="flex flex-wrap items-center gap-x-2"
                          style={{ paddingLeft: `${depth * 1.25}rem` }}
                        >
                          <button
                            type="button"
                            onClick={() => toggle(task.id)}
                            className="inline-flex items-center gap-1 text-left font-medium text-slate-900"
                          >
                            {expanded ? (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                            )}
                            {task.name}
                          </button>
                          {tree.reviews[task.id] && (
                            <button
                              type="button"
                              onClick={() => onNavigate(`/reviews/${tree.reviews[task.id]!.id}`)}
                              className="text-xs font-medium text-blue-600 hover:text-blue-700"
                            >
                              评审 {tree.reviews[task.id]!.reviewCode}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {TASK_KIND_LABELS[task.taskKind]}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-slate-700">
                        {progressText(tree.summaries[task.id])}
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
                        <td colSpan={canManage ? 6 : 5} className="px-4 py-2">
                          <TaskProgressPanel
                            tree={tree}
                            task={task}
                            canManage={canManage}
                            canRun={canRun}
                            kindNames={kindNames}
                            onAction={(a) => onPanelAction(task, a)}
                          />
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
      {action && tree && (action.a.kind === 'addMeta' || action.a.kind === 'editMeta') && (
        <MetaTaskModal
          projectSetId={projectSetId}
          task={action.task}
          meta={action.a.kind === 'editMeta' ? action.a.meta : null}
          templates={metaTemplates}
          admins={tree.admins}
          onClose={() => setAction(null)}
          onSaved={() => void saved('元任务已保存。')}
        />
      )}
      {action && tree && action.a.kind === 'editList' && (
        <MaterialListModal
          projectSetId={projectSetId}
          taskId={action.task.id}
          taskName={action.task.name}
          list={tree.materialLists.find((l) => l.taskId === action.task.id)!}
          kinds={kinds}
          onClose={() => setAction(null)}
          onSaved={() => void saved('材料清单已保存。')}
        />
      )}
      {action && tree && action.a.kind === 'completeMeta' && (
        <CompleteMetaTaskModal
          projectSetId={projectSetId}
          taskId={action.task.id}
          meta={action.a.meta}
          projects={
            action.a.meta.actor === 'PROJECT_MEMBER'
              ? tree.projects.filter(
                  (p) => tree.projectStatuses[action.task.id]?.[p.id] === 'IN_PROGRESS',
                )
              : []
          }
          onClose={() => setAction(null)}
          onSaved={() => void saved('已办理。')}
        />
      )}
      {action && action.a.kind === 'undoMeta' && (
        <ReasonModal
          title={`撤回完成 · ${action.a.meta.name}`}
          description={
            action.a.projectId
              ? `撤回「${projectName(action.a.projectId)}」的这项完成记录。`
              : '撤回这项完成记录。'
          }
          label="撤回"
          onClose={() => setAction(null)}
          onSubmit={async (reason) => {
            const a = action.a as Extract<PanelAction, { kind: 'undoMeta' }>;
            await undoMetaTask(projectSetId, action.task.id, a.meta.id, {
              projectId: a.projectId,
              reason,
            });
            await saved('已撤回。');
          }}
        />
      )}
      {action && (action.a.kind === 'undoProject' || action.a.kind === 'removeProject') && (
        <ReasonModal
          title={`${action.a.kind === 'undoProject' ? '撤回完成' : '移出任务'} · ${projectName(action.a.projectId)}`}
          description={
            action.a.kind === 'undoProject'
              ? `撤回「${projectName(action.a.projectId)}」在${action.task.name}上的完成。`
              : `把「${projectName(action.a.projectId)}」移出${action.task.name}，移出后不计入完成数，之后可以放回。`
          }
          label={action.a.kind === 'undoProject' ? '撤回' : '移出'}
          danger={action.a.kind === 'removeProject'}
          onClose={() => setAction(null)}
          onSubmit={async (reason) => {
            const a = action.a as Extract<PanelAction, { projectId: string }>;
            await taskItemAction(
              projectSetId,
              action.task.id,
              a.projectId,
              action.a.kind === 'undoProject' ? 'undo' : 'remove',
              { reason },
            );
            await saved(action.a.kind === 'undoProject' ? '已撤回。' : '项目已移出任务。');
          }}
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
