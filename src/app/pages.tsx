import type { ReactNode } from 'react';
import { TodosDashboard } from '../features/dashboard/TodosDashboard.tsx';
import { lazyPage } from '../lib/lazy-page.ts';
import type { RouteMatch } from './route-table.ts';

// 登录、改密码与工作台（登录后的首页）随入口一起加载；其余页面进入时才下载（路由级拆包）。
const AdminConsoleView = lazyPage(
  () => import('../features/admin/AdminConsoleView.tsx'),
  'AdminConsoleView',
);
const PeopleView = lazyPage(() => import('../features/people/PeopleView.tsx'), 'PeopleView');
const ExpertsPoolView = lazyPage(
  () => import('../features/experts/ExpertsPoolView.tsx'),
  'ExpertsPoolView',
);
const ProjectDashboardView = lazyPage(
  () => import('../features/dashboard/ProjectDashboardView.tsx'),
  'ProjectDashboardView',
);
const ResultsDashboardView = lazyPage(
  () => import('../features/dashboard/ResultsDashboardView.tsx'),
  'ResultsDashboardView',
);
const MetaTaskTemplatesView = lazyPage(
  () => import('../features/meta-task-templates/MetaTaskTemplatesView.tsx'),
  'MetaTaskTemplatesView',
);
const TaskTemplatesView = lazyPage(
  () => import('../features/task-templates/TaskTemplatesView.tsx'),
  'TaskTemplatesView',
);
const MaterialKindsView = lazyPage(
  () => import('../features/material-catalog/MaterialKindsView.tsx'),
  'MaterialKindsView',
);
const ProjectSetTasksView = lazyPage(
  () => import('../features/project-tasks/ProjectSetTasksView.tsx'),
  'ProjectSetTasksView',
);
const MaterialSetsView = lazyPage(
  () => import('../features/material-catalog/MaterialSetsView.tsx'),
  'MaterialSetsView',
);
const ReviewModelsView = lazyPage(
  () => import('../features/review-models/ReviewModelsView.tsx'),
  'ReviewModelsView',
);
const ActivityBranchView = lazyPage(
  () => import('../features/executions/ActivityBranchView.tsx'),
  'ActivityBranchView',
);
const ProjectDetailView = lazyPage(
  () => import('../features/projects/ProjectDetailView.tsx'),
  'ProjectDetailView',
);
const ProjectMaterialsView = lazyPage(
  () => import('../features/materials/ProjectMaterialsView.tsx'),
  'ProjectMaterialsView',
);
const ProjectsView = lazyPage(
  () => import('../features/projects/ProjectsView.tsx'),
  'ProjectsView',
);
const ExecutionResultView = lazyPage(
  () => import('../features/executions/ExecutionResultView.tsx'),
  'ExecutionResultView',
);
const ExecutionScoringView = lazyPage(
  () => import('../features/executions/ExecutionScoringView.tsx'),
  'ExecutionScoringView',
);
const RubricsView = lazyPage(() => import('../features/rubrics/RubricsView.tsx'), 'RubricsView');
const ReviewsView = lazyPage(() => import('../features/reviews/ReviewsView.tsx'), 'ReviewsView');
const ReviewDetailView = lazyPage(
  () => import('../features/reviews/ReviewDetailView.tsx'),
  'ReviewDetailView',
);
const ChecksView = lazyPage(() => import('../features/checks/ChecksView.tsx'), 'ChecksView');
const CheckDetailView = lazyPage(
  () => import('../features/checks/CheckDetailView.tsx'),
  'CheckDetailView',
);
const DeliveryView = lazyPage(
  () => import('../features/delivery/DeliveryView.tsx'),
  'DeliveryView',
);
const CapabilitiesView = lazyPage(
  () => import('../features/capabilities/CapabilitiesView.tsx'),
  'CapabilitiesView',
);
const AchievementsView = lazyPage(
  () => import('../features/capabilities/AchievementsView.tsx'),
  'AchievementsView',
);

export interface PageContext {
  navigate: (route: string) => void;
  /** 工作台标记已读后刷新右上角未读数 */
  refreshSession: () => void;
  canAnalyze: boolean;
}

/** 路由对应的页面。登录者由页面自己经 useCurrentUser() 取得，这里只传网址参数与跳转。 */
export function renderPage(match: RouteMatch, ctx: PageContext): ReactNode {
  const { navigate } = ctx;
  const p = match.params;
  switch (match.id) {
    case 'projects':
      return (
        <ProjectsView
          onSelectProject={(pid) => navigate(`/projects/${pid}`)}
          onOpenTasks={(id) => navigate(`/project-sets/${id}/tasks`)}
        />
      );
    case 'projectSetTasks':
      return <ProjectSetTasksView projectSetId={p.projectSetId!} onNavigate={navigate} />;
    case 'projectDetail':
      return (
        <ProjectDetailView
          projectId={p.projectId!}
          onBack={() => navigate('/projects')}
          onNavigate={navigate}
        />
      );
    case 'projectMaterials':
      return (
        <ProjectMaterialsView
          projectId={p.projectId!}
          onBack={() => navigate(`/projects/${p.projectId!}`)}
        />
      );
    case 'projectDashboard':
      return (
        <ProjectDashboardView
          projectId={p.projectId!}
          canAnalyze={ctx.canAnalyze}
          onBack={() => window.history.back()}
        />
      );
    case 'resultsDashboard':
      return <ResultsDashboardView onNavigate={navigate} />;
    case 'reviews':
      return <ReviewsView onNavigate={navigate} />;
    case 'reviewDetail':
      return <ReviewDetailView reviewId={p.reviewId!} onNavigate={navigate} />;
    case 'checks':
      return <ChecksView onNavigate={navigate} />;
    case 'checkDetail':
      return <CheckDetailView taskId={p.taskId!} onNavigate={navigate} />;
    case 'delivery':
      return <DeliveryView onNavigate={navigate} />;
    case 'capabilities':
      return <CapabilitiesView onNavigate={navigate} />;
    case 'achievements':
      return <AchievementsView onNavigate={navigate} />;
    case 'activity':
      return <ActivityBranchView activityId={p.activityId!} onNavigate={navigate} />;
    case 'executionScore':
      return (
        <ExecutionScoringView
          execId={p.execId!}
          onBack={() => navigate('/')}
          onNavigate={navigate}
        />
      );
    case 'executionManage':
      return (
        <ExecutionResultView
          execId={p.execId!}
          mode="manage"
          onBack={() => navigate('/')}
          onNavigate={navigate}
        />
      );
    case 'executionResult':
      return (
        <ExecutionResultView
          execId={p.execId!}
          mode="result"
          onBack={() => navigate('/projects')}
          onNavigate={navigate}
        />
      );
    case 'rubrics':
      return <RubricsView />;
    case 'taskTemplates':
      return <TaskTemplatesView />;
    case 'metaTaskTemplates':
      return <MetaTaskTemplatesView />;
    case 'reviewModels':
      return <ReviewModelsView />;
    case 'materialKinds':
      return <MaterialKindsView />;
    case 'materialSets':
      return <MaterialSetsView />;
    case 'experts':
      return <ExpertsPoolView />;
    case 'people':
      return <PeopleView />;
    case 'admin':
      return <AdminConsoleView />;
    case 'todos':
      return <TodosDashboard onNavigate={navigate} onUnreadChanged={ctx.refreshSession} />;
  }
}
