import { useEffect, useState } from 'react';
import { ArrowRight, CheckCheck, ClipboardCheck, Inbox } from 'lucide-react';
import { formatDateTime } from '../../lib/api.ts';
import * as inbox from '../../api/inbox.ts';
import { listTasks, type TaskList } from '../../api/tasks.ts';
import { errorMessage } from '../../lib/errors.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';
import {
  ACTIVITY_STATUS_META,
  SUBMISSION_PROGRESS_LABELS,
  TASK_STATUS_META,
} from '../../lib/labels.ts';
import { useCurrentUser } from '../../app/session.tsx';
import { can, isScoreBlind } from '../../app/permissions.ts';
import { Notice } from '../../components/Notice.tsx';

interface TodosDashboardProps {
  onNavigate: (route: string) => void;
  onUnreadChanged: () => void;
}

export function TodosDashboard({ onNavigate, onUnreadChanged }: TodosDashboardProps) {
  const currentUser = useCurrentUser();
  // 筹备中与打分中的评审由能统筹评审执行的人处理（与服务端待办接口一致）
  const canOrchestrate = can(currentUser, 'EXECUTION_ORCHESTRATE');
  const scoreBlind = isScoreBlind(currentUser);
  const [loading, setLoading] = useState(true);
  const [todos, setTodos] = useState<
    Pick<inbox.TodoSummary, 'myScoringExecutions' | 'waitingOrPreparing' | 'scoringInFlight'>
  >({ myScoringExecutions: [], waitingOrPreparing: [], scoringInFlight: [] });
  /** 分派给我的评审任务（一个任务 = 若干项目），按任务看要评哪些项目、评到哪里。 */
  const [myTasks, setMyTasks] = useState<TaskList['tasks']>([]);
  const [filterUnread, setFilterUnread] = useState(false);

  const [summaryError, setSummaryError] = useState<string | null>(null);

  // 待办与任务进入页面时取一次；切换「未读」只重新取通知，且只认最后一次请求
  useEffect(() => {
    let active = true;
    void Promise.all([
      inbox.getTodoSummary(),
      listTasks({ mine: true, status: 'OPEN' }).catch(() => ({ tasks: [] as TaskList['tasks'] })),
    ])
      .then(([todoData, taskData]) => {
        if (!active) return;
        setMyTasks(taskData.tasks);
        setTodos({
          myScoringExecutions: todoData.myScoringExecutions,
          waitingOrPreparing: todoData.waitingOrPreparing,
          scoringInFlight: todoData.scoringInFlight,
        });
      })
      .catch((err) => active && setSummaryError(errorMessage(err, '加载待办失败')))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  const notificationList = useLatestQuery(
    async (signal) => {
      const data = await inbox.listNotifications(
        { isRead: filterUnread ? false : undefined, pageSize: 30 },
        { signal },
      );
      return data.items;
    },
    [filterUnread],
    { initial: [] as inbox.NotificationPage['items'], errorText: '加载通知失败' },
  );
  const { data: notifications, setData: setNotifications } = notificationList;

  const markRead = async (id: string) => {
    await inbox.markNotificationRead(id);
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    onUnreadChanged();
  };

  const markAllRead = async () => {
    await inbox.markAllNotificationsRead();
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    onUnreadChanged();
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">工作台与我的待办</h1>
          <p className="text-xs text-slate-500 mt-1">
            {currentUser.displayName} · {currentUser.deptCode} · 待处理评审执行节点与站内通知汇总
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('/projects')}
          className="px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
        >
          进入项目治理台
        </button>
      </div>

      {summaryError && <Notice>{summaryError}</Notice>}

      {myTasks.length > 0 && (
        <section className="card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 inline-flex items-center gap-1.5">
              <ClipboardCheck className="w-4 h-4 text-blue-600" />
              我的评审任务
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {myTasks.length} 个任务
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            {myTasks.map((t) => {
              const meta = TASK_STATUS_META[t.task.status];
              return (
                <div key={t.task.id} className="p-4 space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium text-slate-900">{t.task.title}</span>
                    <span className={`text-xs ${meta?.tone ?? ''}`}>{meta?.label}</span>
                    <span className="text-xs text-slate-500 tabular-nums">
                      已出结果 {t.finishedCount}/{t.projects.length}
                    </span>
                  </div>
                  <ul className="space-y-1">
                    {t.projects.map((p) => {
                      const item = p.itemStatus ? ACTIVITY_STATUS_META[p.itemStatus] : null;
                      // 本人在打分中的那一轮里才能去打分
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
                            <span className="font-mono text-slate-500 mr-2">{p.projectCode}</span>
                            <span className="text-slate-800">{p.name}</span>
                            <span className={`ml-2 ${item?.tone ?? 'text-slate-500'}`}>
                              {p.started ? (item?.label ?? p.itemStatus) : '未开评'}
                            </span>
                          </span>
                          {scoringExecutionId && (
                            <button
                              type="button"
                              onClick={() => onNavigate(`/executions/${scoringExecutionId}/score`)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-blue-200 bg-blue-50 font-medium text-blue-700 hover:bg-blue-100"
                            >
                              {p.assigneeSubmissionStatus === 'SUBMITTED' ? '已提交' : '去打分'}
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Actionable Todos Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Expert Scoring Todos */}
        <section className="card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">待我打分的评审</h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {todos.myScoringExecutions.length} 项
            </span>
          </div>
          {loading ? (
            <div className="p-5 flex items-center gap-2">
              <div className="skeleton w-12 h-4 rounded"></div>
              <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
                正在加载待办...
              </div>
            </div>
          ) : todos.myScoringExecutions.length === 0 ? (
            <div className="p-8 flex flex-col items-center gap-2">
              <div className="skeleton w-16 h-4 rounded"></div>
              <div className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                当前没有分配给您的待打分评审任务。
              </div>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {todos.myScoringExecutions.map((r) => {
                const subMeta = SUBMISSION_PROGRESS_LABELS[
                  r.submitted ? 'SUBMITTED' : 'NOT_SUBMITTED'
                ] ?? { label: '', tone: 'text-slate-600' };
                return (
                  <div
                    key={r.executionId}
                    className="p-4 flex items-center justify-between gap-4 hover:bg-slate-50/70"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-sm font-medium text-slate-900 truncate">
                        {r.projectName} · {r.activityTitle}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono">{r.projectCode}</span>
                        <span aria-hidden="true">·</span>
                        <span>{r.stageName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums font-mono">
                          第 {r.depth} 次评审（本轮上限 {r.scoreCap ?? '不设'}）
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={subMeta.tone}>
                          {subMeta.label}
                          {r.submittedAt ? `（${formatDateTime(r.submittedAt)}）` : ''}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate(`/executions/${r.executionId}/score`)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-blue-200 bg-blue-50 text-xs font-medium text-blue-700 hover:bg-blue-100 whitespace-nowrap shrink-0"
                    >
                      {r.submitted ? '查看或重新提交' : '去打分'}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* BIZ_ADMIN Todos */}
        {canOrchestrate ? (
          <section className="card overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                业务管理员待办（筹备中 / 打分监控）
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {todos.waitingOrPreparing.length + todos.scoringInFlight.length} 项
              </span>
            </div>
            {loading ? (
              <div className="p-5 flex items-center gap-2">
                <div className="skeleton w-12 h-4 rounded"></div>
                <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
                  正在加载...
                </div>
              </div>
            ) : todos.waitingOrPreparing.length === 0 && todos.scoringInFlight.length === 0 ? (
              <div className="p-8 flex flex-col items-center gap-2">
                <div className="skeleton w-16 h-4 rounded"></div>
                <div className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                  暂无筹备中或进行中的评审节点。
                </div>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {todos.scoringInFlight.map((e) => {
                  const allSubmitted = e.expertTotal > 0 && e.expertSubmitted >= e.expertTotal;
                  return (
                    <div
                      key={e.executionId}
                      className="p-4 flex items-center justify-between gap-4 hover:bg-slate-50/70"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="text-sm font-medium text-slate-900 truncate">
                          {e.projectName} · {e.activityTitle}（第 {e.depth} 次评审）
                        </div>
                        <div className="text-xs text-slate-500 tabular-nums">
                          {e.stageName} · 专家进度 {e.expertSubmitted} / {e.expertTotal}
                          {allSubmitted && (
                            <span className="ml-2 text-emerald-700 font-medium">
                              全部已提交，可出分
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate(`/executions/${e.executionId}/manage`)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        <ClipboardCheck className="w-3.5 h-3.5" />
                        {allSubmitted ? '去出分' : '监控进度'}
                      </button>
                    </div>
                  );
                })}
                {todos.waitingOrPreparing.map((e) => (
                  <div
                    key={e.executionId}
                    className="p-4 flex items-center justify-between gap-4 hover:bg-slate-50/70"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-sm font-medium text-slate-900 truncate">
                        筹备中节点：{e.projectName} · {e.activityTitle}（第 {e.depth} 次评审）
                      </div>
                      <div className="text-xs text-slate-500">
                        阶段 {e.stageName} · 已选专家 {e.expertTotal} 位
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate(`/activities/${e.activityId}`)}
                      className="px-3 py-1.5 rounded-md border border-blue-200 bg-blue-50 text-xs font-medium text-blue-700 hover:bg-blue-100 whitespace-nowrap shrink-0"
                    >
                      去编排启动
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : (
          <section className="card p-6 flex flex-col justify-center space-y-2">
            <div className="text-sm font-semibold text-slate-900">我的角色职责</div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {scoreBlind
                ? '您当前为系统管理员：负责人员账号与角色矩阵、组织字典、AI 模型端点接入与安全运维。为严守盲评边界，系统已对系统管理员屏蔽所有评审分值及专家意见。'
                : '您可在「项目与阶段治理」中查看有权限的项目活动进展及已出分结果；若被分配为跨行业评审专家，请在左侧「待我打分的评审」中独立完成评价与提交。'}
            </p>
          </section>
        )}
      </div>

      {/* Notifications Inbox */}
      <section className="card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold text-slate-900">站内待办与系统通知</h2>
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => setFilterUnread(false)}
                className={`px-2.5 py-1 text-xs rounded transition-colors ${!filterUnread ? 'bg-white text-slate-900 shadow-xs font-medium' : 'text-slate-600'}`}
              >
                全部
              </button>
              <button
                type="button"
                onClick={() => setFilterUnread(true)}
                className={`px-2.5 py-1 text-xs rounded transition-colors ${filterUnread ? 'bg-white text-slate-900 shadow-xs font-medium' : 'text-slate-600'}`}
              >
                仅未读
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={markAllRead}
            className="inline-flex items-center gap-1.5 text-xs text-slate-600 hover:text-slate-900 whitespace-nowrap"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            全部标记已读
          </button>
        </div>

        {notificationList.error ? (
          <div className="p-10 text-center text-xs text-red-700">{notificationList.error}</div>
        ) : notifications.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Inbox className="w-6 h-6 text-slate-300 mx-auto" />
            <div className="text-xs text-slate-500">暂无站内通知</div>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {notifications.map((n) => (
              <div
                key={n.id}
                className={`px-5 py-3.5 flex items-start justify-between gap-4 ${n.isRead ? 'bg-white' : 'bg-blue-50/30'}`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-sm ${n.isRead ? 'font-normal text-slate-700' : 'font-semibold text-slate-900'}`}
                    >
                      {n.title}
                    </span>
                    {!n.isRead && (
                      <span className="text-[11px] font-medium text-blue-700">未读</span>
                    )}
                  </div>
                  {n.content && <p className="text-xs text-slate-500">{n.content}</p>}
                  <div className="text-[11px] font-mono tabular-nums text-slate-400">
                    {formatDateTime(n.createdAt)}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!n.isRead && (
                    <button
                      type="button"
                      onClick={() => markRead(n.id)}
                      className="px-2.5 py-1 rounded border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                    >
                      已读
                    </button>
                  )}
                  {n.targetUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!n.isRead) void markRead(n.id);
                        if (n.targetUrl) onNavigate(n.targetUrl);
                      }}
                      className="px-2.5 py-1 rounded border border-slate-200 text-xs text-blue-700 hover:bg-blue-50 whitespace-nowrap"
                    >
                      前往处理
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
