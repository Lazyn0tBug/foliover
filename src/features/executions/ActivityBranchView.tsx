import { useState } from 'react';
import { ArrowLeft, Edit3, Plus } from 'lucide-react';
import type { MaterialRef } from '../../../packages/domain/src/research/types.ts';
import * as executionsApi from '../../api/executions.ts';
import { ACTIVITY_STATUS_META } from '../../lib/labels.ts';
import { PreparingExecutionEditor } from './PreparingExecutionEditor.tsx';
import { EditActivityModal, RevokeModal } from './ActivityModals.tsx';
import { useCurrentUser } from '../../app/session.tsx';
import { can, isScoreBlind } from '../../app/permissions.ts';
import { Notice } from '../../components/Notice.tsx';
import { canCreateNextExecution, inFlightExecutions } from './branch/activity-branch.ts';
import { useActivityBranch } from './branch/useActivityBranch.ts';
import { DependencyNotice, MaterialsPanel, ReviewRulePanel } from './branch/ActivityPanels.tsx';
import { ExecutionTimeline } from './branch/ExecutionTimeline.tsx';
import { AdvisoryTag } from '../review-models/AdvisoryTag.tsx';

interface ActivityBranchViewProps {
  activityId: string;
  onNavigate: (route: string) => void;
}

/**
 * 活动分支页：页头、依赖提示、材料与重评策略、筹备编辑器、执行时间线与弹窗。
 * 规则在 branch/activity-branch.ts，数据读写在 branch/useActivityBranch.ts，
 * 各区块展示在 branch/ 下的组件里；本组件只管界面状态与组装。
 */
export function ActivityBranchView({ activityId, onNavigate }: ActivityBranchViewProps) {
  const currentUser = useCurrentUser();
  const canEditActivity = can(currentUser, 'ACTIVITY_MANAGE');
  const canOrchestrate = can(currentUser, 'EXECUTION_ORCHESTRATE');
  const scoreBlind = isScoreBlind(currentUser);

  const {
    data,
    rubrics,
    loading,
    error,
    setError,
    banner,
    setBanner,
    creatingExec,
    reload,
    createExecution,
  } = useActivityBranch(activityId, canOrchestrate);

  const [showEditModal, setShowEditModal] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<{
    exec: executionsApi.ActivityExecution;
    preparing: boolean;
  } | null>(null);

  if (loading && !data) {
    return <div className="p-8 text-xs text-slate-400">正在加载活动时间线与分支结构...</div>;
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => onNavigate('/projects')}
          className="inline-flex items-center gap-1 text-xs text-slate-600"
        >
          <ArrowLeft className="w-4 h-4" /> 返回项目列表
        </button>
        <Notice>{error ?? '活动不存在'}</Notice>
      </div>
    );
  }

  const { activity, project, dependencyActivity, reviewSpec, reviewRule, rubricMeta } = data;
  const aMeta = ACTIVITY_STATUS_META[activity.status] ?? {
    label: activity.status,
    tone: 'text-slate-700',
  };
  const materials: MaterialRef[] = Array.isArray(activity.materials) ? activity.materials : [];
  const executions = data.executions ?? [];
  const { preparing: preparingExec, hasInFlight } = inFlightExecutions(executions);
  const showCreate = canCreateNextExecution(activity.status, canOrchestrate, hasInFlight);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => onNavigate(`/projects/${project.id}`)}
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> 返回 {project.name}
          </button>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold text-slate-900">{activity.title}</h1>
            <span className={`text-xs font-medium ${aMeta.tone}`}>{aMeta.label}</span>
            {reviewRule?.nature === 'ADVISORY' && <AdvisoryTag />}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-mono">{project.projectCode}</span>
            <span aria-hidden="true">·</span>
            <span>所属阶段：{activity.stageName}</span>
            <span aria-hidden="true">·</span>
            <span>项目行业：{project.industryCode}</span>
            {rubricMeta && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1.5">
                  <span>默认评分模型：{rubricMeta.name}</span>
                  {rubricMeta.kind === 'REVIEW' && !rubricMeta.frozen && (
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded border border-amber-300 bg-amber-50 text-[11px] font-medium text-amber-800">
                      临时基线
                    </span>
                  )}
                </span>
              </>
            )}
          </div>
          {activity.description && (
            <p className="text-xs text-slate-600 max-w-3xl pt-1">{activity.description}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canEditActivity && (
            <button
              type="button"
              onClick={() => setShowEditModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Edit3 className="w-3.5 h-3.5" /> 编辑活动 / 材料 / 依赖
            </button>
          )}
          {showCreate && (
            <button
              type="button"
              disabled={creatingExec}
              onClick={() => void createExecution(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
            >
              <Plus className="w-3.5 h-3.5" />
              {creatingExec ? '正在创建...' : '创建筹备评审节点 (PREPARING)'}
            </button>
          )}
        </div>
      </div>

      {/* Dependency Alert */}
      {dependencyActivity && (
        <DependencyNotice dependencyActivity={dependencyActivity} onNavigate={onNavigate} />
      )}

      {error && <Notice>{error}</Notice>}
      {banner && <Notice tone="success">{banner}</Notice>}

      {/* Activity Configuration & Materials */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <MaterialsPanel materials={materials} />
        <ReviewRulePanel rule={reviewRule} />
      </div>

      {/* Parallel Preparing Workspace */}
      {canOrchestrate && preparingExec && (
        <PreparingExecutionEditor
          key={preparingExec.id}
          projectId={activity.projectId}
          execution={preparingExec}
          dependencyPassed={!dependencyActivity || dependencyActivity.status === 'PASSED'}
          rubricLocked={Boolean(activity.reviewId)}
          rubrics={rubrics}
          taskExperts={data.taskExperts ?? []}
          reviewId={activity.reviewId ?? null}
          onNavigate={onNavigate}
          onUpdated={async (msg) => {
            setBanner(msg);
            await reload();
          }}
          onError={setError}
        />
      )}

      {/* Branching Linked-List Execution Timeline */}
      <ExecutionTimeline
        executions={executions}
        viewer={{ canOrchestrate, scoreBlind, userId: currentUser.id }}
        onNavigate={onNavigate}
        onRevoke={(exec, preparing) => setRevokeTarget({ exec, preparing })}
      />

      {showEditModal && (
        <EditActivityModal
          activity={activity}
          reviewSpec={reviewSpec}
          rubrics={rubrics}
          projectId={project.id}
          onClose={() => setShowEditModal(false)}
          onSaved={async () => {
            setShowEditModal(false);
            setBanner('活动属性、材料与依赖关系已保存。');
            await reload();
          }}
        />
      )}

      {revokeTarget && (
        <RevokeModal
          exec={revokeTarget.exec}
          preparing={revokeTarget.preparing}
          onClose={() => setRevokeTarget(null)}
          onConfirm={async (reason) => {
            await executionsApi.revokeExecution(revokeTarget.exec.id, { reason });
            setRevokeTarget(null);
            setBanner('已作废，保留记录，不占评审次数。');
            await reload();
          }}
        />
      )}
    </div>
  );
}
