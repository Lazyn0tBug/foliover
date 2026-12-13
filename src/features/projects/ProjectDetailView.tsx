import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Edit3,
  ExternalLink,
  FileText,
  GitBranch,
  Link2,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { MaterialRef } from '../../../packages/domain/src/skeleton/types.ts';
import type { RetryPolicyDTO } from '../../../packages/rubric-core/src/index.ts';
import { apiFetch } from '../../lib/api.ts';
import {
  ACTIVITY_STATUS_META,
  EXECUTION_LIFECYCLE_META,
  EXECUTION_OUTCOME_META,
  PROJECT_PROGRESS_NOT_STARTED,
  VISIBILITY_LABELS,
} from '../../lib/labels.ts';

interface ProjectDetailViewProps {
  projectId: string;
  currentUser: any;
  onBack: () => void;
  onNavigate: (route: string) => void;
}

export function ProjectDetailView({
  projectId,
  currentUser,
  onBack,
  onNavigate,
}: ProjectDetailViewProps) {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreateActivity, setShowCreateActivity] = useState<string | null>(null);
  const [showMembersModal, setShowMembersModal] = useState(false);
  const [showEditProject, setShowEditProject] = useState(false);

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

  const activityById = useMemo(() => {
    const map = new Map<string, any>();
    for (const act of data?.activities ?? []) {
      map.set(act.id, act);
    }
    return map;
  }, [data]);

  const stageGroups = useMemo(() => {
    if (!data) return [];
    const stages: any[] = [...(data.stages ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
    const acts: any[] = data.activities ?? [];
    const activeStages = stages.filter(
      (s) =>
        s.isActive ||
        s.stageCode === data.project.currentStageCode ||
        acts.some((a) => a.stageCode === s.stageCode),
    );
    return activeStages.map((st) => ({
      stage: st,
      activities: acts
        .filter((a) => a.stageCode === st.stageCode)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    }));
  }, [data]);

  if (loading && !data) {
    return <div className="p-8 text-xs text-slate-400">正在加载项目阶段与活动看板...</div>;
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="w-4 h-4" /> 返回项目目录
        </button>
        <div className="p-4 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
          {error ?? '项目不存在'}
        </div>
      </div>
    );
  }

  const { project, progress, currentStage, stages, members, activities } = data;
  // 项目状态由研发阶段评审通过推出，不能手工修改。
  const projMeta = progress?.stageCode
    ? { label: progress.label as string, tone: 'text-blue-700' }
    : { label: PROJECT_PROGRESS_NOT_STARTED, tone: 'text-slate-500' };
  const myMember = members.find((m: any) => m.userId === currentUser.id);
  const canEditProject =
    isBizAdmin || project.ownerId === currentUser.id || myMember?.role === 'OWNER';

  const handleQuickStageSwitch = async (nextStageCode: string) => {
    setError(null);
    try {
      await apiFetch(`/projects/${projectId}`, {
        method: 'PATCH',
        body: JSON.stringify({ currentStageCode: nextStageCode }),
      });
      await loadProject();
    } catch (err) {
      setError(err instanceof Error ? err.message : '切换项目阶段失败');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> 返回项目目录
          </button>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-xl font-semibold text-slate-900">{project.name}</h1>
            <span className={`text-xs font-medium ${projMeta.tone}`}>{projMeta.label}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-mono">{project.projectCode}</span>
            <span aria-hidden="true">·</span>
            <span>部门 {project.deptCode}</span>
            <span aria-hidden="true">·</span>
            <span>所属行业 {project.industryCode}</span>
            <span aria-hidden="true">·</span>
            <span>当前阶段 {currentStage?.name ?? project.currentStageCode ?? '未设定'}</span>
            <span aria-hidden="true">·</span>
            <span>{VISIBILITY_LABELS[project.visibilityScope] ?? project.visibilityScope}</span>
          </div>
          {project.description && (
            <p className="text-xs text-slate-600 max-w-3xl pt-1">{project.description}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canEditProject && (
            <>
              <button
                type="button"
                onClick={() => setShowEditProject(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Edit3 className="w-3.5 h-3.5" />
                调整项目属性
              </button>
              <button
                type="button"
                onClick={() => setShowMembersModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Users className="w-3.5 h-3.5" />
                成员 ({members.length})
              </button>
            </>
          )}
          {isBizAdmin && (
            <button
              type="button"
              onClick={() =>
                setShowCreateActivity(
                  project.currentStageCode ?? stages[0]?.stageCode ?? 'INITIATION',
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              新建评审活动
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Ordered Stages & Grouped Activities Board */}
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
            {stageGroups.length} 个阶段 · {activities.length} 项活动
          </span>
        </div>

        <div className="space-y-4">
          {stageGroups.map(({ stage, activities: stageActs }) => {
            const isCurrentStage = project.currentStageCode === stage.stageCode;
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
                        onClick={() => handleQuickStageSwitch(stage.stageCode)}
                        className="px-2.5 py-1 rounded border border-slate-200 bg-white text-[11px] text-slate-600 hover:bg-slate-50"
                      >
                        设为当前阶段
                      </button>
                    )}
                    {isBizAdmin && (
                      <button
                        type="button"
                        onClick={() => setShowCreateActivity(stage.stageCode)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-200 bg-blue-50 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
                      >
                        <Plus className="w-3 h-3" /> 添加活动
                      </button>
                    )}
                  </div>
                </div>

                {stageActs.length === 0 ? (
                  <div className="px-5 py-4 text-xs text-slate-400">本阶段暂未创建评审活动。</div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {stageActs.map((act: any) => {
                      const aMeta = ACTIVITY_STATUS_META[act.status] ?? {
                        label: act.status,
                        tone: 'text-slate-600',
                      };
                      const depAct = act.dependsOnActivityId
                        ? activityById.get(act.dependsOnActivityId)
                        : null;
                      const mats: MaterialRef[] = Array.isArray(act.materials) ? act.materials : [];
                      const onlineMats = mats.filter((m) => m.isOnline).length;
                      const offlineMats = mats.length - onlineMats;
                      const curExec = act.currentExecutionSummary;
                      const execLifeMeta = curExec
                        ? EXECUTION_LIFECYCLE_META[curExec.lifecycleStatus]
                        : null;
                      const execOutcomeMeta = curExec?.outcome
                        ? EXECUTION_OUTCOME_META[curExec.outcome]
                        : null;

                      return (
                        <div
                          key={act.id}
                          className="p-4 px-5 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/70"
                        >
                          <div className="min-w-0 space-y-1.5 flex-1">
                            <div className="flex flex-wrap items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() => onNavigate(`/activities/${act.id}`)}
                                className="text-sm font-semibold text-slate-900 hover:text-blue-700 text-left"
                              >
                                {act.title}
                              </button>
                              <span className={`text-xs font-medium ${aMeta.tone}`}>
                                {aMeta.label}
                              </span>
                              {act.executionCount > 0 && (
                                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                                  共 {act.executionCount} 节点（主链 {act.activeChainCount}）
                                </span>
                              )}
                            </div>

                            {act.description && (
                              <p className="text-xs text-slate-600">{act.description}</p>
                            )}

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                              <span>
                                材料 {mats.length} 份
                                {mats.length > 0
                                  ? `（线上 ${onlineMats} / 线下说明 ${offlineMats}）`
                                  : ''}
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
                                  {!isSysAdmin &&
                                  curExec.finalScore !== null &&
                                  curExec.finalScore !== undefined
                                    ? ` · 得分 ${curExec.finalScore}`
                                    : ''}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {!isSysAdmin &&
                              isBizAdmin &&
                              curExec?.lifecycleStatus === 'SCORING' && (
                                <button
                                  type="button"
                                  onClick={() => onNavigate(`/executions/${curExec.id}/manage`)}
                                  className="px-2.5 py-1.5 rounded border border-blue-200 bg-blue-50 text-xs font-medium text-blue-700 hover:bg-blue-100 whitespace-nowrap"
                                >
                                  进度监控与出分
                                </button>
                              )}
                            {!isSysAdmin && curExec?.lifecycleStatus === 'COMPLETED' && (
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
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Project Members & Material Quick Inventory */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">活动材料清单总览</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              支持登记「线下交付材料说明（isOnline=false）」或「线上链接材料（isOnline=true）」，随执行节点冻结快照
            </p>
          </div>
          {activities.every((a: any) => !a.materials || a.materials.length === 0) ? (
            <div className="p-6 text-center text-xs text-slate-500">当前各活动尚未登记评审材料</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {activities.flatMap((act: any) =>
                (act.materials ?? []).map((mat: MaterialRef) => (
                  <div
                    key={`${act.id}_${mat.id}`}
                    className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 truncate">
                          {mat.title}{' '}
                          {mat.versionTag && (
                            <span className="font-mono text-slate-400">({mat.versionTag})</span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          所属活动：{act.title} · {mat.isOnline ? '线上材料链接' : '线下传阅材料'}
                          {mat.description ? ` · ${mat.description}` : ''}
                        </div>
                      </div>
                    </div>
                    {mat.isOnline && mat.onlineUrl ? (
                      <a
                        href={mat.onlineUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-200 text-blue-700 hover:bg-blue-50 shrink-0"
                      >
                        <ExternalLink className="w-3 h-3" /> 打开链接
                      </a>
                    ) : (
                      <span className="text-[11px] text-slate-500 shrink-0">线下材料</span>
                    )}
                  </div>
                )),
              )}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">项目成员列表</h2>
          </div>
          <div className="divide-y divide-slate-100">
            {members.map((m: any) => (
              <div
                key={m.userId}
                className="px-5 py-3 flex items-center justify-between gap-2 text-xs"
              >
                <div>
                  <div className="font-medium text-slate-900">{m.displayName}</div>
                  <div className="text-[11px] text-slate-500 font-mono">
                    {m.deptCode} · {m.industryCode}
                  </div>
                </div>
                <span
                  className={m.role === 'OWNER' ? 'font-medium text-blue-700' : 'text-slate-500'}
                >
                  {m.role === 'OWNER' ? '负责人' : '成员'}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {showCreateActivity && (
        <CreateActivityModal
          projectId={projectId}
          defaultStageCode={showCreateActivity}
          stages={stages.filter((s: any) => s.isActive)}
          existingActivities={activities}
          onClose={() => setShowCreateActivity(null)}
          onCreated={async (actId) => {
            setShowCreateActivity(null);
            await loadProject();
            onNavigate(`/activities/${actId}`);
          }}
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

      {showEditProject && (
        <EditProjectModal
          project={project}
          stages={stages}
          canEditBatch={isBizAdmin}
          onClose={() => setShowEditProject(false)}
          onSaved={async () => {
            setShowEditProject(false);
            await loadProject();
          }}
        />
      )}
    </div>
  );
}

function CreateActivityModal({
  projectId,
  defaultStageCode,
  stages,
  existingActivities,
  onClose,
  onCreated,
}: {
  projectId: string;
  defaultStageCode: string;
  stages: any[];
  existingActivities: any[];
  onClose: () => void;
  onCreated: (activityId: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [stageCode, setStageCode] = useState(defaultStageCode);
  const [description, setDescription] = useState('');
  const [dependsOnActivityId, setDependsOnActivityId] = useState('');
  const [rubrics, setRubrics] = useState<any[]>([]);
  const [rubricId, setRubricId] = useState('');
  const [allowRetry, setAllowRetry] = useState(true);
  const [maxAttempts, setMaxAttempts] = useState<string>('3');
  const [capsText, setCapsText] = useState('100, 90, 85');
  const [materials, setMaterials] = useState<MaterialRef[]>([
    {
      id: `mat_${Date.now()}`,
      title: '评审汇报材料（线下审阅）',
      versionTag: 'v1.0',
      isOnline: false,
      description: '线下会议室或内网共享盘分发',
    },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiFetch<{ items: any[] }>('/rubrics?status=PUBLISHED&pageSize=100').then((d) => {
      setRubrics(d.items ?? []);
      if (d.items?.[0]) {
        setRubricId(d.items[0].id);
        const rp = d.items[0].schemaJson?.defaultRetryPolicy;
        if (rp) {
          setAllowRetry(Boolean(rp.allowRetry));
          setMaxAttempts(rp.maxAttempts ? String(rp.maxAttempts) : '');
          setCapsText((rp.attemptScoreCaps ?? []).join(', '));
        }
      }
    });
  }, []);

  const onRubricChange = (nextId: string) => {
    setRubricId(nextId);
    const found = rubrics.find((r) => r.id === nextId);
    const rp = found?.schemaJson?.defaultRetryPolicy;
    if (rp) {
      setAllowRetry(Boolean(rp.allowRetry));
      setMaxAttempts(rp.maxAttempts ? String(rp.maxAttempts) : '');
      setCapsText((rp.attemptScoreCaps ?? []).join(', '));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const caps = capsText
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map(Number)
        .filter((n) => !Number.isNaN(n));
      const retryPolicy: RetryPolicyDTO = {
        allowRetry,
        maxAttempts: allowRetry ? (maxAttempts.trim() ? Number(maxAttempts) : null) : 1,
        attemptScoreCaps: caps,
      };
      const cleanMaterials = materials
        .filter((m) => m.title.trim())
        .map((m, idx) => ({
          ...m,
          id: m.id.trim() || `mat_${idx + 1}`,
          title: m.title.trim(),
          onlineUrl: m.isOnline ? m.onlineUrl?.trim() || undefined : undefined,
        }));

      const res = await apiFetch<{ id: string }>(`/projects/${projectId}/activities`, {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          stageCode,
          activityType: 'REVIEW',
          description: description.trim() || undefined,
          dependsOnActivityId: dependsOnActivityId || null,
          rubricId: rubricId || null,
          retryPolicy,
          materials: cleanMaterials,
        }),
      });
      onCreated(res.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建评审活动失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">新建阶段评审活动</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">所属阶段 *</label>
              <select
                value={stageCode}
                onChange={(e) => setStageCode(e.target.value)}
                className="w-full rounded border border-slate-300 px-3 py-1.5 bg-white"
              >
                {stages.map((s) => (
                  <option key={s.stageCode} value={s.stageCode}>
                    {s.sortOrder}. {s.name} ({s.stageCode})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">活动标题 *</label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：架构安全与性能阈值评审"
                className="w-full rounded border border-slate-300 px-3 py-1.5"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                默认评分体系（仅已发布）
              </label>
              <select
                value={rubricId}
                onChange={(e) => onRubricChange(e.target.value)}
                className="w-full rounded border border-slate-300 px-3 py-1.5 bg-white"
              >
                <option value="">暂不指定（筹备期再选）</option>
                {rubrics.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.version})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                前置软依赖活动（可选）
              </label>
              <select
                value={dependsOnActivityId}
                onChange={(e) => setDependsOnActivityId(e.target.value)}
                className="w-full rounded border border-slate-300 px-3 py-1.5 bg-white"
              >
                <option value="">无前置依赖</option>
                {existingActivities.map((a) => (
                  <option key={a.id} value={a.id}>
                    [{a.stageName}] {a.title} ({ACTIVITY_STATUS_META[a.status]?.label ?? a.status})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">活动说明</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-1.5"
            />
          </div>

          {/* Retry policy */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
            <div className="font-medium text-slate-800">未通过再评与按次封顶规则</div>
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowRetry}
                  onChange={(e) => setAllowRetry(e.target.checked)}
                />
                允许未通过后重评
              </label>
              {allowRetry && (
                <>
                  <label className="inline-flex items-center gap-1.5">
                    最多次数（留空不限）：
                    <input
                      type="number"
                      min={1}
                      value={maxAttempts}
                      onChange={(e) => setMaxAttempts(e.target.value)}
                      className="w-16 rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5 flex-1">
                    各次评审封顶分（逗号分隔）：
                    <input
                      value={capsText}
                      onChange={(e) => setCapsText(e.target.value)}
                      placeholder="100, 90, 85"
                      className="flex-1 min-w-32 rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                </>
              )}
            </div>
          </div>

          {/* Materials list with isOnline */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-medium text-slate-700">
                评审材料登记（支持线上链接与线下交付说明）
              </label>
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
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
              >
                <Plus className="w-3 h-3" /> 添加材料条目
              </button>
            </div>
            <div className="space-y-2">
              {materials.map((m, idx) => (
                <div
                  key={m.id}
                  className="p-3 rounded-lg border border-slate-200 bg-slate-50/50 space-y-2"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      required
                      value={m.title}
                      onChange={(e) =>
                        setMaterials((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)),
                        )
                      }
                      placeholder="材料名称 *"
                      className="flex-1 min-w-44 rounded border border-slate-300 bg-white px-2.5 py-1"
                    />
                    <input
                      value={m.versionTag ?? ''}
                      onChange={(e) =>
                        setMaterials((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, versionTag: e.target.value } : x,
                          ),
                        )
                      }
                      placeholder="版本如 v1.0"
                      className="w-24 rounded border border-slate-300 bg-white px-2.5 py-1 font-mono"
                    />
                    <label className="inline-flex items-center gap-1.5 cursor-pointer px-2">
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
                      线上材料 (isOnline)
                    </label>
                    <button
                      type="button"
                      onClick={() => setMaterials((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {m.isOnline ? (
                      <input
                        value={m.onlineUrl ?? ''}
                        onChange={(e) =>
                          setMaterials((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, onlineUrl: e.target.value } : x,
                            ),
                          )
                        }
                        placeholder="线上访问地址 URL（如 https://...）"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 font-mono"
                      />
                    ) : (
                      <div className="px-2.5 py-1 text-[11px] text-slate-500 bg-white border border-slate-200 rounded">
                        线下传阅材料（无需上传文件即可直接发起评审）
                      </div>
                    )}
                    <input
                      value={m.description ?? ''}
                      onChange={(e) =>
                        setMaterials((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, description: e.target.value } : x,
                          ),
                        )
                      }
                      placeholder="备注 / 查阅指引（选填）"
                      className="rounded border border-slate-300 bg-white px-2.5 py-1"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-60"
            >
              {submitting ? '正在创建...' : '创建活动并进入时间线'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function EditProjectModal({
  project,
  stages,
  canEditBatch,
  onClose,
  onSaved,
}: {
  project: any;
  stages: any[];
  canEditBatch: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [batches, setBatches] = useState<any[]>([]);
  const [batchId, setBatchId] = useState<string>(project.batchId ?? '');
  useEffect(() => {
    if (!canEditBatch) return;
    void apiFetch<{ batches: any[] }>('/batches').then((d) => setBatches(d.batches ?? []));
  }, [canEditBatch]);
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? '');
  const [currentStageCode, setCurrentStageCode] = useState(project.currentStageCode ?? '');
  const [visibilityScope, setVisibilityScope] = useState(project.visibilityScope);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/projects/${project.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || null,
          currentStageCode: currentStageCode || null,
          visibilityScope,
          ...(canEditBatch ? { batchId: batchId || null } : {}),
        }),
      });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">调整项目属性与阶段</h2>
          <button type="button" onClick={onClose} className="text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>
        {error && (
          <div className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}
        <form onSubmit={handleSave} className="space-y-3 text-xs">
          <div>
            <label className="block text-slate-700 mb-1">项目名称</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-1.5"
            />
          </div>
          <div>
            <div>
              <label className="block text-slate-700 mb-1">当前阶段</label>
              <select
                value={currentStageCode}
                onChange={(e) => setCurrentStageCode(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                {stages.map((s) => (
                  <option key={s.stageCode} value={s.stageCode}>
                    {s.sortOrder}. {s.name}
                  </option>
                ))}
              </select>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              项目状态不在这里改：哪个研发阶段的评审通过，项目就显示该阶段设定的状态。
            </p>
          </div>
          <div>
            <label className="block text-slate-700 mb-1">可见范围</label>
            <select
              value={visibilityScope}
              onChange={(e) => setVisibilityScope(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
            >
              <option value="PUBLIC_INTERNAL">全员可见</option>
              <option value="DEPT_ONLY">仅本部门可见</option>
              <option value="RESTRICTED">仅项目成员可见</option>
            </select>
          </div>
          {canEditBatch && (
            <div>
              <label className="block text-slate-700 mb-1">项目批次</label>
              <select
                value={batchId}
                onChange={(e) => setBatchId(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                <option value="">（不归入批次）</option>
                {project.batchId && !batches.some((b) => b.id === project.batchId) && (
                  <option value={project.batchId}>当前批次</option>
                )}
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-slate-700 mb-1">简介</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded border border-slate-300"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-1.5 rounded bg-blue-600 text-white font-medium"
            >
              {saving ? '保存中...' : '保存'}
            </button>
          </div>
        </form>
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
    void apiFetch<{ items: any[] }>('/admin/users?pageSize=100')
      .then((d) => setUsers(d.items))
      .catch(() => {});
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
        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}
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
                      if (e.target.checked)
                        setSelected((p) => [...p, { userId: u.id, role: 'MEMBER' }]);
                      else setSelected((p) => p.filter((s) => s.userId !== u.id));
                    }}
                  />
                  <span className="font-medium text-slate-900">{u.displayName}</span>
                  <span className="text-slate-400 font-mono">{u.deptCode}</span>
                </label>
                {existing && (
                  <select
                    value={existing.role}
                    onChange={(e) =>
                      setSelected((p) =>
                        p.map((s) =>
                          s.userId === u.id
                            ? { ...s, role: e.target.value as 'OWNER' | 'MEMBER' }
                            : s,
                        ),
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
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 text-xs"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white"
          >
            保存成员
          </button>
        </div>
      </div>
    </div>
  );
}
