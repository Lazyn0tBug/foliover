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
  Users,
} from 'lucide-react';
import type { MaterialRef } from '../../../packages/domain/src/skeleton/types.ts';
import { apiFetch } from '../../lib/api.ts';
import {
  ACTIVITY_STATUS_META,
  EXECUTION_LIFECYCLE_META,
  EXECUTION_OUTCOME_META,
  PROJECT_PROGRESS_NOT_STARTED,
  VISIBILITY_LABELS,
} from '../../lib/labels.ts';
import { errorMessage } from '../../lib/errors.ts';
import { CreateActivityModal } from './CreateActivityModal.tsx';
import { EditProjectModal, MembersModal } from './ProjectModals.tsx';
import { useCurrentUser } from '../../app/session.tsx';
import { can, isScoreBlind } from '../../app/permissions.ts';

interface ProjectDetailViewProps {
  projectId: string;
  onBack: () => void;
  onNavigate: (route: string) => void;
}

export function ProjectDetailView({ projectId, onBack, onNavigate }: ProjectDetailViewProps) {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreateActivity, setShowCreateActivity] = useState<string | null>(null);
  const [showMembersModal, setShowMembersModal] = useState(false);
  const [showEditProject, setShowEditProject] = useState(false);

  const currentUser = useCurrentUser();
  const canManageProjects = can(currentUser, 'PROJECT_MANAGE');
  const canManageActivities = can(currentUser, 'ACTIVITY_MANAGE');
  const canManageReviews = can(currentUser, 'REVIEW_MANAGE');
  const canViewDashboard = can(currentUser, 'DASHBOARD_VIEW');
  const canOrchestrate = can(currentUser, 'EXECUTION_ORCHESTRATE');
  const scoreBlind = isScoreBlind(currentUser);

  const loadProject = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<any>(`/projects/${projectId}`);
      setData(res);
    } catch (err) {
      setError(errorMessage(err, '加载项目失败'));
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
    canManageProjects || project.ownerId === currentUser.id || myMember?.role === 'OWNER';

  const handleQuickStageSwitch = async (nextStageCode: string) => {
    setError(null);
    try {
      await apiFetch(`/projects/${projectId}`, {
        method: 'PATCH',
        body: JSON.stringify({ currentStageCode: nextStageCode }),
      });
      await loadProject();
    } catch (err) {
      setError(errorMessage(err, '切换项目阶段失败'));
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
          {canManageActivities && (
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
              新建检查活动
            </button>
          )}
          {(canViewDashboard || myMember) && (
            <button
              type="button"
              onClick={() => onNavigate(`/dashboard/projects/${projectId}`)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              结果看板
            </button>
          )}
          {canManageReviews && (
            <button
              type="button"
              onClick={() => onNavigate('/reviews')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-blue-200 bg-blue-50 text-xs font-medium text-blue-700 hover:bg-blue-100 whitespace-nowrap"
            >
              安排评审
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
                    {canManageActivities && (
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
                  <div className="px-5 py-4 text-xs text-slate-400">本阶段暂无活动。</div>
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
                              {act.reviewId && canManageReviews && (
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
                                  {!scoreBlind &&
                                  curExec.finalScore !== null &&
                                  curExec.finalScore !== undefined
                                    ? ` · 得分 ${curExec.finalScore}`
                                    : ''}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {!scoreBlind &&
                              canOrchestrate &&
                              curExec?.lifecycleStatus === 'SCORING' && (
                                <button
                                  type="button"
                                  onClick={() => onNavigate(`/executions/${curExec.id}/manage`)}
                                  className="px-2.5 py-1.5 rounded border border-blue-200 bg-blue-50 text-xs font-medium text-blue-700 hover:bg-blue-100 whitespace-nowrap"
                                >
                                  进度监控与出分
                                </button>
                              )}
                            {!scoreBlind && curExec?.lifecycleStatus === 'COMPLETED' && (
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
          canEditBatch={canManageProjects}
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
