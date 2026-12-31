import { useEffect, useState } from 'react';
import { ArrowRight, ClipboardCheck, FolderKanban } from 'lucide-react';
import * as inbox from '../../api/inbox.ts';
import { listMySessions } from '../../api/review-sessions.ts';
import { listTasks, type TaskList } from '../../api/tasks.ts';
import { getWorkspaceSummary, type WorkspaceSummary } from '../../api/views.ts';
import { errorMessage } from '../../lib/errors.ts';
import { ACTIVITY_STATUS_META, TASK_STATUS_META } from '../../lib/labels.ts';
import { useCurrentUser } from '../../app/session.tsx';
import { can, isReadOnlyViewer, isSystemOpsAccount } from '../../app/permissions.ts';
import { Notice } from '../../components/Notice.tsx';
import { StatusBadge } from '../../components/StatusBadge.tsx';
import { MySessionsCard } from '../reviews/sessions/MySessionsCard.tsx';
import {
  MyProjectsGrid,
  ProjectSetSnapshotGrid,
  ScoringTodosSection,
  SysOpsHome,
} from './HomeSections.tsx';
import { NotificationInbox } from './NotificationInbox.tsx';
import { TaskTodoCard } from './TaskTodoCard.tsx';

interface TodosDashboardProps {
  onNavigate: (route: string) => void;
  onUnreadChanged: () => void;
}

type AdminQueueTab = 'confirm' | 'organize' | 'tasks';

