import { Fragment, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, LayoutGrid, List } from 'lucide-react';
import {
  deleteMetaTask,
  listProjectSetTasks,
  publishMaterialList,
  taskItemAction,
  undoMetaTask,
  type ProjectSetTask,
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
import { errorMessage } from '../../lib/errors.ts';
import { useCurrentUser } from '../../app/session.tsx';
import { can } from '../../app/permissions.ts';
import { BusinessAuditFeedPanel } from '../../components/BusinessAuditFeedPanel.tsx';
import { FeedbackNotice, type Feedback } from '../../components/Notice.tsx';
import { SideDrawer } from '../../components/SideDrawer.tsx';
import { AddTaskModal, DiscardTaskModal, EditTaskModal } from './TaskModals.tsx';
import { MetaTaskModal } from './MetaTaskModals.tsx';
import { CompleteMetaTaskModal, ReasonModal } from './TaskActionModals.tsx';
import { MaterialListModal } from './MaterialListModal.tsx';
import { ProjectSetMatrix } from './ProjectSetMatrix.tsx';
import { TaskProgressPanel, type PanelAction } from './TaskProgressPanel.tsx';
import { progressText } from './progress-form.ts';
import { TASK_KIND_LABELS, metaTasksOf, taskRows, taskSummary } from './task-tree-form.ts';

type ViewMode = 'matrix' | 'tasks';

/**
 * 项目集全景页（DOC-10 §5.3）：
 * 默认以「项目 × 阶段任务」全景矩阵呈现，点击任意任务列或单元格在右侧抽屉办理步骤与各项目进度，
 * 也可切换「任务列表」管理任务结构。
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
  const [viewMode, setViewMode] = useState<ViewMode>('matrix');
  const [drawerTaskId, setDrawerTaskId] = useState<string | null>(null);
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
      setBanner({ type: 'err', text: errorMessage(err, '加载项目集失败') });
    }
  };

  useEffect(() => {
    void load();
  }, [projectSetId]);

  const kindNames = useMemo(() => new Map(kinds.map((k) => [k.code, k.name])), [kinds]);
  const tasks = tree?.tasks ?? [];
  const orderedRows = useMemo(() => taskRows(tasks), [tasks]);
  const drawerTask = useMemo(
    () => (drawerTaskId ? (tasks.find((t) => t.id === drawerTaskId) ?? null) : null),
    [drawerTaskId, tasks],
  );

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
      if (!window.confirm(`删除办理步骤「${a.meta.name}」？`)) return;
      void run(() => deleteMetaTask(projectSetId, task.id, a.meta.id), '办理步骤已删除。');
    } else if (a.kind === 'completeProject') {
      if (!window.confirm(`标记「${projectName(a.projectId)}」的${task.name}已完成？`)) return;
      void run(
        () => taskItemAction(projectSetId, task.id, a.projectId, 'complete'),
        '已标记完成。',
      );
    } else if (a.kind === 'publishList') {
      if (!window.confirm(`发布「${task.name}」的材料清单？发布后项目人员即可按清单提交。`)) {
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            {tree ? tree.projectSet.name : '项目集'}
          </h1>
          {tree && (
            <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {tree.projects.length} 个项目 · {tasks.length} 项任务
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                viewMode === 'matrix'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              项目矩阵
            </button>
            <button
              type="button"
              onClick={() => setViewMode('tasks')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                viewMode === 'tasks'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              任务列表
            </button>
          </div>
          {canManage && (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
            >
              增加任务
            </button>
          )}
        </div>
      </div>

      <FeedbackNotice feedback={banner} />

      {!tree ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-400">
          正在加载…
        </div>
      ) : viewMode === 'matrix' ? (
        <ProjectSetMatrix
          tree={tree}
          orderedRows={orderedRows}
          onOpenTask={setDrawerTaskId}
          onNavigate={onNavigate}
        />
      ) : (
        <section className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-left font-medium px-4 py-2.5">任务</th>
                <th className="text-left font-medium px-3 py-2.5">种类</th>
                <th className="text-left font-medium px-3 py-2.5">进度</th>
                <th className="text-left font-medium px-3 py-2.5">说明</th>
                <th className="text-left font-medium px-3 py-2.5">办理步骤</th>
                {canManage && <th className="px-3 py-2.5" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {orderedRows.map(({ task, depth }) => {
                const metas = metaTasksOf(tree.metaTasks, task.id);
                const list = tree.materialLists.find((l) => l.taskId === task.id);
                const expanded = open.has(task.id);
                return (
                  <Fragment key={task.id}>
                    <tr className="hover:bg-slate-50/60">
                      <td className="px-4 py-2.5">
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
                              className="text-xs font-medium text-blue-600 hover:underline"
                            >
                              评审 {tree.reviews[task.id]!.reviewCode}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">
                        {TASK_KIND_LABELS[task.taskKind]}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-700 tabular-nums">
                        {progressText(tree.summaries[task.id])}
                      </td>
                      <td className="px-3 py-2.5 text-slate-500">
                        {taskSummary(task, tasks, list, kindNames) || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 tabular-nums">
                        {metas.length || '—'}
                      </td>
                      {canManage && (
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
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
        </section>
      )}

      <SideDrawer
        open={Boolean(drawerTask && tree)}
        title={drawerTask ? drawerTask.name : ''}
        onClose={() => setDrawerTaskId(null)}
        footer={
          drawerTask && tree ? (
            <div className="w-full flex items-center justify-between gap-2">
              <div>
                {tree.reviews[drawerTask.id] && (
                  <button
                    type="button"
                    onClick={() => onNavigate(`/reviews/${tree.reviews[drawerTask.id]!.id}`)}
                    className="text-xs font-medium text-blue-600 hover:underline"
                  >
                    打开关联评审 {tree.reviews[drawerTask.id]!.reviewCode} →
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                {canManage && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(drawerTask);
                      setDrawerTaskId(null);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50"
                  >
                    修改任务
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDrawerTaskId(null)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                >
                  关闭
                </button>
              </div>
            </div>
          ) : undefined
        }
      >
        {drawerTask && tree && (
          <TaskProgressPanel
            tree={tree}
            task={drawerTask}
            canManage={canManage}
            canRun={canRun}
            kindNames={kindNames}
            onAction={(a) => onPanelAction(drawerTask, a)}
          />
        )}
      </SideDrawer>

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
          onSaved={() => void saved('办理步骤已保存。')}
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
      <BusinessAuditFeedPanel
        scope="project_set"
        projectSetId={projectSetId}
        title="项目集近期动态"
        onNavigate={onNavigate}
      />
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
