import { useState } from 'react';
import { ArrowLeft, RotateCcw } from 'lucide-react';
import { DownloadButton } from '../../components/DownloadButton.tsx';
import * as executionsApi from '../../api/executions.ts';
import { EXECUTION_LIFECYCLE_META, EXECUTION_OUTCOME_META } from '../../lib/labels.ts';
import { ReasonModal, ReplaceExpertModal } from './ExecutionResultModals.tsx';
import { useCurrentUser } from '../../app/session.tsx';
import { can } from '../../app/permissions.ts';
import { Notice } from '../../components/Notice.tsx';
import { submissionSummary, type ProgressExpert } from './result/execution-result.ts';
import { useExecutionResult } from './result/useExecutionResult.ts';
import { ScoringProgressPanel } from './result/ScoringProgressPanel.tsx';
import { ResultSummary } from './result/ResultSummary.tsx';
import { ScoreRecordTable } from './result/ScoreRecordTable.tsx';
import { ExpertComments } from './result/ExpertComments.tsx';
import { ConfirmationPanel } from './result/ConfirmationPanel.tsx';

/**
 * 评审执行结果页：页头、按状态切换的三种主体（筹备中 / 打分进度 / 出分结果）与弹窗。
 * 规则在 result/execution-result.ts，数据读写在 result/useExecutionResult.ts，
 * 各区块展示在 result/ 下的组件里；本组件只管界面状态与组装。
 */
