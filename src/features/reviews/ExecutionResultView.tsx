import { Fragment, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  RotateCcw,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { DownloadButton } from '../../components/DownloadButton.tsx';
import {
  describeItemRule,
  type HybridRubricSchemaDTO,
  type ItemScoreDTO,
  type OverallItemScoreDTO,
  type OverallScoreDTO,
} from '../../../packages/rubric-core/src/index.ts';
import { apiFetch, formatDateTime } from '../../lib/api.ts';
import {
  EXECUTION_LIFECYCLE_META,
  EXECUTION_OUTCOME_META,
  ITEM_SOURCE_LABELS,
  ITEM_TYPE_LABELS,
  SUBMISSION_PROGRESS_LABELS,
  formatObjectiveCounts,
} from '../../lib/labels.ts';
import { errorMessage } from '../../lib/errors.ts';

/** 总体评分中一项的显示文字 */
function overallCell(it: OverallItemScoreDTO | undefined): string {
  if (!it) return '—';
  // v7.2：填「/」的客观项：计分项按不适用时得分计，通过项不参与判定
  if (it.notApplicable) {
    return it.itemType === 'SCORE' ? `不适用（按 ${it.score ?? 0} 分计）` : '不适用';
  }
  if (it.itemType === 'SCORE')
    return `${it.score ?? '—'}${it.maxScore !== undefined ? ` / ${it.maxScore}` : ''}`;
  if (it.itemType === 'PASS_FAIL') {
    const label = it.passed ? '通过' : '不通过';
    return it.votes ? `${label}（${it.votes.passed}/${it.votes.total} 票通过）` : label;
  }
  return '';
}

/** 专家评分中一项的显示文字 */
function expertCell(itemType: string, entry: ItemScoreDTO | undefined): string {
  if (!entry) return '—';
  if (itemType === 'SCORE') return entry.score !== undefined ? `${entry.score}` : '—';
  if (itemType === 'PASS_FAIL') return entry.passed ? '通过' : '不通过';
  return '';
}

export function ExecutionResultView({
  execId,
  mode,
  currentUser,
  onBack,
  onNavigate,
}: {
  execId: string;
  mode: 'manage' | 'result';
  currentUser: any;
  onBack: () => void;
  onNavigate: (r: string) => void;
}) {
  const [execInfo, setExecInfo] = useState<any | null>(null);
  const [progress, setProgress] = useState<any | null>(null);
  const [resultData, setResultData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [replaceTarget, setReplaceTarget] = useState<any | null>(null);
  const [showRevokeModal, setShowRevokeModal] = useState<'ABORT' | 'LEAF' | null>(null);
  const [summaryComment, setSummaryComment] = useState('');
  const [completing, setCompleting] = useState(false);

  const isBizAdmin = currentUser.platformRole === 'BIZ_ADMIN';

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const info = await apiFetch<any>(`/executions/${execId}`);
      setExecInfo(info);
      const exec = info.execution;

      if (!exec.isRevoked && exec.lifecycleStatus === 'SCORING') {
        if (!isBizAdmin) {
          throw new Error('评审仍在进行中，出分前禁止查看他人评分或汇总结果');
        }
        const prog = await apiFetch<any>(`/executions/${execId}/progress`);
        setProgress(prog);
        setResultData(null);
      } else if (exec.lifecycleStatus === 'PREPARING') {
        setProgress(null);
        setResultData(null);
      } else {
        const resData = await apiFetch<any>(`/executions/${execId}/result`);
        setResultData(resData);
        setProgress(null);
      }
    } catch (err) {
      setError(errorMessage(err, '加载评审执行数据失败'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [execId, mode]);

  const handleCompleteExecution = async () => {
    setCompleting(true);
    setError(null);
    try {
      await apiFetch(`/executions/${execId}/complete`, {
        method: 'POST',
        body: JSON.stringify({ summaryComment }),
      });
      await loadData();
    } catch (err) {
      setError(errorMessage(err, '执行汇总出分失败'));
    } finally {
      setCompleting(false);
    }
  };

  if (loading && !execInfo) {
    return <div className="p-8 text-xs text-slate-400">正在加载评审执行信息...</div>;
  }

  const exec = execInfo?.execution;
  const activity = execInfo?.activity;
  const project = execInfo?.project;
  const lifeMeta = exec ? EXECUTION_LIFECYCLE_META[exec.lifecycleStatus] : null;
  const outMeta = exec?.outcome ? EXECUTION_OUTCOME_META[exec.outcome] : null;

  const activeAssigned = (progress?.experts ?? []).filter(
    (e: any) => e.assignStatus === 'ASSIGNED',
  );
  const submittedCount = activeAssigned.filter((e: any) => e.submitted).length;
  const allSubmitted = activeAssigned.length > 0 && submittedCount === activeAssigned.length;

  const overall: OverallScoreDTO | null = resultData?.overallScore ?? null;
  const rubricSnapshot: HybridRubricSchemaDTO | undefined =
    resultData?.execution?.rubricSnapshot ?? exec?.rubricSnapshot;

  return (
    <div className="space-y-6">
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
              <span className="text-xs font-medium text-slate-500">· 已撤回作废</span>
            )}
          </div>
          {exec && activity && (
            <div className="text-xs text-slate-500 tabular-nums">
              阶段 {activity.stageName} · 本轮上限 {exec.scoreCap ?? '不设上限'}
              {exec.rubricSnapshot?.verdictRule?.passScore !== undefined
                ? ` · 及格线 ${exec.rubricSnapshot.verdictRule.passScore}`
                : ''}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {progress && isBizAdmin && (
            <button
              type="button"
              onClick={() => setShowRevokeModal('ABORT')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-200 bg-red-50 text-xs font-medium text-red-700 hover:bg-red-100"
            >
              <RotateCcw className="w-3.5 h-3.5" /> 中止并撤回本次评审
            </button>
          )}
          {resultData && !resultData.abortedBeforeCompletion && (
            <DownloadButton
              path={`/executions/${execId}/export`}
              fallbackName="评审结果.xlsx"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              导出 Excel (.xlsx)
            </DownloadButton>
          )}
          {isBizAdmin &&
            resultData &&
            !exec?.isRevoked &&
            exec?.lifecycleStatus === 'COMPLETED' && (
              <button
                type="button"
                onClick={() => setShowRevokeModal('LEAF')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-200 bg-red-50 text-xs font-medium text-red-700 hover:bg-red-100"
              >
                <RotateCcw className="w-3.5 h-3.5" /> 撤回评审结果
              </button>
            )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
          {error}
        </div>
      )}

      {exec?.lifecycleStatus === 'PREPARING' && activity && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 text-xs text-slate-700 flex items-center justify-between">
          <span>
            该执行节点尚处于「筹备中
            (PREPARING)」，请在评审中确认评分模型、在活动详情页完成专家编排后启动。
          </span>
          <button
            type="button"
            onClick={() => onNavigate(`/activities/${activity.id}`)}
            className="px-3 py-1.5 rounded bg-blue-600 text-white font-medium"
          >
            前往筹备工作区
          </button>
        </div>
      )}

      {/* SCORING MODE: Blind Progress Monitor */}
      {progress && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  专家打分进度监控（盲评隔离）
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  出分前只显示是否提交与提交时间，不显示任何打分或意见；专家出分前可自行重新提交
                </p>
              </div>
              <span
                className={`text-xs font-medium ${allSubmitted ? 'text-emerald-700' : 'text-slate-600'}`}
              >
                {allSubmitted
                  ? '全部有效专家已提交'
                  : `已提交 ${submittedCount} / ${activeAssigned.length}`}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">专家姓名</th>
                    <th className="py-3 px-4">所属部门 / 行业</th>
                    <th className="py-3 px-4">指派状态</th>
                    <th className="py-3 px-4">填报进度</th>
                    <th className="py-3 px-4">提交时间</th>
                    <th className="py-3 px-4 text-right">纠错操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {progress.experts.map((exp: any) => {
                    const pKey = exp.submitted ? 'SUBMITTED' : 'NOT_SUBMITTED';
                    const pMeta = SUBMISSION_PROGRESS_LABELS[pKey] ?? {
                      label: pKey,
                      tone: 'text-slate-500',
                    };
                    return (
                      <tr
                        key={exp.assignmentId}
                        className={
                          exp.assignStatus === 'REPLACED' ? 'bg-slate-50/60 text-slate-400' : ''
                        }
                      >
                        <td className="py-3 px-4 font-medium text-slate-900">{exp.displayName}</td>
                        <td className="py-3 px-4 font-mono">
                          {exp.deptCode} · {exp.industryCode}
                        </td>
                        <td className="py-3 px-4">
                          {exp.assignStatus === 'REPLACED'
                            ? `已更换（${exp.replaceReason}）`
                            : '有效指派'}
                        </td>
                        <td className={`py-3 px-4 ${pMeta.tone}`}>{pMeta.label}</td>
                        <td className="py-3 px-4 font-mono tabular-nums">
                          {formatDateTime(exp.submittedAt)}
                        </td>
                        <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                          {exp.assignStatus === 'ASSIGNED' && !exp.submitted && (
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
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">汇总出分</h3>
            <div>
              <label className="block text-xs text-slate-600 mb-1">综合评审结论备注（选填）</label>
              <textarea
                rows={2}
                value={summaryComment}
                onChange={(e) => setSummaryComment(e.target.value)}
                placeholder="可填写会议或 PMO 补充说明..."
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <span className="text-xs text-slate-500">
                主观得分取专家打分的平均，客观项抄录录入结果，加总后按本轮上限截断再与及格线比较；任一通过项不通过即不通过
              </span>
              <button
                type="button"
                disabled={!allSubmitted || completing}
                onClick={handleCompleteExecution}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
              >
                <CheckCircle2 className="w-4 h-4" />
                {completing ? '正在计算汇总裁决...' : '确认汇总出分'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* COMPLETED / REVOKED RESULT MODE */}
      {resultData && (
        <div className="space-y-6">
          {resultData.execution?.isRevoked && (
            <div className="p-4 rounded-lg border border-slate-300 bg-slate-100 text-xs text-slate-700">
              <span className="font-semibold">
                {resultData.abortedBeforeCompletion
                  ? '本次评审已在打分阶段中止撤回（未生成正式成绩，不消耗有效重评次数）：'
                  : '本次评审结果已末端撤回作废（不消耗有效重评次数）：'}
              </span>
              {resultData.revokeReason}
            </div>
          )}

          {overall && (
            <>
              {/* 结论条 */}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-4 bg-white border border-slate-200 rounded-lg p-5">
                <div>
                  <div className="text-xs text-slate-500">结论</div>
                  <div
                    className={`text-xl font-bold mt-1 ${overall.outcome === 'PASSED' ? 'text-emerald-700' : 'text-red-700'}`}
                  >
                    {EXECUTION_OUTCOME_META[overall.outcome]?.label ?? overall.outcome}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">通过项</div>
                  <div
                    className={`text-lg font-bold mt-1.5 ${overall.failedPassItemIds.length === 0 ? 'text-emerald-700' : 'text-red-700'}`}
                  >
                    {overall.failedPassItemIds.length === 0
                      ? '全部通过'
                      : `${overall.failedPassItemIds.length} 项不通过`}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">主观得分 / 客观得分 / 加分</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1.5">
                    {overall.subjectiveScore} / {overall.objectiveScore} / {overall.bonusScore}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">
                    最终得分{' '}
                    {overall.capped
                      ? `（总分 ${overall.totalScore}，按本轮上限 ${overall.scoreCap} 截断）`
                      : overall.maxScoreSum !== null
                        ? `（总满分 ${overall.maxScoreSum}）`
                        : ''}
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-blue-700 mt-1">
                    {overall.finalScore ?? '—'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">及格线</div>
                  <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {overall.passScore ?? '—'}
                  </div>
                </div>
              </div>

              {overall.failedPassItemIds.length > 0 && rubricSnapshot && (
                <div className="p-4 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    未通过的通过项：
                    {rubricSnapshot.dimensions
                      .flatMap((d) => d.items)
                      .filter((it) => overall.failedPassItemIds.includes(it.itemId))
                      .map((it) => it.title)
                      .join('、')}
                  </span>
                </div>
              )}

              {/* 打分记录表：各专家评分是总体评分的子列 */}
              {rubricSnapshot && (
                <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200">
                    <h2 className="text-sm font-semibold text-slate-900">打分记录表</h2>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                          <th className="py-3 px-4">维度 / 评估项</th>
                          <th className="py-3 px-4">来源 · 种类 · 规则</th>
                          {resultData.experts.map((e: any) => (
                            <th key={e.userId} className="py-3 px-4 text-right">
                              {e.displayName}
                            </th>
                          ))}
                          <th className="py-3 px-4 text-right">总体</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {rubricSnapshot.dimensions.map((dim) => (
                          <Fragment key={dim.dimensionId}>
                            <tr className="bg-slate-50/70 font-semibold text-slate-900">
                              <td className="py-2.5 px-4" colSpan={3 + resultData.experts.length}>
                                {dim.title}
                                {dim.maxScore ? (
                                  <span className="ml-2 font-normal text-slate-500">
                                    满分 {dim.maxScore}
                                  </span>
                                ) : null}
                              </td>
                            </tr>
                            {dim.items.map((item) => {
                              const ov = overall.items.find((x) => x.itemId === item.itemId);
                              const itemType = ov?.itemType ?? 'TEXT';
                              const isObjective = item.scoring.method === 'OBJECTIVE';
                              const failed = overall.failedPassItemIds.includes(item.itemId);
                              return (
                                <tr key={item.itemId} className="hover:bg-slate-50/50 align-top">
                                  <td className="py-2.5 px-4 pl-8 text-slate-800">
                                    <div>{item.title}</div>
                                    {item.bonus && (
                                      <span className="text-[11px] font-medium text-violet-700">
                                        加分项
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-4 text-slate-600">
                                    <div>
                                      {ITEM_SOURCE_LABELS[ov?.source ?? 'SUBJECTIVE']} ·{' '}
                                      {ITEM_TYPE_LABELS[itemType] ?? itemType}
                                    </div>
                                    <div className="text-[11px] text-slate-400">
                                      {describeItemRule(item)}
                                    </div>
                                  </td>
                                  {resultData.experts.map((e: any) => {
                                    const entry: ItemScoreDTO | undefined = (
                                      e.score?.items ?? []
                                    ).find((r: ItemScoreDTO) => r.itemId === item.itemId);
                                    return (
                                      <td
                                        key={e.userId}
                                        className="py-2.5 px-4 text-right font-mono tabular-nums"
                                      >
                                        {isObjective ? (
                                          <span className="text-slate-300">—</span>
                                        ) : (
                                          <div
                                            className={
                                              itemType === 'PASS_FAIL'
                                                ? entry?.passed
                                                  ? 'text-emerald-700'
                                                  : 'text-red-700'
                                                : ''
                                            }
                                          >
                                            {expertCell(itemType, entry)}
                                          </div>
                                        )}
                                        {entry?.comment && (
                                          <div className="text-[11px] text-slate-600 font-sans text-left mt-0.5 max-w-[200px] ml-auto">
                                            {entry.comment}
                                          </div>
                                        )}
                                      </td>
                                    );
                                  })}
                                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                                    <div
                                      className={
                                        ov?.notApplicable
                                          ? 'text-slate-500 font-semibold'
                                          : itemType === 'PASS_FAIL'
                                            ? failed
                                              ? 'text-red-700 font-semibold'
                                              : 'text-emerald-700 font-semibold'
                                            : 'text-blue-700 font-semibold'
                                      }
                                    >
                                      {overallCell(ov)}
                                    </div>
                                    {ov?.counts && (
                                      <div className="text-[11px] text-slate-500 font-sans">
                                        {formatObjectiveCounts(
                                          ov.counts,
                                          item.scoring.method === 'OBJECTIVE'
                                            ? item.scoring.unit
                                            : undefined,
                                        )}
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </Fragment>
                        ))}
                        <tr className="bg-slate-100/80 font-bold text-slate-900">
                          <td className="py-3 px-4">合计</td>
                          <td className="py-3 px-4 text-slate-500 font-normal">
                            专家列为个人主观打分（含加分项）
                          </td>
                          {resultData.experts.map((e: any) => (
                            <td
                              key={e.userId}
                              className="py-3 px-4 text-right font-mono tabular-nums"
                            >
                              {sumScores(e.score?.items)}
                            </td>
                          ))}
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700">
                            {overall.totalScore ?? '—'}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 专家总体评语 */}
              <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
                <div className="px-5 py-3.5">
                  <h2 className="text-sm font-semibold text-slate-900">专家总体评语</h2>
                </div>
                {resultData.experts.map((e: any) => (
                  <div key={e.userId} className="p-5 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-900">
                        {e.displayName} ({e.deptCode} · {e.industryCode})
                      </span>
                      <span className="font-mono tabular-nums text-slate-500">
                        提交于 {formatDateTime(e.submittedAt)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 leading-relaxed">
                      {e.overallComment || '（无总体评语）'}
                    </p>
                  </div>
                ))}
              </div>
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
          existingUserIds={progress.experts
            .filter((e: any) => e.assignStatus === 'ASSIGNED')
            .map((e: any) => e.userId)}
          onClose={() => setReplaceTarget(null)}
          onReplaced={async () => {
            setReplaceTarget(null);
            await loadData();
          }}
        />
      )}

      {showRevokeModal && (
        <ReasonModal
          title={showRevokeModal === 'ABORT' ? '中止并撤回打分中节点' : '撤回本次评审结果'}
          description="撤回后本执行节点标记为已撤回作废旁枝（不消耗有效重评次数），活动状态按剩余有效主链自动重新投影。"
          confirmText="确认撤回"
          danger
          onClose={() => setShowRevokeModal(null)}
          onConfirm={async (reason) => {
            await apiFetch(`/executions/${execId}/revoke`, {
              method: 'POST',
              body: JSON.stringify({ reason }),
            });
            setShowRevokeModal(null);
            if (activity) onNavigate(`/activities/${activity.id}`);
            else await loadData();
          }}
        />
      )}
    </div>
  );
}

function sumScores(items: ItemScoreDTO[] | undefined): number | string {
  const nums = (items ?? []).map((r) => r.score).filter((v): v is number => typeof v === 'number');
  if (nums.length === 0) return '—';
  return Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100;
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
      setError(errorMessage(err, '操作失败'));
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
        {error && (
          <div className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}
        <form onSubmit={handleConfirm} className="space-y-4">
          <textarea
            rows={3}
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="请填写操作原因（必填，永久写入审计日志）"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 text-xs"
            >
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
  execId,
  activityId,
  oldExpert,
  existingUserIds,
  onClose,
  onReplaced,
}: {
  execId: string;
  activityId: string;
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
    void apiFetch<any[]>(`/activities/${activityId}/expert-candidates`).then((list) => {
      const avail = (Array.isArray(list) ? list : []).filter(
        (c) => !existingUserIds.includes(c.userId),
      );
      setCandidates(avail);
      if (avail.length > 0) setNewUserId(avail[0].userId);
    });
  }, [activityId]);

  const handleReplace = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/executions/${execId}/experts/${oldExpert.userId}/replace`, {
        method: 'POST',
        body: JSON.stringify({ newUserId, reason }),
      });
      onReplaced();
    } catch (err) {
      setError(errorMessage(err, '更换专家失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">
            更换评审专家：{oldExpert.displayName}
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        {error && (
          <div className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}
        <form onSubmit={handleReplace} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              选择替补专家（已按回避规则过滤）
            </label>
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
            <label className="block text-xs font-medium text-slate-700 mb-1">
              更换原因（必填）
            </label>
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
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 text-xs"
            >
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
