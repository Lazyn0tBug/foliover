import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  FileText,
  Play,
  RefreshCw,
  Upload,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { apiFetch, apiUpload, formatBytes, formatDateTime } from '../../lib/api.ts';
import {
  NODE_STATUS_META,
  PROJECT_STATUS_META,
  ROUND_STATUS_META,
  TASK_STATUS_META,
  VISIBILITY_LABELS,
} from '../../lib/labels.ts';

interface ProjectDetailViewProps {
  projectId: string;
  currentUser: any;
  onBack: () => void;
  onNavigate: (route: string) => void;
}

export function ProjectDetailView({ projectId, currentUser, onBack, onNavigate }: ProjectDetailViewProps) {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [startRoundTaskId, setStartRoundTaskId] = useState<string | null>(null);
  const [historyTaskId, setHistoryTaskId] = useState<string | null>(null);
  const [showMembersModal, setShowMembersModal] = useState(false);

  const isBizAdmin = currentUser.platformRole === 'BIZ_ADMIN';
  const isSysAdmin = currentUser.platformRole === 'SYS_ADMIN';

  const loadProject = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<any>(`/projects/${projectId}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载项目失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadProject();
  }, [projectId]);

  const handleUploadArtifact = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('projectId', projectId);
      fd.append('file', file);
      await apiUpload('/artifacts/upload', fd);
      await loadProject();
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传材料失败');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSubmitNode = async (nodeId: string) => {
    setError(null);
    try {
      await apiFetch(`/nodes/${nodeId}/submit`, { method: 'POST', body: JSON.stringify({}) });
      await loadProject();
    } catch (err) {
      setError(err instanceof Error ? err.message : '提交评审失败');
    }
  };

  const handleConfirmNode = async (nodeId: string) => {
    setError(null);
    try {
      await apiFetch(`/nodes/${nodeId}/confirm`, { method: 'POST', body: JSON.stringify({}) });
      await loadProject();
    } catch (err) {
      setError(err instanceof Error ? err.message : '确认完成失败');
    }
  };

  const handleResubmitTask = async (taskId: string) => {
    setError(null);
    try {
      await apiFetch(`/tasks/${taskId}/resubmit`, { method: 'POST', body: JSON.stringify({}) });
      await loadProject();
    } catch (err) {
      setError(err instanceof Error ? err.message : '重新提交失败');
    }
  };

  if (loading && !data) {
    return <div className="p-8 text-xs text-slate-400">正在加载项目节点看板...</div>;
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900">
          <ArrowLeft className="w-4 h-4" /> 返回项目列表
        </button>
        <div className="p-4 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">{error ?? '项目不存在'}</div>
      </div>
    );
  }

  const { project, members, nodes, artifacts } = data;
  const projMeta = PROJECT_STATUS_META[project.status] ?? { label: project.status, tone: 'text-slate-700' };
  const canUpload = isBizAdmin || project.myProjectRole !== null;
  const canEditMembers = isBizAdmin || project.myProjectRole === 'OWNER';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900">
            <ArrowLeft className="w-3.5 h-3.5" /> 返回项目目录
          </button>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-xl font-semibold text-slate-900">{project.name}</h1>
            <span className={`text-xs font-medium ${projMeta.tone.split(' ')[0]}`}>{projMeta.label}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-mono">{project.projectCode}</span>
            <span aria-hidden="true">·</span>
            <span>部门 {project.deptCode}</span>
            <span aria-hidden="true">·</span>
            <span>所属行业 {project.industryCode}</span>
            <span aria-hidden="true">·</span>
            <span>{VISIBILITY_LABELS[project.visibilityScope] ?? project.visibilityScope}</span>
          </div>
          {project.description && <p className="text-xs text-slate-600 max-w-3xl pt-1">{project.description}</p>}
        </div>

        {canEditMembers && (
          <button
            type="button"
            onClick={() => setShowMembersModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Users className="w-4 h-4" />
            维护成员 ({members.length})
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">{error}</div>
      )}

      {project.status === 'SUSPENDED' && (
        <div className="p-4 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800">
          该项目存在已达最多次数仍不合格的评审任务，项目已中止推进。如需恢复，请业务管理员在对应任务的历次评审中「撤回最近一次评审结果」后重新发起。
        </div>
      )}

      {/* Node Pipeline Kanban */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">项目推进流程节点看板（按项目创建时流程快照）</h2>
          <span className="text-xs text-slate-500 tabular-nums">共 {nodes.length} 个节点</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {nodes.map((node: any) => {
            const nMeta = NODE_STATUS_META[node.status] ?? { label: node.status, tone: 'text-slate-600' };
            const isCurrent = project.currentNodeId === node.nodeId;
            const hasReviews = node.reviews.length > 0;
            const canSubmitOrConfirm = isBizAdmin && project.status === 'IN_PROGRESS' && isCurrent && node.status === 'IN_PROGRESS';

            return (
              <div
                key={node.nodeId}
                className={`bg-white rounded-lg border p-4 flex flex-col justify-between space-y-4 ${
                  isCurrent ? 'border-blue-400 ring-1 ring-blue-100' : 'border-slate-200'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-400">
                        节点 {String(node.sortOrder).padStart(2, '0')} · {node.stageCode}
                      </div>
                      <div className="text-sm font-semibold text-slate-900 mt-0.5">{node.stageName}</div>
                    </div>
                    <span className={`text-xs font-medium whitespace-nowrap ${nMeta.tone.split(' ')[0]}`}>
                      {nMeta.label}
                    </span>
                  </div>

                  {/* Attached Review Tasks */}
                  {!hasReviews ? (
                    <div className="py-3 px-3 rounded-md bg-slate-50 border border-slate-100 text-xs text-slate-500">
                      本节点未挂接评审，工作完成后由业务管理员直接「确认完成」推进。
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {node.reviews.map((rev: any) => {
                        const rMeta = TASK_STATUS_META[rev.status] ?? { label: rev.status, tone: 'text-slate-600' };
                        return (
                          <div key={rev.taskId} className="rounded-md border border-slate-200 bg-slate-50/50 p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-slate-900 truncate">{rev.displayName}</span>
                              <span className={`text-xs font-medium whitespace-nowrap ${rMeta.tone}`}>{rMeta.label}</span>
                            </div>

                            <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                              <span>
                                已评 {rev.usedRounds} / {rev.maxRounds} 次
                                {rev.lockedVersion ? ` · 模板 ${rev.lockedVersion}` : ''}
                              </span>
                              {!isSysAdmin && rev.latestFinalScore !== null && rev.latestFinalScore !== undefined && (
                                <span className="font-mono font-semibold text-slate-800">
                                  最新 {rev.latestFinalScore} 分
                                </span>
                              )}
                            </div>

                            {/* Task Actions */}
                            {!isSysAdmin && (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                {isBizAdmin && rev.status === 'WAITING' && project.status === 'IN_PROGRESS' && (
                                  <button
                                    type="button"
                                    onClick={() => setStartRoundTaskId(rev.taskId)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 text-[11px] font-medium text-white hover:bg-blue-700"
                                  >
                                    <Play className="w-3 h-3" /> 发起评审
                                  </button>
                                )}

                                {isBizAdmin && rev.status === 'IN_REVIEW' && rev.activeRoundId && (
                                  <button
                                    type="button"
                                    onClick={() => onNavigate(`/rounds/${rev.activeRoundId}/manage`)}
                                    className="px-2.5 py-1 rounded border border-blue-200 bg-blue-50 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
                                  >
                                    进度与出分
                                  </button>
                                )}

                                {isBizAdmin && rev.status === 'FAILED' && project.status === 'IN_PROGRESS' && (
                                  <button
                                    type="button"
                                    onClick={() => handleResubmitTask(rev.taskId)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-300 bg-amber-50 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
                                  >
                                    <RefreshCw className="w-3 h-3" /> 重新提交
                                  </button>
                                )}

                                {rev.currentRoundId && (
                                  <button
                                    type="button"
                                    onClick={() => onNavigate(`/rounds/${rev.currentRoundId}/result`)}
                                    className="px-2.5 py-1 rounded border border-slate-200 bg-white text-[11px] text-slate-700 hover:bg-slate-50"
                                  >
                                    查看结果
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => setHistoryTaskId(rev.taskId)}
                                  className="px-2 py-1 text-[11px] text-slate-500 hover:text-slate-900"
                                >
                                  历次记录
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Node-level CTA */}
                {canSubmitOrConfirm && (
                  <div className="pt-2 border-t border-slate-100 flex justify-end">
                    {hasReviews ? (
                      <button
                        type="button"
                        onClick={() => handleSubmitNode(node.nodeId)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-slate-900 text-xs font-medium text-white hover:bg-slate-800"
                      >
                        提交评审
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleConfirmNode(node.nodeId)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-emerald-600 text-xs font-medium text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> 确认完成
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Project Artifacts & Members */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">项目评审材料空间</h2>
              <p className="text-[11px] text-slate-500 mt-0.5">上传后可在发起评审时勾选绑定；超过 7 天未被选用的材料将自动清理</p>
            </div>
            {canUpload && (
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap">
                <Upload className="w-3.5 h-3.5" />
                {uploading ? '校验上传中...' : '上传材料'}
                <input type="file" className="hidden" disabled={uploading} onChange={handleUploadArtifact} />
              </label>
            )}
          </div>

          {artifacts.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">尚未上传项目材料。提交评审前至少需要上传 1 份评审材料。</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {artifacts.map((art: any) => (
                <div key={art.artifactId} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 truncate">{art.fileName}</div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {formatBytes(art.fileSizeBytes)} · {art.uploaderName} · {formatDateTime(art.createdAt)}
                        {art.isUsedInRound ? ' · 已绑定评审' : ' · 暂未选用'}
                      </div>
                    </div>
                  </div>
                  <a
                    href={`/api/v1/artifacts/${art.artifactId}/download`}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" /> 下载
                  </a>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">项目成员列表</h2>
          </div>
          <div className="divide-y divide-slate-100">
            {members.map((m: any) => (
              <div key={m.userId} className="px-5 py-3 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-medium text-slate-900">{m.displayName}</div>
                  <div className="text-[11px] text-slate-500">
                    {m.deptCode} · {m.industryCode}
                  </div>
                </div>
                <span className={m.role === 'OWNER' ? 'font-medium text-blue-700' : 'text-slate-500'}>
                  {m.role === 'OWNER' ? '负责人' : '成员'}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {startRoundTaskId && (
        <StartRoundModal
          taskId={startRoundTaskId}
          artifacts={artifacts}
          onClose={() => setStartRoundTaskId(null)}
          onStarted={async () => {
            setStartRoundTaskId(null);
            await loadProject();
          }}
        />
      )}

      {historyTaskId && (
        <TaskHistoryModal
          taskId={historyTaskId}
          isBizAdmin={isBizAdmin}
          onClose={() => setHistoryTaskId(null)}
          onNavigate={(r) => {
            setHistoryTaskId(null);
            onNavigate(r);
          }}
          onChanged={loadProject}
        />
      )}

      {showMembersModal && (
        <MembersModal
          projectId={projectId}
          currentMembers={members}
          onClose={() => setShowMembersModal(false)}
          onSaved={async () => {
            setShowMembersModal(false);
            await loadProject();
          }}
        />
      )}
    </div>
  );
}

function StartRoundModal({
  taskId,
  artifacts,
  onClose,
  onStarted,
}: {
  taskId: string;
  artifacts: any[];
  onClose: () => void;
  onStarted: () => void;
}) {
  const [taskDetail, setTaskDetail] = useState<any | null>(null);
  const [candidates, setCandidates] = useState<any[]>([]);
  const [rubricPackageId, setRubricPackageId] = useState('');
  const [selectedExpertIds, setSelectedExpertIds] = useState<string[]>([]);
  const [assignMode, setAssignMode] = useState<'MANUAL' | 'SUGGESTED'>('MANUAL');
  const [selectedArtifactIds, setSelectedArtifactIds] = useState<string[]>(artifacts.map((a) => a.artifactId));
  const [suggestCount, setSuggestCount] = useState(2);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void Promise.all([
      apiFetch<any>(`/tasks/${taskId}`),
      apiFetch<{ candidates: any[] }>(`/tasks/${taskId}/expert-candidates`),
    ]).then(([t, c]) => {
      setTaskDetail(t);
      setCandidates(c.candidates);
      if (t.task.rubricPackageId) {
        setRubricPackageId(t.task.rubricPackageId);
      } else if (t.availableRubricVersions.length > 0) {
        setRubricPackageId(t.availableRubricVersions[0].id);
      }
    });
  }, [taskId]);

  const handleSuggest = async () => {
    setError(null);
    try {
      const res = await apiFetch<{ experts: any[] }>(`/tasks/${taskId}/expert-suggestions`, {
        method: 'POST',
        body: JSON.stringify({ count: suggestCount }),
      });
      setSelectedExpertIds(res.experts.map((e) => e.userId));
      setAssignMode('SUGGESTED');
    } catch (err) {
      setError(err instanceof Error ? err.message : '推荐专家失败');
    }
  };

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/tasks/${taskId}/rounds`, {
        method: 'POST',
        body: JSON.stringify({
          rubricPackageId: taskDetail?.task?.rubricPackageId ? undefined : rubricPackageId,
          expertUserIds: selectedExpertIds,
          assignMode,
          artifactIds: selectedArtifactIds,
        }),
      });
      onStarted();
    } catch (err) {
      setError(err instanceof Error ? err.message : '发起评审失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">发起第 {(taskDetail?.rounds?.filter((r: any) => r.status !== 'VOIDED').length ?? 0) + 1} 次评审</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {taskDetail?.task?.projectName} · {taskDetail?.task?.displayName}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">{error}</div>}

        <form onSubmit={handleStart} className="space-y-5">
          {/* Template Version */}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">评审模板版本</label>
            {taskDetail?.task?.rubricPackageId ? (
              <div className="px-3 py-2 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700">
                已锁定使用第 1 次选定的版本：<span className="font-mono font-semibold">{taskDetail.task.lockedVersion}</span>
              </div>
            ) : (
              <select
                value={rubricPackageId}
                onChange={(e) => setRubricPackageId(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs bg-white"
              >
                {taskDetail?.availableRubricVersions?.map((v: any) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.version}) — 最多 {v.scoringRule.maxRounds} 次 · 合格线 {v.scoringRule.passScore}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Artifacts */}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">勾选本次评审材料（打分期间不可增删）</label>
            <div className="border border-slate-200 rounded-md divide-y divide-slate-100 max-h-36 overflow-y-auto">
              {artifacts.map((a) => (
                <label key={a.artifactId} className="flex items-center gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={selectedArtifactIds.includes(a.artifactId)}
                    onChange={(e) =>
                      setSelectedArtifactIds((prev) =>
                        e.target.checked ? [...prev, a.artifactId] : prev.filter((id) => id !== a.artifactId),
                      )
                    }
                  />
                  <span className="font-medium text-slate-800 truncate">{a.fileName}</span>
                  <span className="text-slate-400 tabular-nums shrink-0">{formatBytes(a.fileSizeBytes)}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Experts with Industry Avoidance */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700">
                分配评审专家（已自动过滤同行业 {taskDetail?.task?.projectIndustryCode} 人员）
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, candidates.length)}
                  value={suggestCount}
                  onChange={(e) => setSuggestCount(Number(e.target.value))}
                  className="w-14 px-2 py-1 text-xs border border-slate-300 rounded text-center font-mono"
                />
                <button
                  type="button"
                  onClick={handleSuggest}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-200 bg-blue-50 text-xs font-medium text-blue-700 hover:bg-blue-100"
                >
                  <Wand2 className="w-3.5 h-3.5" /> 智能推荐（待评审少优先）
                </button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-md divide-y divide-slate-100 max-h-44 overflow-y-auto">
              {candidates.length === 0 ? (
                <div className="p-4 text-xs text-red-600">暂无满足行业回避条件的可选专家，请先在专家库中添加其他行业专家。</div>
              ) : (
                candidates.map((c) => (
                  <label key={c.userId} className="flex items-center justify-between gap-3 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50">
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={selectedExpertIds.includes(c.userId)}
                        onChange={(e) => {
                          setAssignMode('MANUAL');
                          setSelectedExpertIds((prev) =>
                            e.target.checked ? [...prev, c.userId] : prev.filter((id) => id !== c.userId),
                          );
                        }}
                      />
                      <span className="font-medium text-slate-900">{c.displayName}</span>
                      <span className="text-slate-500">
                        {c.deptCode} · {c.industryCode}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400">待评审 {c.pendingCount} 项</span>
                  </label>
                ))
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-300 text-xs text-slate-700">
              取消
            </button>
            <button
              type="submit"
              disabled={submitting || selectedExpertIds.length === 0 || selectedArtifactIds.length === 0}
              className="px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {submitting ? '正在发起...' : `确认发起评审（${selectedExpertIds.length} 位专家）`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function TaskHistoryModal({
  taskId,
  isBizAdmin,
  onClose,
  onNavigate,
}: {
  taskId: string;
  isBizAdmin: boolean;
  onClose: () => void;
  onNavigate: (r: string) => void;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<any | null>(null);

  useEffect(() => {
    void apiFetch<any>(`/tasks/${taskId}`).then(setDetail);
  }, [taskId]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 space-y-4 max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">历次评审记录</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {detail?.task?.projectName} · {detail?.task?.displayName}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        {!detail ? (
          <div className="p-6 text-xs text-slate-400">正在加载...</div>
        ) : detail.rounds.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">尚未发起过任何评审</div>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
            {detail.rounds.map((r: any) => {
              const rMeta = ROUND_STATUS_META[r.status] ?? { label: r.status, tone: 'text-slate-600' };
              return (
                <div key={r.roundId} className="p-4 flex items-center justify-between gap-4 text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-900">第 {r.roundNo} 次评审</span>
                      <span className={rMeta.tone}>{rMeta.label}</span>
                    </div>
                    <div className="text-slate-500 tabular-nums">
                      满分阈值 {r.scoreCap} · 合格线 {r.passScore}
                      {r.status !== 'SCORING' && r.finalScore !== null && (
                        <>
                          <span className="mx-1.5">·</span>
                          <span className="font-mono font-semibold text-slate-900">
                            平均 {r.avgScore} → 最终 {r.finalScore} 分（{r.isPassed ? '合格' : '不合格'}）
                          </span>
                        </>
                      )}
                    </div>
                    {r.voidReason && <div className="text-slate-500">撤回原因：{r.voidReason}</div>}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {r.status === 'SCORING' && isBizAdmin && (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/rounds/${r.roundId}/manage`)}
                        className="px-2.5 py-1 rounded border border-blue-200 text-blue-700 hover:bg-blue-50"
                      >
                        进度与出分
                      </button>
                    )}
                    {r.status !== 'SCORING' && (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/rounds/${r.roundId}/result`)}
                        className="px-2.5 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                      >
                        结果详情
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function MembersModal({
  projectId,
  currentMembers,
  onClose,
  onSaved,
}: {
  projectId: string;
  currentMembers: any[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [users, setUsers] = useState<any[]>([]);
  const [selected, setSelected] = useState<Array<{ userId: string; role: 'OWNER' | 'MEMBER' }>>(
    currentMembers.map((m) => ({ userId: m.userId, role: m.role })),
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiFetch<{ items: any[] }>('/admin/users?pageSize=100').then((d) => setUsers(d.items)).catch(() => {});
  }, []);

  const handleSave = async () => {
    setError(null);
    try {
      await apiFetch(`/projects/${projectId}/members`, {
        method: 'PUT',
        body: JSON.stringify({ members: selected }),
      });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存成员失败');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">维护项目成员</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
        <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-md divide-y divide-slate-100">
          {users.map((u) => {
            const existing = selected.find((s) => s.userId === u.id);
            return (
              <div key={u.id} className="px-3 py-2 flex items-center justify-between text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(existing)}
                    onChange={(e) => {
                      if (e.target.checked) setSelected((p) => [...p, { userId: u.id, role: 'MEMBER' }]);
                      else setSelected((p) => p.filter((s) => s.userId !== u.id));
                    }}
                  />
                  <span className="font-medium text-slate-900">{u.displayName}</span>
                  <span className="text-slate-400">{u.deptCode}</span>
                </label>
                {existing && (
                  <select
                    value={existing.role}
                    onChange={(e) =>
                      setSelected((p) =>
                        p.map((s) => (s.userId === u.id ? { ...s, role: e.target.value as 'OWNER' | 'MEMBER' } : s)),
                      )
                    }
                    className="border border-slate-300 rounded px-2 py-0.5 bg-white"
                  >
                    <option value="OWNER">负责人</option>
                    <option value="MEMBER">成员</option>
                  </select>
                )}
              </div>
            );
          })}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-300 text-xs">
            取消
          </button>
          <button type="button" onClick={handleSave} className="px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white">
            保存成员
          </button>
        </div>
      </div>
    </div>
  );
}
