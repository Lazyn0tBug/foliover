import { ArrowRight, Layers, Settings } from 'lucide-react';
import { formatDateTime } from '../../lib/api.ts';
import type * as inbox from '../../api/inbox.ts';
import type { WorkspaceSummary } from '../../api/views.ts';
import { SUBMISSION_PROGRESS_LABELS } from '../../lib/labels.ts';
import { Notice } from '../../components/Notice.tsx';
import { StatusBadge } from '../../components/StatusBadge.tsx';

export function SysOpsHome({
  greeting,
  displayName,
  opsSummary,
  error,
  onNavigate,
}: {
  greeting: string;
  displayName: string;
  opsSummary: WorkspaceSummary['opsSummary'] | null;
  error: string | null;
  onNavigate: (route: string) => void;
}) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            {greeting}，{displayName}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">系统运维与模型配置</p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('/admin')}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
        >
          <Settings className="w-3.5 h-3.5" />
          进入系统管理
        </button>
      </div>

      {error && <Notice>{error}</Notice>}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">已启用模型</div>
          <div className="text-2xl font-bold tabular-nums text-slate-900">
            {opsSummary ? opsSummary.activeModels : '—'}
            {opsSummary && (
              <span className="text-xs font-normal text-slate-400 ml-1">
                / {opsSummary.totalModels}
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('/admin')}
          className="bg-white border border-slate-200 rounded-xl p-5 text-left hover:border-blue-300 transition-colors flex items-center justify-between"
        >
          <div>
            <div className="text-sm font-semibold text-slate-900">账号、组织与审计</div>
            <div className="text-xs text-slate-500 mt-1">管理用户、模型端点与运行日志</div>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-400" />
        </button>
      </div>
    </div>
  );
}

export function ProjectSetSnapshotGrid({
  projectSets,
  onNavigate,
}: {
  projectSets: WorkspaceSummary['projectSetSnapshots'];
  onNavigate: (route: string) => void;
}) {
  if (projectSets.length === 0) return null;
  return (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold text-slate-500">项目集概览</h2>
        <button
          type="button"
          onClick={() => onNavigate('/projects')}
          className="text-xs text-blue-600 hover:underline"
        >
          全部项目
        </button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {projectSets.slice(0, 6).map((ps) => {
          const activeStages = ps.stageCounts.filter((s) => s.count > 0);
          return (
            <button
              key={ps.id}
              type="button"
              onClick={() => onNavigate(`/project-sets/${ps.id}/tasks`)}
              className="bg-white border border-slate-200 rounded-xl p-4 text-left hover:border-blue-300 hover:shadow-xs transition-all space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 truncate">{ps.name}</div>
                  <div className="text-[11px] font-mono text-slate-400 mt-0.5">{ps.code}</div>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-600 shrink-0">
                  {ps.totalProjects} 项
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                {activeStages.length > 0 ? (
                  activeStages.map((s) => (
                    <span key={s.stageCode} className="tabular-nums">
                      {s.name} {s.count}
                    </span>
                  ))
                ) : (
                  <span className="text-slate-400">暂无在研项目</span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function MyProjectsGrid({
  projects,
  onNavigate,
}: {
  projects: WorkspaceSummary['myProjects'];
  onNavigate: (route: string) => void;
}) {
  if (projects.length === 0) return null;
  return (
    <section className="space-y-2.5">
      <h2 className="text-xs font-semibold text-slate-500">我负责的项目</h2>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {projects.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onNavigate(`/projects/${p.id}`)}
            className="bg-white border border-slate-200 rounded-xl p-4 text-left hover:border-blue-300 transition-colors space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 truncate">{p.name}</span>
              <StatusBadge tone="primary">{p.stageLabel}</StatusBadge>
            </div>
            <div className="text-[11px] font-mono text-slate-400">{p.projectCode}</div>
            <div className="text-xs text-slate-600 line-clamp-1">{p.reason}</div>
            {p.nextGate && (
              <div className="text-[11px] text-slate-400 inline-flex items-center gap-1">
                <Layers className="w-3 h-3" />
                下一步：{p.nextGate}
              </div>
            )}
          </button>
        ))}
      </div>
    </section>
  );
}

export function ScoringTodosSection({
  items,
  loading,
  onNavigate,
}: {
  items: inbox.TodoSummary['myScoringExecutions'];
  loading: boolean;
  onNavigate: (route: string) => void;
}) {
  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-900">待我打分</h2>
        <span className="text-xs font-mono tabular-nums text-slate-400">{items.length} 项</span>
      </div>
      {loading ? (
        <div className="p-6 text-xs text-slate-400">正在加载…</div>
      ) : items.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-400">暂无待打分评审</div>
      ) : (
        <div className="divide-y divide-slate-100">
          {items.map((r) => {
            const subMeta = SUBMISSION_PROGRESS_LABELS[
              r.submitted ? 'SUBMITTED' : 'NOT_SUBMITTED'
            ] ?? { label: '', tone: 'text-slate-600' };
            return (
              <div
                key={r.executionId}
                className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="text-sm font-medium text-slate-900 truncate">
                    {r.projectName} · {r.activityTitle}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono">{r.projectCode}</span>
                    <span>·</span>
                    <span>{r.stageName}</span>
                    <span>·</span>
                    <span className="tabular-nums">第 {r.depth} 轮</span>
                    <span>·</span>
                    <span className={subMeta.tone}>
                      {subMeta.label}
                      {r.submittedAt ? `（${formatDateTime(r.submittedAt)}）` : ''}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(`/executions/${r.executionId}/score`)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-xs font-medium text-blue-700 hover:bg-blue-100 whitespace-nowrap shrink-0"
                >
                  {r.submitted ? '查看或修改' : '去打分'}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
