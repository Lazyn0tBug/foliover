import { ArrowRight, GitBranch, Link2, Plus } from 'lucide-react';
import type { ProjectActivity } from '../../../api/projects.ts';
import {
  ACTIVITY_STATUS_META,
  EXECUTION_LIFECYCLE_META,
  EXECUTION_OUTCOME_META,
} from '../../../lib/labels.ts';
import {
  activityMaterials,
  currentExecutionActions,
  materialCounts,
  type StageGroup,
} from './project-detail.ts';

/** 按有序阶段分组的活动看板 */
export function StageBoard({
  groups,
  activities,
  currentStageCode,
  canEditProject,
  canManageActivities,
  canManageReviews,
  viewer,
  onSwitchStage,
  onCreateActivity,
  onNavigate,
}: {
  groups: StageGroup[];
  /** 项目全部活动：算总数、查前置依赖 */
  activities: ProjectActivity[];
  currentStageCode: string | null | undefined;
  canEditProject: boolean;
  canManageActivities: boolean;
  canManageReviews: boolean;
  viewer: { scoreBlind: boolean; canOrchestrate: boolean };
  onSwitchStage: (stageCode: string) => void;
  onCreateActivity: (stageCode: string) => void;
  onNavigate: (route: string) => void;
}) {
  const activityById = new Map(activities.map((a) => [a.id, a]));
  const activityCount = activities.length;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">按有序阶段分组的活动看板</h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            每个阶段可灵活挂接 0
            至多个评审活动；同阶段或跨阶段活动间支持声明前置依赖，且允许并行筹备待启动节点
          </p>
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-500">
          {groups.length} 个阶段 · {activityCount} 项活动
        </span>
      </div>

      <div className="space-y-4">
        {groups.map(({ stage, activities: stageActs }) => {
          const isCurrentStage = currentStageCode === stage.stageCode;
          return (
            <div
              key={stage.stageCode}
              className={`bg-white rounded-lg border overflow-hidden ${
                isCurrentStage ? 'border-blue-300 ring-1 ring-blue-100' : 'border-slate-200'
              }`}
            >
              <div className="px-5 py-3 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs tabular-nums text-slate-400">
                    STAGE {String(stage.sortOrder).padStart(2, '0')}
                  </span>
                  <span className="text-sm font-semibold text-slate-900">{stage.name}</span>
                  <span className="font-mono text-[11px] text-slate-500">{stage.stageCode}</span>
                  {isCurrentStage && (
                    <span className="text-xs font-medium text-blue-700">· 当前关注阶段</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {canEditProject && !isCurrentStage && (
                    <button
                      type="button"
                      onClick={() => onSwitchStage(stage.stageCode)}
                      className="px-2.5 py-1 rounded border border-slate-200 bg-white text-[11px] text-slate-600 hover:bg-slate-50"
                    >
                      设为当前阶段
                    </button>
                  )}
                  {canManageActivities && (
                    <button
                      type="button"
                      onClick={() => onCreateActivity(stage.stageCode)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-200 bg-blue-50 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
                    >
                      <Plus className="w-3 h-3" /> 添加活动
                    </button>
                  )}
                </div>
              </div>

              {stageActs.length === 0 ? (
                <div className="px-5 py-4 text-xs text-slate-400">本阶段暂无活动。</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {stageActs.map((act) => (
                    <ActivityRow
                      key={act.id}
                      act={act}
                      dependency={
                        act.dependsOnActivityId
                          ? activityById.get(act.dependsOnActivityId)
                          : undefined
                      }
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
  dependency: depAct,
  actions,
  scoreBlind,
  showReviewLink,
  onNavigate,
}: {
  act: ProjectActivity;
  dependency: ProjectActivity | undefined;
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
    <div className="p-4 px-5 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/70">
      <div className="min-w-0 space-y-1.5 flex-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate(`/activities/${act.id}`)}
            className="text-sm font-semibold text-slate-900 hover:text-blue-700 text-left"
          >
            {act.title}
          </button>
          <span className={`text-xs font-medium ${aMeta.tone}`}>{aMeta.label}</span>
          {act.reviewId && showReviewLink && (
            <button
              type="button"
              onClick={() => onNavigate(`/reviews/${act.reviewId}`)}
              className="text-[11px] text-blue-700 hover:underline"
            >
              所属评审
            </button>
          )}
          {act.executionCount > 0 && (
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              共 {act.executionCount} 节点（主链 {act.activeChainCount}）
            </span>
          )}
        </div>

        {act.description && <p className="text-xs text-slate-600">{act.description}</p>}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
          <span>
            材料 {mats.total} 份
            {mats.total > 0 ? `（线上 ${mats.online} / 线下说明 ${mats.offline}）` : ''}
          </span>
          {depAct && (
            <span className="inline-flex items-center gap-1 text-slate-600">
              <Link2 className="w-3 h-3" />
              前置依赖：{depAct.title}（
              {ACTIVITY_STATUS_META[depAct.status]?.label ?? depAct.status}）
            </span>
          )}
          {curExec && (
            <span className="font-mono tabular-nums text-slate-700">
              当前分支：D{curExec.depth}#{curExec.sequenceNo} ·{' '}
              {execLifeMeta?.label ?? curExec.lifecycleStatus}
              {execOutcomeMeta ? ` (${execOutcomeMeta.label})` : ''}
              {!scoreBlind && curExec.finalScore !== null && curExec.finalScore !== undefined
                ? ` · 得分 ${curExec.finalScore}`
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
            className="px-2.5 py-1.5 rounded border border-blue-200 bg-blue-50 text-xs font-medium text-blue-700 hover:bg-blue-100 whitespace-nowrap"
          >
            进度监控与出分
          </button>
        )}
        {actions.viewResult && curExec && (
          <button
            type="button"
            onClick={() => onNavigate(`/executions/${curExec.id}/result`)}
            className="px-2.5 py-1.5 rounded border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            查看结果
          </button>
        )}
        <button
          type="button"
          onClick={() => onNavigate(`/activities/${act.id}`)}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
        >
          <GitBranch className="w-3.5 h-3.5" />
          活动与分支时间线
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
