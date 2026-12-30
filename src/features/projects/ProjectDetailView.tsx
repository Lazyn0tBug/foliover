import { useCallback, useState } from 'react';
import { ArrowLeft, Edit3, FolderOpen, Plus, Users } from 'lucide-react';
import { VISIBILITY_LABELS } from '../../lib/labels.ts';
import { CreateActivityModal } from './CreateActivityModal.tsx';
import { EditProjectModal, MembersModal } from './ProjectModals.tsx';
import { useCurrentUser } from '../../app/session.tsx';
import { can, isScoreBlind } from '../../app/permissions.ts';
import { Notice } from '../../components/Notice.tsx';
import {
  canEditProject as canEditProjectRule,
  defaultNewActivityStage,
  projectProgressMeta,
  stageGroups,
} from './detail/project-detail.ts';
import { useProjectDetail } from './detail/useProjectDetail.ts';
import { StageBoard } from './detail/StageBoard.tsx';
import { MaterialsOverview, MembersPanel } from './detail/ProjectSidePanels.tsx';
import { InitiationPanel } from './detail/InitiationPanel.tsx';
import { TerminationPanel } from './detail/TerminationPanel.tsx';
import { MySessionsCard } from '../reviews/sessions/MySessionsCard.tsx';
import { listProjectSessions } from '../../api/review-sessions.ts';

interface ProjectDetailViewProps {
  projectId: string;
  onBack: () => void;
  onNavigate: (route: string) => void;
}

/**
 * 项目详情页：页头、环节活动看板、材料清单与成员、三个弹窗。
 * 规则在 detail/project-detail.ts，数据读写在 detail/useProjectDetail.ts，
 * 各区块展示在 detail/ 下的组件里；本组件只管界面状态与组装。
 */
export function ProjectDetailView({ projectId, onBack, onNavigate }: ProjectDetailViewProps) {
  const { data, loading, error, reload } = useProjectDetail(projectId);
  const loadSessions = useCallback(() => listProjectSessions(projectId), [projectId]);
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

  if (loading && !data) {
    return <div className="p-8 text-xs text-slate-400">正在加载项目环节与活动看板...</div>;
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
        <Notice>{error ?? '项目不存在'}</Notice>
      </div>
    );
  }

  const { project, progress, stages, members, activities } = data;
  const projMeta = projectProgressMeta(progress);
  const isMember = members.some((m) => m.userId === currentUser.id);
  const canEditProject = canEditProjectRule(canManageProjects, currentUser.id, project, members);

  return (
    <div className="space-y-4">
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
              onClick={() => setShowCreateActivity(defaultNewActivityStage(progress, stages))}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              新建检查活动
            </button>
          )}
          {(canViewDashboard || isMember) && (
            <button
              type="button"
              onClick={() => onNavigate(`/projects/${projectId}/materials`)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              项目材料
            </button>
          )}
          {(canViewDashboard || isMember) && (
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

      {error && <Notice>{error}</Notice>}

      <StageBoard
        groups={stageGroups(data)}
        activities={activities}
        currentStageCode={progress.stageCode}
        canManageActivities={canManageActivities}
        canManageReviews={canManageReviews}
        viewer={{ scoreBlind, canOrchestrate }}
        onCreateActivity={setShowCreateActivity}
        onNavigate={onNavigate}
      />

      <MySessionsCard title="评审会日程" load={loadSessions} />

      <InitiationPanel
        projectId={projectId}
        progress={progress}
        canManage={canManageProjects}
        isOwner={
          project.ownerId === currentUser.id ||
          members.some((m) => m.userId === currentUser.id && m.role === 'OWNER')
        }
        onChanged={reload}
      />

      <TerminationPanel
        projectId={projectId}
        progress={progress}
        canManage={canManageProjects}
        onChanged={reload}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <MaterialsOverview activities={activities} />
        <MembersPanel members={members} />
      </div>

      {showCreateActivity && (
        <CreateActivityModal
          projectId={projectId}
          defaultStageCode={showCreateActivity}
          stages={stages}
          existingActivities={activities}
          onClose={() => setShowCreateActivity(null)}
          onCreated={async (actId) => {
            setShowCreateActivity(null);
            await reload();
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
            await reload();
          }}
        />
      )}

      {showEditProject && (
        <EditProjectModal
          project={project}
          onClose={() => setShowEditProject(false)}
          onSaved={async () => {
            setShowEditProject(false);
            await reload();
          }}
        />
      )}
    </div>
  );
}
