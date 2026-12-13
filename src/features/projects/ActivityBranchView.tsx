import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Link2,
  Play,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type { MaterialRef } from '../../../packages/domain/src/skeleton/types.ts';
import type { RetryPolicyDTO } from '../../../packages/rubric-core/src/index.ts';
import { apiFetch, formatDateTime } from '../../lib/api.ts';
import {
  ACTIVITY_STATUS_META,
  EXECUTION_LIFECYCLE_META,
  EXECUTION_OUTCOME_META,
} from '../../lib/labels.ts';

interface ActivityBranchViewProps {
  activityId: string;
  currentUser: any;
  onNavigate: (route: string) => void;
}

export function ActivityBranchView({
  activityId,
  currentUser,
  onNavigate,
}: ActivityBranchViewProps) {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [rubrics, setRubrics] = useState<any[]>([]);
  const [candidates, setCandidates] = useState<any[]>([]);
  const [showEditModal, setShowEditModal] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<any | null>(null);
  const [creatingExec, setCreatingExec] = useState(false);

  const isBizAdmin = currentUser.platformRole === 'BIZ_ADMIN';
  const isSysAdmin = currentUser.platformRole === 'SYS_ADMIN';

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const detail = await apiFetch<any>(`/activities/${activityId}`);
      setData(detail);
      if (isBizAdmin) {
        const [rubData, candData] = await Promise.all([
          apiFetch<{ items: any[] }>('/rubrics?status=PUBLISHED&pageSize=100'),
          apiFetch<any[]>(`/activities/${activityId}/expert-candidates`),
        ]);
        setRubrics(rubData.items ?? []);
        setCandidates(Array.isArray(candData) ? candData : []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载活动详情失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [activityId, isBizAdmin]);

  const executions: any[] = data?.executions ?? [];

  // Identify active leaf for Leaf-Only Revoke, and identify in-flight PREPARING/SCORING nodes
  const nonRevokedIds = useMemo(
    () => new Set(executions.filter((e) => !e.isRevoked).map((e) => e.id)),
    [executions],
  );
  const parentIdsWithActiveChild = useMemo(() => {
    const s = new Set<string>();
    for (const e of executions) {
      if (!e.isRevoked && e.parentExecutionId) {
        s.add(e.parentExecutionId);
      }
    }
    return s;
  }, [executions]);

  const preparingExec =
    executions.find((e) => !e.isRevoked && e.lifecycleStatus === 'PREPARING') ?? null;
  const scoringExec =
    executions.find((e) => !e.isRevoked && e.lifecycleStatus === 'SCORING') ?? null;
  const hasInFlight = Boolean(preparingExec || scoringExec);

  const canCreateNextExecution = useMemo(() => {
    if (!data || !isBizAdmin || hasInFlight) return false;
    const st = data.activity.status;
    return st === 'PENDING' || st === 'FAILED_RETRYABLE';
  }, [data, isBizAdmin, hasInFlight]);

  const createPreparingNode = async (startImmediately: boolean) => {
    setCreatingExec(true);
    setError(null);
    setBanner(null);
    try {
      const expertIds = startImmediately
        ? candidates.slice(0, Math.min(2, candidates.length)).map((c) => c.userId)
        : [];
      const res = await apiFetch<any>(`/activities/${activityId}/executions`, {
        method: 'POST',
        body: JSON.stringify({
          startImmediately,
          rubricId: data?.reviewSpec?.rubricId ?? undefined,
          expertUserIds: expertIds,
          assignMode: 'MANUAL',
        }),
      });
      setBanner(
        startImmediately
          ? `已创建并正式启动第 ${res.execution.depth} 次评审。`
          : `已创建第 ${res.execution.depth} 次评审「筹备中 (PREPARING)」节点，可在下方并行编排评分体系、材料与专家。`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建执行节点失败');
    } finally {
      setCreatingExec(false);
    }
  };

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
        <div className="p-4 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
          {error ?? '活动不存在'}
        </div>
      </div>
    );
  }

  const { activity, project, dependencyActivity, reviewSpec, rubricMeta } = data;
  const aMeta = ACTIVITY_STATUS_META[activity.status] ?? {
    label: activity.status,
    tone: 'text-slate-700',
  };
  const materials: MaterialRef[] = Array.isArray(activity.materials) ? activity.materials : [];
  const retryPolicy: RetryPolicyDTO | undefined = reviewSpec?.retryPolicy;

  const executionById = new Map(executions.map((e) => [e.id, e]));

  return (
    <div className="space-y-6">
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
                <span>
                  默认评分体系：{rubricMeta.name} ({rubricMeta.version})
                </span>
              </>
            )}
          </div>
          {activity.description && (
            <p className="text-xs text-slate-600 max-w-3xl pt-1">{activity.description}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isBizAdmin && (
            <button
              type="button"
              onClick={() => setShowEditModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Edit3 className="w-3.5 h-3.5" /> 编辑活动 / 材料 / 依赖
            </button>
          )}
          {canCreateNextExecution && (
            <button
              type="button"
              disabled={creatingExec}
              onClick={() => createPreparingNode(false)}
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
        <div
          className={`p-3.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-3 ${
            dependencyActivity.status === 'PASSED'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-amber-300 bg-amber-50 text-amber-900'
          }`}
        >
          <div className="flex items-center gap-2">
            <Link2 className="w-4 h-4 shrink-0" />
            <span>
              本活动声明了前置依赖：
              <span className="font-semibold">{dependencyActivity.title}</span>（当前状态：
              {ACTIVITY_STATUS_META[dependencyActivity.status]?.label ?? dependencyActivity.status}
              ）。
              {dependencyActivity.status !== 'PASSED' &&
                '前置活动通过前，可创建并编辑筹备节点，但无法点击「正式发起打分」。'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate(`/activities/${dependencyActivity.id}`)}
            className="underline font-medium shrink-0"
          >
            查看前置活动
          </button>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
          {error}
        </div>
      )}
      {banner && (
        <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50 text-xs text-emerald-800">
          {banner}
        </div>
      )}

      {/* Activity Configuration & Materials */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              活动材料定义（{materials.length} 份）
            </h2>
            <span className="text-[11px] text-slate-500">
              区分线上外链与线下材料说明，启动时固化快照
            </span>
          </div>
          {materials.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">未登记评审材料</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {materials.map((m) => (
                <div
                  key={m.id}
                  className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <FileText className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-medium text-slate-900">
                        {m.title}
                        {m.versionTag && (
                          <span className="ml-2 font-mono text-slate-400">{m.versionTag}</span>
                        )}
                      </div>
                      {m.description && <div className="text-slate-500">{m.description}</div>}
                    </div>
                  </div>
                  {m.isOnline && m.onlineUrl ? (
                    <a
                      href={m.onlineUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-200 text-blue-700 hover:bg-blue-50 shrink-0"
                    >
                      <ExternalLink className="w-3 h-3" /> 线上访问
                    </a>
                  ) : (
                    <span className="text-[11px] text-slate-500 shrink-0">
                      线下材料（isOnline=false）
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
          <h2 className="text-sm font-semibold text-slate-900">重评与封顶策略</h2>
          <div className="space-y-1.5 text-slate-600">
            <div>
              允许失败重评：
              <span className="font-medium text-slate-900">
                {retryPolicy?.allowRetry ? '是' : '否'}
              </span>
            </div>
            <div>
              最大有效次数：
              <span className="font-mono font-medium text-slate-900">
                {retryPolicy?.maxAttempts ? `${retryPolicy.maxAttempts} 次` : '不限次数'}
              </span>
            </div>
            <div>
              按评审次数封顶：
              <span className="font-mono font-medium text-slate-900">
                {retryPolicy?.attemptScoreCaps?.length
                  ? retryPolicy.attemptScoreCaps.join(' → ')
                  : '不封顶'}
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Parallel Preparing Workspace */}
      {isBizAdmin && preparingExec && (
        <PreparingExecutionEditor
          execution={preparingExec}
          activityId={activityId}
          projectIndustryCode={project.industryCode}
          dependencyPassed={!dependencyActivity || dependencyActivity.status === 'PASSED'}
          rubricLocked={Boolean(activity.reviewId)}
          rubrics={rubrics}
          candidates={candidates}
          onUpdated={async (msg) => {
            setBanner(msg);
            await loadData();
          }}
          onError={setError}
        />
      )}

      {/* Branching Linked-List Execution Timeline */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">分支链表执行时间线</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              撤回操作为只追加旁枝（isRevoked=true，不消耗重评次数）；仅允许撤回当前主链末端节点或打分中节点
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            总节点 {executions.length} · 主链 {nonRevokedIds.size} · 撤回旁枝{' '}
            {executions.length - nonRevokedIds.size}
          </span>
        </div>

        {executions.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            尚未创建评审执行节点。点击右上角「创建筹备评审节点」开始编排评分表与专家组。
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {executions.map((exec) => {
              const lifeMeta = EXECUTION_LIFECYCLE_META[exec.lifecycleStatus] ?? {
                label: exec.lifecycleStatus,
                tone: 'text-slate-600',
              };
              const outMeta = exec.outcome ? EXECUTION_OUTCOME_META[exec.outcome] : null;
              const parent = exec.parentExecutionId
                ? executionById.get(exec.parentExecutionId)
                : null;
              const isLeaf = !exec.isRevoked && !parentIdsWithActiveChild.has(exec.id);
              const canLeafRevoke = isBizAdmin && isLeaf && exec.lifecycleStatus === 'COMPLETED';
              const canAbortScoring =
                isBizAdmin && !exec.isRevoked && exec.lifecycleStatus === 'SCORING';
              const isMyAssignedScoring =
                !isSysAdmin &&
                !exec.isRevoked &&
                exec.lifecycleStatus === 'SCORING' &&
                (exec.experts ?? []).some(
                  (ex: any) => ex.userId === currentUser.id && ex.status === 'ASSIGNED',
                );

              return (
                <div
                  key={exec.id}
                  className={`p-5 flex flex-wrap items-start justify-between gap-4 ${
                    exec.isRevoked ? 'bg-slate-50/70' : 'bg-white'
                  }`}
                >
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5 text-xs">
                      <span className="font-mono font-semibold text-slate-900">
                        D{exec.depth} · 分枝 #{exec.sequenceNo}
                      </span>
                      <span className="text-slate-400">
                        {parent ? `承接自 D${parent.depth}#${parent.sequenceNo}` : '初始根节点'}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className={`font-medium ${lifeMeta.tone}`}>{lifeMeta.label}</span>
                      {outMeta && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span className={`font-medium ${outMeta.tone}`}>{outMeta.label}</span>
                        </>
                      )}
                      {exec.isRevoked && (
                        <span className="font-medium text-slate-500">
                          · 已撤回作废（不计次旁枝）
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
                      <span>
                        评分条目数：
                        {exec.rubricSnapshot?.dimensions?.flatMap((d: any) => d.items).length ??
                          0}{' '}
                        项
                      </span>
                      <span>本次封顶：{exec.scoreCap ?? '不封顶'}</span>
                      {!isSysAdmin && exec.finalScore !== null && exec.finalScore !== undefined && (
                        <span className="font-mono font-semibold text-slate-900">
                          均分 {exec.avgScore ?? '—'} → 最终 {exec.finalScore} 分
                          {exec.isCapped ? '（已截断）' : ''}
                        </span>
                      )}
                      <span className="text-slate-400 font-mono">
                        创建于 {formatDateTime(exec.createdAt)}
                      </span>
                    </div>

                    <div className="text-xs text-slate-600">
                      分配专家（
                      {(exec.experts ?? []).filter((x: any) => x.status === 'ASSIGNED').length}{' '}
                      位）：
                      {(exec.experts ?? []).length === 0
                        ? '暂未指定专家'
                        : exec.experts
                            .map(
                              (ex: any) =>
                                `${ex.displayName}(${ex.industryCode}${ex.status === 'REPLACED' ? '·已替换' : ''})`,
                            )
                            .join('，')}
                    </div>

                    {exec.revokeReason && (
                      <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5 inline-block">
                        撤回 / 中止原因：{exec.revokeReason}
                      </div>
                    )}
                    {exec.summaryComment && !isSysAdmin && (
                      <div className="text-xs text-slate-600">综合结论：{exec.summaryComment}</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
                    {isMyAssignedScoring && (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/executions/${exec.id}/score`)}
                        className="px-3 py-1.5 rounded bg-blue-600 text-white font-medium hover:bg-blue-700"
                      >
                        去独立打分
                      </button>
                    )}

                    {isBizAdmin && !exec.isRevoked && exec.lifecycleStatus === 'SCORING' && (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/executions/${exec.id}/manage`)}
                        className="px-3 py-1.5 rounded border border-blue-200 bg-blue-50 text-blue-700 font-medium hover:bg-blue-100"
                      >
                        进度监控与出分
                      </button>
                    )}

                    {!isSysAdmin && exec.lifecycleStatus === 'COMPLETED' && (
                      <>
                        <button
                          type="button"
                          onClick={() => onNavigate(`/executions/${exec.id}/result`)}
                          className="px-3 py-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                        >
                          查看结果明细
                        </button>
                        {!exec.resultSummary?.abortedBeforeCompletion && (
                          <a
                            href={`/api/v1/executions/${exec.id}/export`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                          >
                            <Download className="w-3.5 h-3.5" /> .xlsx
                          </a>
                        )}
                      </>
                    )}

                    {canAbortScoring && (
                      <button
                        type="button"
                        onClick={() => setRevokeTarget({ exec, isAbort: true })}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> 中止并撤回
                      </button>
                    )}

                    {canLeafRevoke && (
                      <button
                        type="button"
                        onClick={() => setRevokeTarget({ exec, isAbort: false })}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> 末端撤回作废
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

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
            await loadData();
          }}
        />
      )}

      {revokeTarget && (
        <RevokeModal
          exec={revokeTarget.exec}
          isAbort={revokeTarget.isAbort}
          onClose={() => setRevokeTarget(null)}
          onConfirm={async (reason) => {
            await apiFetch(`/executions/${revokeTarget.exec.id}/revoke`, {
              method: 'POST',
              body: JSON.stringify({ reason }),
            });
            setRevokeTarget(null);
            setBanner('已生成撤回旁枝记录，未消耗有效重评次数。');
            await loadData();
          }}
        />
      )}
    </div>
  );
}

function PreparingExecutionEditor({
  execution,
  activityId,
  projectIndustryCode,
  dependencyPassed,
  rubricLocked,
  rubrics,
  candidates,
  onUpdated,
  onError,
}: {
  execution: any;
  /** v6：评审项的评分体系在评审中统一设置，执行层只读。 */
  rubricLocked: boolean;
  activityId: string;
  projectIndustryCode: string;
  dependencyPassed: boolean;
  rubrics: any[];
  candidates: any[];
  onUpdated: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [rubricId, setRubricId] = useState<string>(execution.rubricId ?? '');
  const [scoreCap, setScoreCap] = useState<string>(
    execution.scoreCap !== null && execution.scoreCap !== undefined
      ? String(execution.scoreCap)
      : '',
  );
  const [selectedExpertIds, setSelectedExpertIds] = useState<string[]>(
    (execution.experts ?? []).filter((e: any) => e.status === 'ASSIGNED').map((e: any) => e.userId),
  );
  const [assignMode, setAssignMode] = useState<'MANUAL' | 'SUGGESTED'>('MANUAL');
  const [suggestCount, setSuggestCount] = useState(2);
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);

  const handleSuggest = async () => {
    onError('');
    try {
      const suggested = await apiFetch<any[]>(`/activities/${activityId}/expert-suggestions`, {
        method: 'POST',
        body: JSON.stringify({ count: suggestCount }),
      });
      setSelectedExpertIds(suggested.map((s) => s.userId));
      setAssignMode('SUGGESTED');
    } catch (err) {
      onError(err instanceof Error ? err.message : '智能推荐专家失败');
    }
  };

  const handleSavePrep = async () => {
    setSaving(true);
    onError('');
    try {
      await apiFetch(`/executions/${execution.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          rubricId: rubricId || null,
          scoreCap: scoreCap.trim() ? Number(scoreCap) : null,
          expertUserIds: selectedExpertIds,
          assignMode,
        }),
      });
      onUpdated('筹备节点配置已保存（尚未向专家派发待办）。');
    } catch (err) {
      onError(err instanceof Error ? err.message : '保存筹备配置失败');
    } finally {
      setSaving(false);
    }
  };

  const handleStart = async () => {
    setStarting(true);
    onError('');
    try {
      // Save latest selection first then attempt start
      await apiFetch(`/executions/${execution.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          rubricId: rubricId || null,
          scoreCap: scoreCap.trim() ? Number(scoreCap) : null,
          expertUserIds: selectedExpertIds,
          assignMode,
        }),
      });
      await apiFetch(`/executions/${execution.id}/start`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      onUpdated(
        `第 ${execution.depth} 次评审已正式启动并向 ${selectedExpertIds.length} 位专家发送待办！`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : '启动评审失败');
    } finally {
      setStarting(false);
    }
  };

  return (
    <section className="bg-white border border-blue-300 rounded-lg p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            并行筹备工作区 · D{execution.depth}#{execution.sequenceNo}（筹备中 PREPARING）
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            在前置依赖通过前即可随时调整评分体系、封顶分与跨行业专家名单；点击「正式发起打分」时才校验前置依赖并派发待办
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={handleSavePrep}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Save className="w-3.5 h-3.5" /> {saving ? '保存中...' : '保存筹备方案'}
          </button>
          <button
            type="button"
            disabled={starting}
            onClick={handleStart}
            className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            <Play className="w-3.5 h-3.5" /> {starting ? '正在启动...' : '正式发起打分'}
          </button>
        </div>
      </div>

      {!dependencyPassed && (
        <div className="p-2.5 rounded border border-amber-200 bg-amber-50 text-xs text-amber-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          前置依赖活动尚未通过：您现在可以先保存筹备方案，但此时点击「正式发起打分」将被领域校验拦截（409）。
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="md:col-span-2">
          <label className="block font-medium text-slate-700 mb-1">
            {rubricLocked ? '评分体系（在评审中统一设置）' : '选用已发布评分体系（启动后快照固化）'}
          </label>
          <select
            disabled={rubricLocked}
            value={rubricId}
            onChange={(e) => setRubricId(e.target.value)}
            className="w-full rounded border border-slate-300 px-3 py-1.5 bg-white"
          >
            <option value="">-- 请选择已发布评分体系 --</option>
            {rubrics.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({r.version})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1">
            本次满分封顶（留空不封顶）
          </label>
          <input
            type="number"
            min={1}
            value={scoreCap}
            onChange={(e) => setScoreCap(e.target.value)}
            placeholder="例如 100 或 85"
            className="w-full rounded border border-slate-300 px-3 py-1.5 font-mono"
          />
        </div>
      </div>

      <div className="space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="font-medium text-slate-700">
            拟指派评审专家（已自动过滤同行业 {projectIndustryCode} 人员，当前已选{' '}
            {selectedExpertIds.length} 人）
          </label>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              max={Math.max(1, candidates.length)}
              value={suggestCount}
              onChange={(e) => setSuggestCount(Number(e.target.value))}
              className="w-14 px-2 py-1 rounded border border-slate-300 text-center font-mono"
            />
            <button
              type="button"
              onClick={handleSuggest}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
            >
              <Wand2 className="w-3.5 h-3.5" /> 智能推荐（低负载优先）
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {candidates.map((c) => {
            const checked = selectedExpertIds.includes(c.userId);
            return (
              <label
                key={c.userId}
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded border cursor-pointer ${
                  checked ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      setAssignMode('MANUAL');
                      setSelectedExpertIds((prev) =>
                        e.target.checked
                          ? [...prev, c.userId]
                          : prev.filter((id) => id !== c.userId),
                      );
                    }}
                  />
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">{c.displayName}</div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      {c.deptCode} · {c.industryCode}
                    </div>
                  </div>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                  待评 {c.pendingCount}
                </span>
              </label>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function EditActivityModal({
  activity,
  reviewSpec,
  rubrics,
  projectId,
  onClose,
  onSaved,
}: {
  activity: any;
  reviewSpec: any;
  rubrics: any[];
  projectId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(activity.title);
  const [description, setDescription] = useState(activity.description ?? '');
  const [dependsOnActivityId, setDependsOnActivityId] = useState(
    activity.dependsOnActivityId ?? '',
  );
  const [rubricId, setRubricId] = useState(reviewSpec?.rubricId ?? '');
  const [materials, setMaterials] = useState<MaterialRef[]>(
    Array.isArray(activity.materials) ? activity.materials : [],
  );
  const [projectActivities, setProjectActivities] = useState<any[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiFetch<any>(`/projects/${projectId}`)
      .then((res) =>
        setProjectActivities((res.activities ?? []).filter((a: any) => a.id !== activity.id)),
      )
      .catch(() => {});
  }, [projectId, activity.id]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/activities/${activity.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim() || null,
          dependsOnActivityId: dependsOnActivityId || null,
          ...(activity.reviewId ? {} : { rubricId: rubricId || null }),
          materials: materials
            .filter((m) => m.title.trim())
            .map((m, i) => ({
              ...m,
              id: m.id.trim() || `mat_${i + 1}`,
              title: m.title.trim(),
              onlineUrl: m.isOnline ? m.onlineUrl?.trim() || undefined : undefined,
            })),
        }),
      });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">编辑评审活动与材料</h2>
          <button type="button" onClick={onClose} className="text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>
        {error && (
          <div className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}
        <form onSubmit={handleSave} className="space-y-4 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">活动标题</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-1.5"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {activity.reviewId ? '评分体系（在评审中统一设置）' : '关联评分体系'}
              </label>
              <select
                disabled={Boolean(activity.reviewId)}
                value={rubricId}
                onChange={(e) => setRubricId(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                <option value="">暂不指定</option>
                {rubrics.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.version})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">前置依赖活动</label>
              <select
                value={dependsOnActivityId}
                onChange={(e) => setDependsOnActivityId(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                <option value="">无前置依赖</option>
                {projectActivities.map((a) => (
                  <option key={a.id} value={a.id}>
                    [{a.stageName}] {a.title}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">说明</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-1.5"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-medium text-slate-700">材料定义</label>
              <button
                type="button"
                onClick={() =>
                  setMaterials((prev) => [
                    ...prev,
                    {
                      id: `mat_${Date.now()}_${prev.length}`,
                      title: '',
                      versionTag: 'v1.0',
                      isOnline: false,
                    },
                  ])
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 hover:bg-slate-50"
              >
                <Plus className="w-3 h-3" /> 添加材料
              </button>
            </div>
            {materials.map((m, idx) => (
              <div
                key={m.id}
                className="p-2.5 rounded border border-slate-200 bg-slate-50 space-y-2"
              >
                <div className="flex items-center gap-2">
                  <input
                    required
                    value={m.title}
                    onChange={(e) =>
                      setMaterials((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)),
                      )
                    }
                    placeholder="材料标题"
                    className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1"
                  />
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={m.isOnline}
                      onChange={(e) =>
                        setMaterials((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, isOnline: e.target.checked } : x,
                          ),
                        )
                      }
                    />
                    线上链接
                  </label>
                  <button
                    type="button"
                    onClick={() => setMaterials((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1 text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                {m.isOnline && (
                  <input
                    value={m.onlineUrl ?? ''}
                    onChange={(e) =>
                      setMaterials((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, onlineUrl: e.target.value } : x)),
                      )
                    }
                    placeholder="https://..."
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono"
                  />
                )}
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded border border-slate-300"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded bg-blue-600 text-white font-medium"
            >
              {saving ? '保存中...' : '保存修改'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function RevokeModal({
  exec,
  isAbort,
  onClose,
  onConfirm,
}: {
  exec: any;
  isAbort: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError('撤回原因不能为空');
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
          <h3 className="text-base font-semibold text-slate-900">
            {isAbort
              ? `中止并撤回打分中节点 D${exec.depth}#${exec.sequenceNo}`
              : `末端撤回作废 D${exec.depth}#${exec.sequenceNo}`}
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          {isAbort
            ? '中止后本次已提交的部分打分保留审计留痕，执行节点标记为已撤回旁枝（不消耗有效重评次数），活动回退到上一有效结果或 PENDING。'
            : '撤回作废当前主链末端节点后，该节点作为已撤回旁枝保留于时间线（不计重评次数），活动状态同步按剩余有效链重新投影。'}
        </p>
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
            placeholder="请填写撤回原因（必填，永久写入审计日志）"
            className="w-full rounded border border-slate-300 px-3 py-2 text-xs"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded border border-slate-300 text-xs"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-60"
            >
              {submitting ? '正在撤回...' : '确认撤回作废'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
