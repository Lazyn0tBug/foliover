import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import {
  ACTIVITY_STATUS_META,
  EXECUTION_LIFECYCLE_META,
  EXECUTION_OUTCOME_META,
} from '../../lib/labels.ts';
import { AnalysisPanel } from './AnalysisPanel.tsx';
import { errorMessage } from '../../../packages/domain/src/common/errors.ts';

/**
 * v6 P4.5：单项目结果看板。按研发阶段列出评审结果时间线，意见按轮次汇总（每轮只含本轮）。
 * 打分中的轮次也列出已提交专家的明细，未提交的不显示；已废止的轮次只显示原因。明细不署名。
 * P4.6：业务管理员可在此生成本项目的 AI 分析。
 */

interface Round {
  executionId: string;
  depth: number;
  lifecycleStatus: string;
  isRevoked: boolean;
  revokeReason: string | null;
  outcome: string | null;
  finalScore: number | null;
  passScore: number | null;
  completedAt: string | null;
  summaryComment: string | null;
  progress: { assigned: number; submitted: number } | null;
  details: Array<{
    no: number;
    totalScore: number | null;
    comment: string;
    submittedAt: string | null;
  }>;
  opinions: string[];
}

interface ProjectDashboard {
  project: { id: string; projectCode: string; name: string; batchName: string | null };
  progress: { stageCode: string | null; label: string };
  stages: Array<{
    stageCode: string;
    stageName: string;
    items: Array<{
      activityId: string;
      title: string;
      status: string;
      review: { id: string; reviewCode: string; title: string } | null;
      rounds: Round[];
    }>;
  }>;
}

function RoundCard({ round }: { round: Round }) {
  let label: string;
  let tone: string;
  if (round.isRevoked) {
    label = EXECUTION_OUTCOME_META.REVOKED!.label;
    tone = EXECUTION_OUTCOME_META.REVOKED!.tone;
  } else if (round.outcome) {
    label = EXECUTION_OUTCOME_META[round.outcome]?.label ?? round.outcome;
    tone = EXECUTION_OUTCOME_META[round.outcome]?.tone ?? '';
  } else {
    label = EXECUTION_LIFECYCLE_META[round.lifecycleStatus]?.label ?? round.lifecycleStatus;
    tone = EXECUTION_LIFECYCLE_META[round.lifecycleStatus]?.tone ?? '';
  }
  return (
    <div className="border border-slate-200 rounded-lg p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-medium text-slate-800">第 {round.depth} 轮</span>
        <span className={tone}>{label}</span>
        {round.finalScore !== null && (
          <span className="tabular-nums text-slate-600">
            得分 {round.finalScore}
            {round.passScore !== null ? `（及格线 ${round.passScore}）` : ''}
          </span>
        )}
        {round.completedAt && (
          <span className="text-slate-400">{round.completedAt.slice(0, 10)}</span>
        )}
        {round.progress && (
          <span className="tabular-nums text-slate-600">
            已提交 {round.progress.submitted}/{round.progress.assigned} 人
          </span>
        )}
      </div>
      {round.isRevoked && round.revokeReason && (
        <p className="text-xs text-slate-500">废止原因：{round.revokeReason}</p>
      )}
      {round.summaryComment && (
        <p className="text-xs text-slate-700">结论：{round.summaryComment}</p>
      )}
      {round.progress && round.progress.submitted > 0 && round.details.length === 0 && (
        <p className="text-xs text-slate-500">你是本轮评审专家，本轮明细在出分后可看。</p>
      )}
      {round.details.length > 0 && (
        <ul className="space-y-1 text-xs text-slate-600">
          {round.details.map((d) => (
            <li key={d.no} className="flex gap-2">
              <span className="shrink-0 text-slate-500">
                专家 {d.no}
                {d.totalScore !== null ? `（${d.totalScore} 分）` : ''}
              </span>
              <span>{d.comment || '未填写总体意见'}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ProjectDashboardView({
  projectId,
  canAnalyze,
  onBack,
}: {
  projectId: string;
  /** 业务管理员可生成本项目的 AI 分析。 */
  canAnalyze: boolean;
  onBack: () => void;
}) {
  const [data, setData] = useState<ProjectDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setData(await apiFetch<ProjectDashboard>(`/dashboard/projects/${projectId}`));
      } catch (err) {
        setError(errorMessage(err, '加载项目看板失败'));
      }
    })();
  }, [projectId]);

  return (
    <div className="space-y-5">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> 返回
      </button>
      {error && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
          {error}
        </div>
      )}
      {data && (
        <>
          <div className="space-y-1">
            <h1 className="text-xl font-semibold text-slate-900">{data.project.name}</h1>
            <div className="flex flex-wrap gap-2 text-xs text-slate-500">
              <span className="font-mono">{data.project.projectCode}</span>
              <span aria-hidden="true">·</span>
              <span>{data.project.batchName ?? '未分批'}</span>
              <span aria-hidden="true">·</span>
              <span className="text-blue-700">{data.progress.label}</span>
            </div>
          </div>
          {data.stages.length === 0 && (
            <p className="text-xs text-slate-500">这个项目还没有评审。</p>
          )}
          {canAnalyze && data.stages.length > 0 && (
            <AnalysisPanel scope={{ type: 'PROJECT', projectId }} />
          )}
          <ol className="space-y-4">
            {data.stages.map((stage) => (
              <li key={stage.stageCode} className="bg-white border border-slate-200 rounded-xl">
                <h2 className="px-4 py-3 border-b border-slate-100 text-sm font-semibold text-slate-800">
                  {stage.stageName}
                </h2>
                <div className="p-4 space-y-4">
                  {stage.items.map((item) => {
                    const meta = ACTIVITY_STATUS_META[item.status];
                    return (
                      <div key={item.activityId} className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-medium text-slate-800">
                            {item.review
                              ? `${item.review.reviewCode} ${item.review.title}`
                              : item.title}
                          </span>
                          <span className={meta?.tone ?? ''}>{meta?.label ?? item.status}</span>
                        </div>
                        {item.rounds.length === 0 ? (
                          <p className="text-xs text-slate-500">尚未开评。</p>
                        ) : (
                          <div className="space-y-2">
                            {item.rounds.map((r) => (
                              <RoundCard key={r.executionId} round={r} />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