export function ExecutionResultView({
  execId,
  mode,
  onBack,
  onNavigate,
}: {
  execId: string;
  mode: 'manage' | 'result';
  onBack: () => void;
  onNavigate: (r: string) => void;
}) {
  const canOrchestrate = can(useCurrentUser(), 'EXECUTION_ORCHESTRATE');
  const { execInfo, progress, resultData, loading, error, completing, reload, complete } =
    useExecutionResult(execId, mode, canOrchestrate);

  const [replaceTarget, setReplaceTarget] = useState<ProgressExpert | null>(null);
  const [showRevokeModal, setShowRevokeModal] = useState(false);
  const [summaryComment, setSummaryComment] = useState('');

  if (loading && !execInfo) {
    return <div className="p-8 text-xs text-slate-400">正在加载评审执行信息...</div>;
  }

  const exec = execInfo?.execution;
  const activity = execInfo?.activity;
  const project = execInfo?.project;
  const session = resultData?.session ?? execInfo?.session ?? null;
  const lifeMeta = exec ? EXECUTION_LIFECYCLE_META[exec.lifecycleStatus] : null;
  const outMeta = exec?.outcome ? EXECUTION_OUTCOME_META[exec.outcome] : null;

  const overall = resultData?.overallScore ?? null;
  const rubricSnapshot = resultData?.execution?.rubricSnapshot ?? exec?.rubricSnapshot;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> 返回
            </button>
            {activity && (
              <button
                type="button"
                onClick={() => onNavigate(`/activities/${activity.id}`)}
                className="text-xs text-blue-600 hover:underline"
              >
                活动时间线 ({activity.title})
              </button>
            )}
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-xl font-semibold text-slate-900">
              {project?.name} · {activity?.title}（D{exec?.depth}#{exec?.sequenceNo}）
            </h1>
            {lifeMeta && (
              <span className={`text-xs font-medium ${lifeMeta.tone}`}>{lifeMeta.label}</span>
            )}
            {outMeta && (
              <span className={`text-xs font-medium ${outMeta.tone}`}>· {outMeta.label}</span>
            )}
            {exec?.isRevoked && (
              <span className="text-xs font-medium text-slate-500">· 已作废</span>
            )}
          </div>
          {exec && activity && (
            <div className="text-xs text-slate-500 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>
                阶段 {activity.stageName} · 本轮上限 {exec.scoreCap ?? '不设上限'}
                {exec.rubricSnapshot?.verdictRule?.passScore !== undefined
                  ? ` · 及格线 ${exec.rubricSnapshot.verdictRule.passScore}`
                  : ''}
              </span>
              {session && (
                <span className="inline-flex items-center px-2 py-0.5 rounded border border-blue-200 bg-blue-50 text-blue-700 font-medium">
                  评审会：{session.title}
                  {session.location ? ` · ${session.location}` : ''}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {resultData && !resultData.abortedBeforeCompletion && (
            <DownloadButton
              path={executionsApi.executionExportPath(execId)}
              fallbackName="评审结果.xlsx"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              导出 Excel (.xlsx)
            </DownloadButton>
          )}
          {canOrchestrate &&
            resultData &&
            !exec?.isRevoked &&
            exec?.lifecycleStatus === 'COMPLETED' && (
              <button
                type="button"
                onClick={() => setShowRevokeModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-200 bg-red-50 text-xs font-medium text-red-700 hover:bg-red-100"
              >
                <RotateCcw className="w-3.5 h-3.5" /> 作废评审结果
              </button>
            )}
        </div>
      </div>

      {error && <Notice>{error}</Notice>}

      {exec?.lifecycleStatus === 'PREPARING' && activity && (
        <div className="card p-6 text-xs text-slate-700 flex items-center justify-between">
          <span>
            该执行节点尚处于「筹备中
            (PREPARING)」，请在评审中确认评分模型、在活动详情页完成专家编排后启动。
          </span>
          <button
            type="button"
            onClick={() => onNavigate(`/activities/${activity.id}`)}
            className="px-3 py-1.5 rounded btn-primary font-medium"
          >
            前往筹备工作区
          </button>
        </div>
      )}

      {progress && (
        <ScoringProgressPanel
          execId={execId}
          progress={progress}
          summaryComment={summaryComment}
          onSummaryCommentChange={setSummaryComment}
          completing={completing}
          onComplete={() => void complete(summaryComment)}
          onReplace={setReplaceTarget}
          onUploaded={reload}
        />
      )}

      {resultData && (
        <div className="space-y-4">
          {resultData.execution?.isRevoked && (
            <div className="p-4 rounded-lg border border-slate-300 bg-slate-100 text-xs text-slate-700">
              <span className="font-semibold">
                {resultData.abortedBeforeCompletion
                  ? '本次评审没有出分即已作废（未生成正式成绩，不占评审次数）：'
                  : '本次评审结果已作废（不占评审次数）：'}
              </span>
              {resultData.revokeReason}
            </div>
          )}

          {overall && <ConfirmationPanel execId={execId} result={resultData} onChanged={reload} />}

          {overall && (
            <>
              <ResultSummary overall={overall} rubric={rubricSnapshot} />
              {rubricSnapshot && (
                <ScoreRecordTable
                  rubric={rubricSnapshot}
                  overall={overall}
                  experts={resultData.experts}
                />
              )}
              <ExpertComments experts={resultData.experts} />
            </>
          )}
        </div>
      )}

      {/* Modals */}
      {replaceTarget && activity && (
        <ReplaceExpertModal
          execId={execId}
          activityId={activity.id}
          oldExpert={replaceTarget}
          existingUserIds={submissionSummary(progress?.experts ?? []).activeUserIds}
          onClose={() => setReplaceTarget(null)}
          onReplaced={async () => {
            setReplaceTarget(null);
            await reload();
          }}
        />
      )}

      {showRevokeModal && (
        <ReasonModal
          title="作废本次评审结果"
          description="作废后这一次保留记录、不占评审次数，评审项的状态按其余有效的评审重新推出。"
          confirmText="确认作废"
          danger
          onClose={() => setShowRevokeModal(false)}
          onConfirm={async (reason) => {
            await executionsApi.revokeExecution(execId, { reason });
            setShowRevokeModal(false);
            if (activity) onNavigate(`/activities/${activity.id}`);
            else await reload();
          }}
        />
      )}
    </div>
  );
}
