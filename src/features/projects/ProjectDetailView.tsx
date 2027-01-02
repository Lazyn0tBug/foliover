import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  Check,
  Edit3,
  FolderOpen,
  MoreHorizontal,
  Sparkles,
  Users,
} from 'lucide-react';
import type { ProjectOutcome } from '../../../packages/domain/src/research/stages.ts';
import { listProjectSessions } from '../../api/review-sessions.ts';
import { getProjectOverview, type ProjectOverviewView } from '../../api/views.ts';
import { VISIBILITY_LABELS } from '../../lib/labels.ts';
import { EditProjectModal, MembersModal } from './ProjectModals.tsx';
import { useCurrentUser } from '../../app/session.tsx';
import { can, isScoreBlind } from '../../app/permissions.ts';
import { BusinessAuditFeedPanel } from '../../components/BusinessAuditFeedPanel.tsx';
import { Notice } from '../../components/Notice.tsx';
import { StatusBadge, type StatusTone } from '../../components/StatusBadge.tsx';
import {
  canEditProject as canEditProjectRule,
  projectProgressMeta,
  stageGroups,
} from './detail/project-detail.ts';
import { useProjectDetail } from './detail/useProjectDetail.ts';
import { StageBoard } from './detail/StageBoard.tsx';
import { MaterialsOverview, MembersPanel } from './detail/ProjectSidePanels.tsx';
import { InitiationPanel } from './detail/InitiationPanel.tsx';
import { TerminationPanel } from './detail/TerminationPanel.tsx';
import { MySessionsCard } from '../reviews/sessions/MySessionsCard.tsx';

interface ProjectDetailViewProps {
  projectId: string;
  onBack: () => void;
  onNavigate: (route: string) => void;
}

function progressTone(progress: {
  outcome?: ProjectOutcome | null;
  stageCode?: string | null;
}): StatusTone {
  if (progress.outcome === 'DELIVERED') return 'success';
  if (progress.outcome === 'TERMINATED' || progress.outcome === 'NOT_INITIATED') return 'danger';
  if (progress.stageCode) return 'primary';
  return 'neutral';
}

/**
 * 项目档案页（DOC-10 §5.4）：
 * 顶部紧凑 5 环节轨道（无「环节 1/2」序号）+ 推出依据；
 * 低频不可逆操作「登记研发中止」收进页头「···」菜单；
 * 底部节制展示独立能力/成果库的只读关联摘要。
 */
