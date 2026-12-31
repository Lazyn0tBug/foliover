import { ArrowRight, GitBranch } from 'lucide-react';
import type { ProjectActivity } from '../../../api/projects.ts';
import {
  ACTIVITY_STATUS_META,
  EXECUTION_LIFECYCLE_META,
  EXECUTION_OUTCOME_META,
} from '../../../lib/labels.ts';
import { StatusBadge, type StatusTone } from '../../../components/StatusBadge.tsx';
import {
  activityMaterials,
  currentExecutionActions,
  materialCounts,
  type StageGroup,
} from './project-detail.ts';

function activityTone(status: string): StatusTone {
  if (status === 'PASSED') return 'success';
  if (status === 'FAILED_FINAL') return 'danger';
  if (status === 'FAILED_RETRYABLE') return 'warn';
  if (status === 'IN_PROGRESS') return 'primary';
  return 'neutral';
}

/** 按五个环节分组的评审项列表（DOC-10 P7/P8：去除「环节 1/2」序号与大段说明文字） */
export function StageBoard({
  groups,
  activities,
  currentStageCode,
  canManageReviews,
  viewer,
  onNavigate,
}: {
  groups: StageGroup[];
  activities: ProjectActivity[];
  currentStageCode: string | null | undefined;
  canManageReviews: boolean;
  viewer: { scoreBlind: boolean; canOrchestrate: boolean };
  onNavigate: (route: string) => void;
}) {
  return (
    <section className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">各环节评审项</h2>
        <span className="text-xs font-mono tabular-nums text-slate-400">
          共 {activities.length} 项
        </span>
      </div>

      <div className="space-y-3">
        {groups.map(({ stage, activities: stageActs }) => {
          const isCurrentStage = currentStageCode === stage.stageCode;
          return (
            <div
              key={stage.stageCode}
              className={`bg-white rounded-xl border overflow-hidden ${
                isCurrentStage ? 'border-blue-300 ring-1 ring-blue-100' : 'border-slate-200'
              }`}
            >
              <div className="px-5 py-2.5 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="text-sm font-semibold text-slate-900">{stage.name}</span>
                  {isCurrentStage && <StatusBadge tone="primary">当前</StatusBadge>}
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  {stageActs.length} 项
                </span>
              </div>

              {stageActs.length === 0 ? (
                <div className="px-5 py-3.5 text-xs text-slate-400">暂无评审项</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {stageActs.map((act) => (
                    <ActivityRow
                      key={act.id}
                      act={act}
                      actions={currentExecutionActions(act.currentExecutionSummary, viewer)}
                      scoreBlind={viewer.scoreBlind}
                      showReviewLink={canManageReviews}
                      onNavigate={onNavigate}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ActivityRow({
  act,
  actions,
  scoreBlind,
  showReviewLink,
  onNavigate,
}: {
  act: ProjectActivity;
  actions: ReturnType<typeof currentExecutionActions>;
  scoreBlind: boolean;
  showReviewLink: boolean;
  onNavigate: (route: string) => void;
}) {
  const aMeta = ACTIVITY_STATUS_META[act.status] ?? {
    label: act.status,
    tone: 'text-slate-600',
  };
  const mats = materialCounts(activityMaterials(act));
  const curExec = act.currentExecutionSummary;
  const execLifeMeta = curExec ? EXECUTION_LIFECYCLE_META[curExec.lifecycleStatus] : null;
  const execOutcomeMeta = curExec?.outcome ? EXECUTION_OUTCOME_META[curExec.outcome] : null;

  return (
    <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/70">
      <div className="min-w-0 space-y-1 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate(`/activities/${act.id}`)}
            className="text-sm font-semibold text-slate-900 hover:text-blue-700 text-left"
          >
            {act.title}
          </button>
          <StatusBadge tone={activityTone(act.status)}>{aMeta.label}</StatusBadge>
          {act.reviewId && showReviewLink && (
            <button
              type="button"
              onClick={() => onNavigate(`/reviews/${act.reviewId}`)}
              className="text-[11px] text-blue-600 hover:underline"
            >
              所属评审
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
          <span>材料 {mats.total} 份</span>
          {curExec && (
            <span className="tabular-nums">
              第 {curExec.depth} 轮 · {execLifeMeta?.label ?? curExec.lifecycleStatus}
              {execOutcomeMeta ? `（${execOutcomeMeta.label}）` : ''}
              {!scoreBlind && curExec.finalScore !== null && curExec.finalScore !== undefined
                ? ` · ${curExec.finalScore} 分`
                : ''}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {actions.manage && curExec && (
          <button
            type="button"
            onClick={() => onNavigate(`/executions/${curExec.id}/manage`)}
            className="px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-xs font-medium text-blue-700 hover:bg-blue-100 whitespace-nowrap"
          >
            进度与出分
          </button>
        )}
        {actions.viewResult && curExec && (
          <button
            type="button"
            onClick={() => onNavigate(`/executions/${curExec.id}/result`)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            查看结果
          </button>
        )}
        <button
          type="button"
          onClick={() => onNavigate(`/activities/${act.id}`)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
        >
          <GitBranch className="w-3.5 h-3.5" />
          详情
          <ArrowRight className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
}
