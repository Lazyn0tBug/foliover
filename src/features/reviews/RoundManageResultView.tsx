import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  RotateCcw,
  Sparkles,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { apiFetch, formatDateTime } from '../../lib/api.ts';
import { ROUND_STATUS_META, SUBMISSION_PROGRESS_LABELS } from '../../lib/labels.ts';

/**
 * V2 Reserved Slot: AI Opinion Summary Assistant Slot (DOC-06 §5.1)
 */
function OpinionSummarySlot() {
  return (
    <div className="border border-dashed border-slate-300 bg-slate-50/70 rounded-lg p-4 text-xs text-slate-500 flex items-center gap-3">
      <Sparkles className="w-4 h-4 text-slate-400 shrink-0" />
      <div>
        <div className="font-medium text-slate-700">评审意见 AI 智能汇总草稿插槽（V2 启用）</div>
        <div className="mt-0.5">V2 启用后，可根据出分结果与全部专家意见自动归纳共性问题与整改建议草稿，由业务管理员确认使用。</div>
      </div>
    </div>
  );
}

export function RoundManageResultView({
  roundId,
  mode,
  currentUser,
  onBack,
  onNavigate,
}: {
  roundId: string;
  mode: 'manage' | 'result';
  currentUser: any;
  onBack: () => void;
  onNavigate: (r: string) => void;
}) {
  const [roundInfo, setRoundInfo] = useState<any | null>(null);
  const [progress, setProgress] = useState<any | null>(null);
  const [resultData, setResultData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [returnTarget, setReturnTarget] = useState<any | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<any | null>(null);
  const [showVoidModal, setShowVoidModal] = useState(false);
  const [summaryComment, setSummaryComment] = useState('');
  const [completing, setCompleting] = useState(false);

  const isBizAdmin = currentUser.platformRole === 'BIZ_ADMIN';

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const info = await apiFetch<any>(`/rounds/${roundId}`);
      setRoundInfo(info);

      if (info.status === 'SCORING') {
        if (!isBizAdmin) {
          throw new Error('专家仍在打分中，出分前不可查看得分结果');
        }
        const prog = await apiFetch<any>(`/rounds/${roundId}/progress`);
        setProgress(prog);
        setResultData(null);
      } else {
        const resData = await apiFetch<any>(`/rounds/${roundId}/result`);
        setResultData(resData);
        setProgress(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [roundId, mode]);

  const handleCompleteRound = async () => {
    setCompleting(true);
    setError(null);
    try {
      await apiFetch(`/rounds/${roundId}/complete`, {
        method: 'POST',
        body: JSON.stringify({ summaryComment }),
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : '出分失败');
    } finally {
      setCompleting(false);
    }
  };

  if (loading && !roundInfo) {
    return <div className="p-8 text-xs text-slate-400">正在加载评审数据...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900">
            <ArrowLeft className="w-3.5 h-3.5" /> 返回项目看板
          </button>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-xl font-semibold text-slate-900">
              {roundInfo?.projectName} · {roundInfo?.taskTitle}（第 {roundInfo?.roundNo} 次评审）
            </h1>
            {roundInfo && (
              <span className={`text-xs font-medium ${ROUND_STATUS_META[roundInfo.status]?.tone ?? ''}`}>
                {ROUND_STATUS_META[roundInfo.status]?.label ?? roundInfo.status}
              </span>
            )}
          </div>
          {roundInfo && (
            <div className="text-xs text-slate-500 tabular-nums">
              节点 {roundInfo.stageName} · 模板 {roundInfo.rubricName} ({roundInfo.rubricVersion}) · 本次满分阈值 {roundInfo.scoreCap} · 合格线 {roundInfo.passScore}
            </div>
          )}
        </div>

        {resultData && (
          <div className="flex items-center gap-2 shrink-0">
            <a
              href={`/api/v1/rounds/${roundId}/export`}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5" /> 导出 Excel 结果表
            </a>
            {isBizAdmin && resultData.status === 'COMPLETED' && (
              <button
                type="button"
                onClick={() => setShowVoidModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-200 bg-red-50 text-xs font-medium text-red-700 hover:bg-red-100"
              >
                <RotateCcw className="w-3.5 h-3.5" /> 撤回评审结果
              </button>
            )}
          </div>
        )}
      </div>

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">{error}</div>}

      {/* SCORING MODE: Progress & Corrections (NO SCORES SHOWN) */}
      {progress && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">专家打分进度监控</h2>
                <p className="text-[11px] text-slate-500 mt-0.5">打分隔离期仅展示状态与退回次数，出分后才公开分项与总分</p>
              </div>
              <span className="text-xs font-medium text-slate-700">
                {progress.allSubmitted ? '全部有效专家已提交' : '等待专家提交中'}
              </span>
            </div>

            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">专家姓名</th>
                  <th className="py-3 px-4">所属部门 / 行业</th>
                  <th className="py-3 px-4">分配状态</th>
                  <th className="py-3 px-4">打分进度</th>
                  <th className="py-3 px-4">退回次数</th>
                  <th className="py-3 px-4">提交时间</th>
                  <th className="py-3 px-4 text-right">纠错操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {progress.experts.map((exp: any) => {
                  const pMeta = SUBMISSION_PROGRESS_LABELS[exp.progressStatus] ?? { label: exp.progressStatus, tone: '' };
                  return (
                    <tr key={exp.assignmentId} className={exp.assignStatus === 'REPLACED' ? 'bg-slate-50/60 text-slate-400' : ''}>
                      <td className="py-3 px-4 font-medium text-slate-900">{exp.displayName}</td>
                      <td className="py-3 px-4">{exp.deptCode} · {exp.industryCode}</td>
                      <td className="py-3 px-4">
                        {exp.assignStatus === 'REPLACED' ? `已更换（${exp.replaceReason}）` : '有效分配'}
                      </td>
                      <td className={`py-3 px-4 ${pMeta.tone}`}>{pMeta.label}</td>
                      <td className="py-3 px-4 font-mono tabular-nums">{exp.returnCount}</td>
                      <td className="py-3 px-4 font-mono tabular-nums">{formatDateTime(exp.submittedAt)}</td>
                      <td className="py-3 px-4 text-right space-x-2">
                        {exp.assignStatus === 'ASSIGNED' && exp.progressStatus === 'SUBMITTED' && (
                          <button
                            type="button"
                            onClick={() => setReturnTarget(exp)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                          >
                            <RotateCcw className="w-3 h-3" /> 退回修改
                          </button>
                        )}
                        {exp.assignStatus === 'ASSIGNED' && exp.progressStatus !== 'SUBMITTED' && (
                          <button
                            type="button"
                            onClick={() => setReplaceTarget(exp)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                          >
                            <UserX className="w-3 h-3" /> 更换专家
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Complete Round Panel */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">执行出分与合格判定</h3>
            <div>
              <label className="block text-xs text-slate-600 mb-1">综合评审结论备注（选填）</label>
              <textarea
                rows={2}
                value={summaryComment}
                onChange={(e) => setSummaryComment(e.target.value)}
                placeholder="可填写本次评审会议或 PMO 补充结论..."
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-xs text-slate-500">
                出分规则：全部有效专家总分算术平均（四舍五入 2 位小数）→ 按第 {roundInfo.roundNo} 次满分阈值 {roundInfo.scoreCap} 截断 → 与合格线 {roundInfo.passScore} 比较
              </span>
              <button
                type="button"
                disabled={!progress.allSubmitted || completing}
                onClick={handleCompleteRound}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
              >
                <CheckCircle2 className="w-4 h-4" />
                {completing ? '正在出分...' : '确认出分'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* COMPLETED / VOIDED MODE: Score Comparison Matrix */}
      {resultData && (
        <div className="space-y-6">
          {resultData.status === 'VOIDED' && (
            <div className="p-4 rounded-lg border border-slate-300 bg-slate-100 text-xs text-slate-700">
              <span className="font-semibold">本次评审结果已撤回作废（不计次数）：</span>
              {resultData.voidReason}
            </div>
          )}

          {/* Score Summary Strip */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4 bg-white border border-slate-200 rounded-lg p-5">
            <div>
              <div className="text-xs text-slate-500">专家算术平均分</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">{resultData.avgScore}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">第 {resultData.roundNo} 次满分阈值</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">{resultData.scoreCap}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">最终得分 {resultData.isCapped ? '（已触发截断）' : ''}</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-blue-700 mt-1">{resultData.finalScore}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">合格线</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">{resultData.passScore}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">评审判定</div>
              <div className={`text-xl font-bold mt-1.5 ${resultData.isPassed ? 'text-emerald-700' : 'text-red-700'}`}>
                {resultData.isPassed ? '合格' : '不合格'}
              </div>
            </div>
          </div>

          <OpinionSummarySlot />

          {/* Comparison Matrix */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">专家 × 评分项得分对比表</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="py-3 px-4">维度 / 评分项</th>
                    <th className="py-3 px-4 text-right">满分</th>
                    <th className="py-3 px-4 text-right">均分</th>
                    {resultData.experts.map((e: any) => (
                      <th key={e.userId} className="py-3 px-4 text-right">
                        {e.displayName}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {resultData.rubric.dimensions.map((dim: any) => (
                    <>
                      <tr key={dim.dimensionId} className="bg-slate-50/70 font-semibold text-slate-900">
                        <td className="py-2.5 px-4">{dim.title}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{dim.maxScore}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {resultData.dimensionAverages.find((d: any) => d.dimensionId === dim.dimensionId)?.avgScore ?? 0}
                        </td>
                        {resultData.experts.map((e: any) => {
                          const dimScore = e.scores.dimensions
                            .find((d: any) => d.dimensionId === dim.dimensionId)
                            ?.items.reduce((a: number, b: any) => a + b.score, 0) ?? 0;
                          return (
                            <td key={e.userId} className="py-2.5 px-4 text-right font-mono tabular-nums">
                              {dimScore}
                            </td>
                          );
                        })}
                      </tr>
                      {dim.items.map((item: any) => {
                        const avg = resultData.itemAverages.find((i: any) => i.itemId === item.itemId)?.avgScore ?? 0;
                        return (
                          <tr key={item.itemId} className="hover:bg-slate-50/50">
                            <td className="py-2.5 px-4 pl-8 text-slate-700">{item.title}</td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">{item.maxScore}</td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-blue-700 font-medium">{avg}</td>
                            {resultData.experts.map((e: any) => {
                              const it = e.scores.dimensions
                                .find((d: any) => d.dimensionId === dim.dimensionId)
                                ?.items.find((x: any) => x.itemId === item.itemId);
                              return (
                                <td key={e.userId} className="py-2.5 px-4 text-right font-mono tabular-nums">
                                  <div>{it?.score ?? 0}</div>
                                  {it?.comment && (
                                    <div className="text-[11px] text-slate-500 font-sans text-left mt-0.5 max-w-[200px] ml-auto">
                                      {it.comment}
                                    </div>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </>
                  ))}
                  <tr className="bg-slate-100/80 font-bold text-slate-900">
                    <td className="py-3 px-4">个人总分合计</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">100</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700">{resultData.avgScore}</td>
                    {resultData.experts.map((e: any) => (
                      <td key={e.userId} className="py-3 px-4 text-right font-mono tabular-nums">
                        {e.totalScore}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Expert Overall Comments */}
          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
            <div className="px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">全部专家综合评审意见</h2>
            </div>
            {resultData.experts.map((e: any) => (
              <div key={e.userId} className="p-5 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900">{e.displayName}</span>
                  <span className="font-mono tabular-nums text-slate-600">总分 {e.totalScore} 分</span>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">{e.overallComment || '（无综合文字意见）'}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modals */}
      {returnTarget && (
        <ReasonModal
          title={`退回专家评分：${returnTarget.displayName}`}
          description="退回后该专家的评分状态恢复为草稿，其需修改后重新提交；退回操作将写入不可篡改审计日志（不含分数）。"
          confirmText="确认退回修改"
          onClose={() => setReturnTarget(null)}
          onConfirm={async (reason) => {
            await apiFetch(`/rounds/${roundId}/submissions/${returnTarget.submissionId}/return`, {
              method: 'POST',
              body: JSON.stringify({ reason }),
            });
            setReturnTarget(null);
            await loadData();
          }}
        />
      )}

      {replaceTarget && (
        <ReplaceExpertModal
          roundId={roundId}
          taskId={roundInfo.taskId}
          oldExpert={replaceTarget}
          existingUserIds={progress.experts.map((e: any) => e.userId)}
          onClose={() => setReplaceTarget(null)}
          onReplaced={async () => {
            setReplaceTarget(null);
            await loadData();
          }}
        />
      )}

      {showVoidModal && (
        <ReasonModal
          title="撤回本次评审结果"
          description="撤回后本次评审作废且不计次数，评审任务结果恢复到上一次；若因此导致节点不再完成或项目恢复推进，流程将自动同步回退。"
          confirmText="确认撤回评审结果"
          danger
          onClose={() => setShowVoidModal(false)}
          onConfirm={async (reason) => {
            await apiFetch(`/rounds/${roundId}/withdraw`, {
              method: 'POST',
              body: JSON.stringify({ reason }),
            });
            setShowVoidModal(false);
            onNavigate(`/projects/${roundInfo.projectId}`);
          }}
        />
      )}
    </div>
  );
}

function ReasonModal({
  title,
  description,
  confirmText,
  danger = false,
  onClose,
  onConfirm,
}: {
  title: string;
  description: string;
  confirmText: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError('原因不能为空');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">{description}</p>
        {error && <div className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
        <form onSubmit={handleConfirm} className="space-y-4">
          <textarea
            rows={3}
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="请填写操作原因（必填，将永久写入审计日志）"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-300 text-xs">
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`px-4 py-2 rounded-lg text-xs font-medium text-white disabled:opacity-60 ${
                danger ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              {submitting ? '提交中...' : confirmText}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ReplaceExpertModal({
  roundId,
  taskId,
  oldExpert,
  existingUserIds,
  onClose,
  onReplaced,
}: {
  roundId: string;
  taskId: string;
  oldExpert: any;
  existingUserIds: string[];
  onClose: () => void;
  onReplaced: () => void;
}) {
  const [candidates, setCandidates] = useState<any[]>([]);
  const [newUserId, setNewUserId] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    void apiFetch<{ candidates: any[] }>(`/tasks/${taskId}/expert-candidates`).then((d) => {
      const avail = d.candidates.filter((c) => !existingUserIds.includes(c.userId));
      setCandidates(avail);
      if (avail.length > 0) setNewUserId(avail[0].userId);
    });
  }, [taskId]);

  const handleReplace = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/rounds/${roundId}/experts/${oldExpert.userId}/replace`, {
        method: 'POST',
        body: JSON.stringify({ newUserId, reason }),
      });
      onReplaced();
    } catch (err) {
      setError(err instanceof Error ? err.message : '更换专家失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">更换评审专家：{oldExpert.displayName}</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        {error && <div className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
        <form onSubmit={handleReplace} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">选择替补专家（已过滤同行业人员）</label>
            <select
              value={newUserId}
              onChange={(e) => setNewUserId(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs bg-white"
            >
              {candidates.map((c) => (
                <option key={c.userId} value={c.userId}>
                  {c.displayName} ({c.industryCode} · 待评 {c.pendingCount})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">更换原因（必填）</label>
            <textarea
              rows={2}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="例如：专家临时出差无法按时参评"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-300 text-xs">
              取消
            </button>
            <button
              type="submit"
              disabled={submitting || !newUserId}
              className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white disabled:opacity-60"
            >
              <UserCheck className="w-3.5 h-3.5" /> 确认更换
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