export function ProjectDetailView({ projectId, onBack, onNavigate }: ProjectDetailViewProps) {
  const { data, loading, error, reload } = useProjectDetail(projectId);
  const [overview, setOverview] = useState<ProjectOverviewView | null>(null);
  const loadSessions = useCallback(() => listProjectSessions(projectId), [projectId]);
  const [showMembersModal, setShowMembersModal] = useState(false);
  const [showEditProject, setShowEditProject] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [canTerminate, setCanTerminate] = useState(false);
  const [terminateSignal, setTerminateSignal] = useState(0);

  const currentUser = useCurrentUser();
  const canManageProjects = can(currentUser, 'PROJECT_MANAGE');
  const canManageReviews = can(currentUser, 'REVIEW_MANAGE');
  const canViewDashboard = can(currentUser, 'DASHBOARD_VIEW');
  const canOrchestrate = can(currentUser, 'EXECUTION_ORCHESTRATE');
  const scoreBlind = isScoreBlind(currentUser);

  const loadOverview = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await getProjectOverview(projectId, { signal });
        if (!signal?.aborted) setOverview(res);
      } catch {
        // 语义概览不影响主数据展示
      }
    },
    [projectId],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void loadOverview(ctrl.signal);
    return () => ctrl.abort();
  }, [loadOverview]);

  useEffect(() => {
    if (!moreOpen) return;
    const onClick = () => setMoreOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    window.addEventListener('click', onClick);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', onClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  const reloadAll = useCallback(async () => {
    await Promise.all([reload(), loadOverview()]);
  }, [reload, loadOverview]);

  if (loading && !data) {
    return <div className="p-8 text-xs text-slate-400">正在加载项目档案…</div>;
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="w-4 h-4" /> 返回项目列表
        </button>
        <Notice>{error ?? '项目不存在'}</Notice>
      </div>
    );
  }

  const { project, progress, members, activities } = data;
  const projMeta = projectProgressMeta(progress);
  const isMember = members.some((m) => m.userId === currentUser.id);
  const canEditProject = canEditProjectRule(canManageProjects, currentUser.id, project, members);
  const groups = stageGroups(data);
  const currentIdx = groups.findIndex((g) => g.stage.stageCode === progress.stageCode);
  const linkedCaps = overview?.linkedCapabilities ?? [];
  const linkedAchs = overview?.linkedAchievements ?? [];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> 项目列表
          </button>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-semibold text-slate-900">{project.name}</h1>
            <StatusBadge tone={progressTone(progress)}>{projMeta.label}</StatusBadge>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-mono">{project.projectCode}</span>
            <span aria-hidden="true">·</span>
            <span>{project.deptCode}</span>
            <span aria-hidden="true">·</span>
            <span>{project.industryCode}</span>
            <span aria-hidden="true">·</span>
            <span>{VISIBILITY_LABELS[project.visibilityScope] ?? project.visibilityScope}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(canViewDashboard || isMember) && (
            <button
              type="button"
              onClick={() => onNavigate(`/projects/${projectId}/materials`)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              项目材料
            </button>
          )}
          {(canViewDashboard || isMember) && (
            <button
              type="button"
              onClick={() => onNavigate(`/dashboard/projects/${projectId}`)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              质量详情
            </button>
          )}
          {canManageReviews && (
            <button
              type="button"
              onClick={() => onNavigate('/reviews')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-xs font-medium text-blue-700 hover:bg-blue-100 whitespace-nowrap"
            >
              安排评审
            </button>
          )}
          {(canEditProject || canTerminate) && (
            <div className="relative">
              <button
                type="button"
                aria-label="更多操作"
                onClick={(e) => {
                  e.stopPropagation();
                  setMoreOpen((v) => !v);
                }}
                className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
              {moreOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 top-full mt-1.5 w-44 bg-white border border-slate-200 rounded-xl shadow-lg p-1.5 z-30"
                >
                  {canEditProject && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setMoreOpen(false);
                          setShowEditProject(true);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-slate-400" />
                        调整项目属性
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMoreOpen(false);
                          setShowMembersModal(true);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                      >
                        <Users className="w-3.5 h-3.5 text-slate-400" />
                        成员管理（{members.length}）
                      </button>
                    </>
                  )}
                  {canTerminate && (
                    <>
                      {canEditProject && <div className="h-px bg-slate-100 my-1" />}
                      <button
                        type="button"
                        onClick={() => {
                          setMoreOpen(false);
                          setTerminateSignal((n) => n + 1);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-red-600 hover:bg-red-50 flex items-center gap-2"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        登记研发中止
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {error && <Notice>{error}</Notice>}

      {/* Compact 5-Stage Horizontal Track (no "环节 1/2" labels) */}
      <section className="bg-white border border-slate-200 rounded-xl px-5 py-4 space-y-3">
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
          {groups.map(({ stage }, idx) => {
            const isCurrent = progress.stageCode === stage.stageCode;
            const isPassed =
              progress.outcome === 'DELIVERED' || (currentIdx >= 0 && idx < currentIdx);
            return (
              <div key={stage.stageCode} className="flex items-center gap-2 shrink-0">
                <div
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium ${
                    isCurrent
                      ? 'bg-blue-600 text-white'
                      : isPassed
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {isPassed && <Check className="w-3 h-3" />}
                  {stage.name}
                </div>
                {idx < groups.length - 1 && <span className="text-slate-300 text-xs">→</span>}
              </div>
            );
          })}
        </div>
        {overview?.stageExplanation && (
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>{overview.stageExplanation.reason}</span>
            {overview.stageExplanation.nextGate && (
              <span className="text-slate-700 font-medium">
                下一步：{overview.stageExplanation.nextGate}
              </span>
            )}
          </div>
        )}
      </section>

      <TerminationPanel
        projectId={projectId}
        progress={progress}
        canManage={canManageProjects}
        registerSignal={terminateSignal}
        onCanRegisterChange={setCanTerminate}
        onChanged={reloadAll}
      />

      <InitiationPanel
        projectId={projectId}
        progress={progress}
        canManage={canManageProjects}
        isOwner={
          project.ownerId === currentUser.id ||
          members.some((m) => m.userId === currentUser.id && m.role === 'OWNER')
        }
        onChanged={reloadAll}
      />

      <StageBoard
        groups={groups}
        activities={activities}
        currentStageCode={progress.stageCode}
        canManageReviews={canManageReviews}
        viewer={{ scoreBlind, canOrchestrate }}
        onNavigate={onNavigate}
      />

      <MySessionsCard title="评审会日程" load={loadSessions} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <MaterialsOverview activities={activities} />
        <MembersPanel members={members} />
      </div>

      {/* Restrained Read-Only Link to Independent Asset Space */}
      {(linkedCaps.length > 0 || linkedAchs.length > 0) && (
        <section className="bg-white border border-teal-200/80 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-slate-700">
            <Sparkles className="w-4 h-4 text-teal-600 shrink-0" />
            <span>
              已关联能力 <strong className="font-mono">{linkedCaps.length}</strong> 项 · 成果{' '}
              <strong className="font-mono">{linkedAchs.length}</strong> 项
            </span>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('/capabilities')}
              className="text-teal-700 hover:underline font-medium"
            >
              查看能力目录
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/achievements')}
              className="text-teal-700 hover:underline font-medium"
            >
              查看成果目录
            </button>
          </div>
        </section>
      )}

      <BusinessAuditFeedPanel
        scope="project"
        projectId={projectId}
        title="项目进展履历"
        onNavigate={onNavigate}
      />

      {showMembersModal && (
        <MembersModal
          projectId={projectId}
          currentMembers={members}
          onClose={() => setShowMembersModal(false)}
          onSaved={async () => {
            setShowMembersModal(false);
            await reloadAll();
          }}
        />
      )}

      {showEditProject && (
        <EditProjectModal
          project={project}
          onClose={() => setShowEditProject(false)}
          onSaved={async () => {
            setShowEditProject(false);
            await reloadAll();
          }}
        />
      )}
    </div>
  );
}