function greetingText(): string {
  const hour = new Date().getHours();
  if (hour < 12) return '上午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

export function TodosDashboard({ onNavigate, onUnreadChanged }: TodosDashboardProps) {
  const currentUser = useCurrentUser();
  const canOrchestrate = can(currentUser, 'EXECUTION_ORCHESTRATE');
  const sysOps = isSystemOpsAccount(currentUser);
  const readOnly = isReadOnlyViewer(currentUser);

  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<WorkspaceSummary | null>(null);
  const [todos, setTodos] = useState<
    Pick<inbox.TodoSummary, 'myScoringExecutions' | 'waitingOrPreparing' | 'scoringInFlight'>
  >({ myScoringExecutions: [], waitingOrPreparing: [], scoringInFlight: [] });
  const [myTasks, setMyTasks] = useState<TaskList['tasks']>([]);
  const [expandedTasks, setExpandedTasks] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState<AdminQueueTab>('confirm');
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const toggleTask = (id: string) =>
    setExpandedTasks((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  useEffect(() => {
    let active = true;
    const ctrl = new AbortController();
    void Promise.all([
      getWorkspaceSummary({ signal: ctrl.signal }).catch(() => null),
      sysOps
        ? Promise.resolve({
            myScoringExecutions: [],
            waitingOrPreparing: [],
            scoringInFlight: [],
          })
        : inbox.getTodoSummary({ signal: ctrl.signal }),
      sysOps
        ? Promise.resolve({ tasks: [] as TaskList['tasks'] })
        : listTasks({ mine: true, status: 'OPEN' }, { signal: ctrl.signal }).catch(() => ({
            tasks: [] as TaskList['tasks'],
          })),
    ])
      .then(([ws, todoData, taskData]) => {
        if (!active) return;
        setSummary(ws);
        setMyTasks(taskData.tasks);
        setTodos({
          myScoringExecutions: todoData.myScoringExecutions,
          waitingOrPreparing: todoData.waitingOrPreparing,
          scoringInFlight: todoData.scoringInFlight,
        });
        if (ws && ws.pendingConfirmations.length === 0 && ws.pendingOrganization.length > 0) {
          setActiveTab('organize');
        }
      })
      .catch((err) => {
        if (!active || ctrl.signal.aborted) return;
        setSummaryError(errorMessage(err, '加载工作台失败'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      ctrl.abort();
    };
  }, [sysOps]);

  if (sysOps) {
    return (
      <SysOpsHome
        greeting={greetingText()}
        displayName={currentUser.displayName}
        opsSummary={summary?.opsSummary ?? null}
        error={summaryError}
        onNavigate={onNavigate}
      />
    );
  }

  const projectSets = summary?.projectSetSnapshots ?? [];
  const pendingConfirmations = summary?.pendingConfirmations ?? [];
  const pendingOrganization = summary?.pendingOrganization ?? [];
  const myProjects = summary?.myProjects ?? [];
  const organizeCount =
    pendingOrganization.length + todos.scoringInFlight.length + todos.waitingOrPreparing.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-slate-900">
          {greetingText()}，{currentUser.displayName}
        </h1>
        <div className="flex items-center gap-2">
          {readOnly && (
            <button
              type="button"
              onClick={() => onNavigate('/dashboard')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
            >
              进入决策中心
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('/projects')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <FolderKanban className="w-3.5 h-3.5" />
            项目集与项目
          </button>
        </div>
      </div>

      {summaryError && <Notice>{summaryError}</Notice>}

      {(canOrchestrate || readOnly) && (
        <ProjectSetSnapshotGrid projectSets={projectSets} onNavigate={onNavigate} />
      )}

      {canOrchestrate ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          <div className="lg:col-span-2 space-y-4">
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 pt-3 border-b border-slate-200 flex items-center gap-1">
                {(
                  [
                    { id: 'confirm', label: '待确认', count: pendingConfirmations.length },
                    { id: 'organize', label: '待组织与监控', count: organizeCount },
                    { id: 'tasks', label: '任务办理', count: null },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 ${
                      activeTab === tab.id
                        ? 'border-blue-600 text-blue-700'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {tab.label}
                    {tab.count !== null && tab.count > 0 && (
                      <span className="font-mono text-[11px] tabular-nums px-1.5 rounded-full bg-slate-100 text-slate-600">
                        {tab.count}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {activeTab === 'confirm' && (
                <div className="divide-y divide-slate-100">
                  {loading ? (
                    <div className="p-6 text-xs text-slate-400">正在加载…</div>
                  ) : pendingConfirmations.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-400">暂无待确认事项</div>
                  ) : (
                    pendingConfirmations.map((item, idx) => (
                      <div
                        key={`${item.kind}:${item.route}:${idx}`}
                        className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-slate-900 truncate">
                              {item.title}
                            </span>
                            <StatusBadge tone="unconfirmed">待确认</StatusBadge>
                          </div>
                          <div className="text-xs text-slate-500 truncate">{item.subtitle}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onNavigate(item.route)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-xs font-medium text-blue-700 hover:bg-blue-100 shrink-0"
                        >
                          去处理
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}

              {activeTab === 'organize' && (
                <div className="divide-y divide-slate-100">
                  {loading ? (
                    <div className="p-6 text-xs text-slate-400">正在加载…</div>
                  ) : organizeCount === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-400">
                      暂无筹备中或打分中的评审
                    </div>
                  ) : (
                    <>
                      {todos.scoringInFlight.map((e) => {
                        const allSubmitted =
                          e.expertTotal > 0 && e.expertSubmitted >= e.expertTotal;
                        return (
                          <div
                            key={e.executionId}
                            className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-medium text-slate-900 truncate">
                                  {e.projectName} · {e.activityTitle}
                                </span>
                                {allSubmitted && <StatusBadge tone="success">可出分</StatusBadge>}
                              </div>
                              <div className="text-xs text-slate-500 tabular-nums">
                                {e.stageName} · 第 {e.depth} 轮 · 专家进度 {e.expertSubmitted}/
                                {e.expertTotal}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => onNavigate(`/executions/${e.executionId}/manage`)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0"
                            >
                              <ClipboardCheck className="w-3.5 h-3.5" />
                              {allSubmitted ? '去出分' : '查看进度'}
                            </button>
                          </div>
                        );
                      })}
                      {pendingOrganization.map((item, idx) => (
                        <div
                          key={`${item.route}:${idx}`}
                          className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="text-sm font-medium text-slate-900 truncate">
                              {item.title}
                            </div>
                            <div className="text-xs text-slate-500 truncate">{item.subtitle}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onNavigate(item.route)}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0"
                          >
                            去安排
                          </button>
                        </div>
                      ))}
                      {todos.waitingOrPreparing.map((e) => (
                        <div
                          key={e.executionId}
                          className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="text-sm font-medium text-slate-900 truncate">
                              {e.projectName} · {e.activityTitle}
                            </div>
                            <div className="text-xs text-slate-500">
                              {e.stageName} · 第 {e.depth} 轮 · 已选专家 {e.expertTotal} 位
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onNavigate(`/activities/${e.activityId}`)}
                            className="px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-xs font-medium text-blue-700 hover:bg-blue-100 shrink-0"
                          >
                            去启动
                          </button>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              )}

              {activeTab === 'tasks' && (
                <div className="p-3">
                  <TaskTodoCard onNavigate={onNavigate} />
                </div>
              )}
            </section>

            {todos.myScoringExecutions.length > 0 && (
              <ScoringTodosSection
                items={todos.myScoringExecutions}
                loading={loading}
                onNavigate={onNavigate}
              />
            )}
          </div>

          <div className="space-y-4">
            <MySessionsCard title="近期评审会" load={listMySessions} hideDone />
            <NotificationInbox onNavigate={onNavigate} onUnreadChanged={onUnreadChanged} />
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {(todos.myScoringExecutions.length > 0 || myTasks.length > 0) && (
            <ScoringTodosSection
              items={todos.myScoringExecutions}
              loading={loading}
              onNavigate={onNavigate}
            />
          )}

          {myTasks.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">我的评审任务</h2>
                <span className="text-xs font-mono tabular-nums text-slate-400">
                  {myTasks.length} 项
                </span>
              </div>
              <div className="divide-y divide-slate-100 px-5">
                {myTasks.map((t) => {
                  const meta = TASK_STATUS_META[t.task.status];
                  const expanded = expandedTasks.has(t.task.id);
                  return (
                    <div key={t.task.id}>
                      <button
                        type="button"
                        onClick={() => toggleTask(t.task.id)}
                        className="w-full flex items-center gap-2.5 py-3 text-xs hover:text-blue-700"
                      >
                        <span className="font-medium text-slate-900">{t.task.title}</span>
                        <span style={{ color: meta?.tone ?? 'var(--color-text-tertiary)' }}>
                          {meta?.label}
                        </span>
                        <span className="font-mono tabular-nums text-slate-400">
                          {t.finishedCount}/{t.projects.length}
                        </span>
                        <span className="ml-auto text-slate-400">{expanded ? '收起' : '展开'}</span>
                      </button>
                      {expanded && (
                        <ul className="pb-3 space-y-1.5 ml-3">
                          {t.projects.map((p) => {
                            const item = p.itemStatus ? ACTIVITY_STATUS_META[p.itemStatus] : null;
                            const scoringExecutionId =
                              p.currentExecution?.lifecycleStatus === 'SCORING' &&
                              p.assigneeInCurrentExecution
                                ? p.currentExecution.id
                                : null;
                            return (
                              <li
                                key={p.projectId}
                                className="flex flex-wrap items-center justify-between gap-2 text-xs"
                              >
                                <span className="min-w-0">
                                  <span className="font-mono text-slate-400 mr-2">
                                    {p.projectCode}
                                  </span>
                                  <span className="text-slate-800">{p.name}</span>
                                  <span
                                    className="ml-2"
                                    style={{ color: item?.tone ?? 'var(--color-text-tertiary)' }}
                                  >
                                    {p.started ? (item?.label ?? p.itemStatus) : '未开评'}
                                  </span>
                                </span>
                                {scoringExecutionId && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onNavigate(`/executions/${scoringExecutionId}/score`)
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium text-blue-700 hover:bg-blue-50"
                                  >
                                    {p.assigneeSubmissionStatus === 'SUBMITTED'
                                      ? '已提交'
                                      : '去打分'}
                                    <ArrowRight className="w-3 h-3" />
                                  </button>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <MyProjectsGrid projects={myProjects} onNavigate={onNavigate} />

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
            <div className="lg:col-span-2 space-y-4">
              <TaskTodoCard onNavigate={onNavigate} />
              <MySessionsCard title="我参加的评审会" load={listMySessions} hideDone />
            </div>
            <NotificationInbox onNavigate={onNavigate} onUnreadChanged={onUnreadChanged} />
          </div>
        </div>
      )}
    </div>
  );
}
