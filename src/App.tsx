import { Suspense, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  BookOpenCheck,
  ClipboardList,
  FolderKanban,
  GitBranch,
  KeyRound,
  Layers,
  LayoutDashboard,
  LogOut,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { ForceChangePasswordView, LoginView } from './features/auth/LoginView.tsx';
import { TodosDashboard } from './features/dashboard/TodosDashboard.tsx';
import { apiFetch, setMemorySessionToken } from './lib/api.ts';
import { PLATFORM_ROLE_LABELS } from './lib/labels.ts';
import { confirmNavigation } from './lib/unsaved.ts';
import { errorMessage } from './lib/errors.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { lazyPage } from './lib/lazy-page.ts';

// 登录、改密码与工作台（登录后的首页）随入口一起加载；其余页面进入时才下载（路由级拆包）。
const AdminConsoleView = lazyPage(
  () => import('./features/admin/AdminConsoleView.tsx'),
  'AdminConsoleView',
);
const ExpertsPoolView = lazyPage(
  () => import('./features/admin/ExpertsPoolView.tsx'),
  'ExpertsPoolView',
);
const ProjectDashboardView = lazyPage(
  () => import('./features/dashboard/ProjectDashboardView.tsx'),
  'ProjectDashboardView',
);
const ResultsDashboardView = lazyPage(
  () => import('./features/dashboard/ResultsDashboardView.tsx'),
  'ResultsDashboardView',
);
const StageCatalogView = lazyPage(
  () => import('./features/stages/StageCatalogView.tsx'),
  'StageCatalogView',
);
const ReviewKindsView = lazyPage(
  () => import('./features/review-kinds/ReviewKindsView.tsx'),
  'ReviewKindsView',
);
const ActivityBranchView = lazyPage(
  () => import('./features/projects/ActivityBranchView.tsx'),
  'ActivityBranchView',
);
const ProjectDetailView = lazyPage(
  () => import('./features/projects/ProjectDetailView.tsx'),
  'ProjectDetailView',
);
const ProjectsView = lazyPage(() => import('./features/projects/ProjectsView.tsx'), 'ProjectsView');
const ExecutionResultView = lazyPage(
  () => import('./features/reviews/ExecutionResultView.tsx'),
  'ExecutionResultView',
);
const ExecutionScoringView = lazyPage(
  () => import('./features/reviews/ExecutionScoringView.tsx'),
  'ExecutionScoringView',
);
const RubricsView = lazyPage(() => import('./features/rubrics/RubricsView.tsx'), 'RubricsView');
const ReviewsView = lazyPage(() => import('./features/reviews/ReviewsView.tsx'), 'ReviewsView');
const ReviewDetailView = lazyPage(
  () => import('./features/reviews/ReviewDetailView.tsx'),
  'ReviewDetailView',
);

function PageLoading() {
  return <div className="py-16 text-center text-xs text-slate-500">正在加载页面…</div>;
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [currentUser, setCurrentUser] = useState<any | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [route, setRoute] = useState<string>(() => window.location.pathname || '/');
  const [showPwdModal, setShowPwdModal] = useState(false);

  const navigate = (nextRoute: string) => {
    const normalized = nextRoute.startsWith('/') ? nextRoute : `/${nextRoute}`;
    if (normalized !== route && !confirmNavigation()) return;
    if (window.location.pathname !== normalized) {
      window.history.pushState({}, '', normalized);
    }
    setRoute(normalized);
  };

  const refreshMe = async () => {
    try {
      const me = await apiFetch<{ user: any; unreadCount: number }>('/auth/me');
      setCurrentUser(me.user);
      setUnreadCount(me.unreadCount);
    } catch {
      setCurrentUser(null);
      setUnreadCount(0);
    } finally {
      setBooting(false);
    }
  };

  useEffect(() => {
    void refreshMe();
    const onPop = () => setRoute(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const handleLogout = async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } catch {
      // Ignore logout network error
    }
    setMemorySessionToken(null);
    setCurrentUser(null);
    navigate('/');
  };

  const navItems = useMemo(() => {
    if (!currentUser) return [];
    const role = currentUser.platformRole;
    const items = [
      { path: '/', label: '工作台与待办', icon: LayoutDashboard },
      { path: '/projects', label: '项目与阶段治理', icon: FolderKanban },
    ];
    if (role === 'BIZ_ADMIN' || currentUser.isExpert) {
      items.push({ path: '/rubrics', label: '评分模型', icon: BookOpenCheck });
    }
    if (role === 'BIZ_ADMIN') {
      items.push({ path: '/reviews', label: '评审', icon: Layers });
      items.push({ path: '/dashboard', label: '结果看板', icon: BarChart3 });
      items.push({ path: '/stages', label: '阶段目录配置', icon: GitBranch });
      items.push({ path: '/review-kinds', label: '评审种类', icon: ClipboardList });
      items.push({ path: '/experts', label: '专家库维护', icon: Users });
      items.push({ path: '/admin', label: '业务审计与权限', icon: Shield });
    }
    if (role === 'SYS_ADMIN') {
      items.push({ path: '/admin', label: '系统管理与运维', icon: Shield });
    }
    return items;
  }, [currentUser]);

  const breadcrumbTitle = useMemo(() => {
    if (route === '/') return '工作台与待办';
    if (route === '/projects') return '项目与阶段活动治理';
    if (route.startsWith('/projects/')) return '项目阶段分组看板';
    if (route === '/reviews') return '评审';
    if (route.startsWith('/reviews/')) return '评审详情';
    if (route === '/dashboard') return '结果看板';
    if (route.startsWith('/dashboard/projects/')) return '项目结果看板';
    if (route.startsWith('/activities/')) return '活动筹备与分支时间线';
    if (route === '/rubrics') return '评分模型';
    if (route === '/stages') return '全局有序阶段目录';
    if (route === '/review-kinds') return '评审种类';
    if (route === '/experts') return '专家库维护';
    if (route === '/admin')
      return currentUser?.platformRole === 'SYS_ADMIN' ? '系统管理与运维' : '全链路审计日志';
    if (route.endsWith('/score')) return '专家独立打分台';
    if (route.endsWith('/manage')) return '评审进度监管与汇总出分';
    if (route.endsWith('/result')) return '评审结果明细与导出';
    return '工作台';
  }, [route, currentUser]);

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-xs text-slate-500">
        正在初始化 foliover 工作台...
      </div>
    );
  }

  if (!currentUser) {
    return (
      <LoginView
        onSuccess={({ user }) => {
          setCurrentUser(user);
          void refreshMe();
          navigate('/');
        }}
      />
    );
  }

  if (currentUser.mustChangePwd) {
    return (
      <ForceChangePasswordView
        username={currentUser.username}
        onCompleted={() => void refreshMe()}
        onLogout={handleLogout}
      />
    );
  }

  const renderMainContent = () => {
    const projectMatch = route.match(/^\/projects\/([^/]+)$/);
    if (projectMatch) {
      return (
        <ProjectDetailView
          projectId={projectMatch[1]}
          currentUser={currentUser}
          onBack={() => navigate('/projects')}
          onNavigate={navigate}
        />
      );
    }

    const projectDashboardMatch = route.match(/^\/dashboard\/projects\/([^/]+)$/);
    if (projectDashboardMatch) {
      return (
        <ProjectDashboardView
          projectId={projectDashboardMatch[1]}
          canAnalyze={currentUser.platformRole === 'BIZ_ADMIN'}
          onBack={() => window.history.back()}
        />
      );
    }
    if (route === '/dashboard' && currentUser.platformRole === 'BIZ_ADMIN') {
      return <ResultsDashboardView onNavigate={navigate} />;
    }
    const reviewMatch = route.match(/^\/reviews\/([^/]+)$/);
    if (reviewMatch && currentUser.platformRole === 'BIZ_ADMIN') {
      return (
        <ReviewDetailView
          reviewId={reviewMatch[1]}
          currentUser={currentUser}
          onNavigate={navigate}
        />
      );
    }

    const activityMatch = route.match(/^\/activities\/([^/]+)$/);
    if (activityMatch) {
      return (
        <ActivityBranchView
          activityId={activityMatch[1]}
          currentUser={currentUser}
          onNavigate={navigate}
        />
      );
    }

    const execScoreMatch = route.match(/^\/executions\/([^/]+)\/score$/);
    if (execScoreMatch) {
      return (
        <ExecutionScoringView
          execId={execScoreMatch[1]}
          onBack={() => navigate('/')}
          onNavigate={navigate}
        />
      );
    }

    const execManageMatch = route.match(/^\/executions\/([^/]+)\/manage$/);
    if (execManageMatch) {
      return (
        <ExecutionResultView
          execId={execManageMatch[1]}
          mode="manage"
          currentUser={currentUser}
          onBack={() => navigate('/')}
          onNavigate={navigate}
        />
      );
    }

    const execResultMatch = route.match(/^\/executions\/([^/]+)\/result$/);
    if (execResultMatch) {
      return (
        <ExecutionResultView
          execId={execResultMatch[1]}
          mode="result"
          currentUser={currentUser}
          onBack={() => navigate('/projects')}
          onNavigate={navigate}
        />
      );
    }

    if (route === '/projects') {
      return (
        <ProjectsView
          currentUser={currentUser}
          onSelectProject={(pid) => navigate(`/projects/${pid}`)}
        />
      );
    }
    if (route === '/reviews' && currentUser.platformRole === 'BIZ_ADMIN') {
      return <ReviewsView currentUser={currentUser} onNavigate={navigate} />;
    }
    if (route === '/rubrics') {
      return <RubricsView currentUser={currentUser} />;
    }
    if (route === '/stages' && currentUser.platformRole === 'BIZ_ADMIN') {
      return <StageCatalogView currentUser={currentUser} />;
    }
    if (route === '/review-kinds' && currentUser.platformRole === 'BIZ_ADMIN') {
      return <ReviewKindsView currentUser={currentUser} />;
    }
    if (route === '/experts' && currentUser.platformRole === 'BIZ_ADMIN') {
      return <ExpertsPoolView currentUser={currentUser} />;
    }
    if (
      route === '/admin' &&
      (currentUser.platformRole === 'SYS_ADMIN' || currentUser.platformRole === 'BIZ_ADMIN')
    ) {
      return <AdminConsoleView currentUser={currentUser} />;
    }

    return (
      <TodosDashboard
        currentUser={currentUser}
        onNavigate={navigate}
        onUnreadChanged={() => void refreshMe()}
      />
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 flex text-slate-900">
      {/* Left Sidebar (256px) */}
      <aside className="w-64 shrink-0 bg-slate-900 text-slate-200 hidden md:flex flex-col border-r border-slate-800">
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-800">
          <span className="text-base font-bold tracking-tight text-white">foliover</span>
          <span className="text-[11px] font-mono text-slate-400">v5.3</span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              item.path === '/'
                ? route === '/'
                : route === item.path ||
                  route.startsWith(`${item.path}/`) ||
                  (item.path === '/projects' &&
                    (route.startsWith('/activities/') || route.startsWith('/executions/')));
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => navigate(item.path)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-2 text-xs">
          <div className="font-medium text-white truncate">{currentUser.displayName}</div>
          <div className="text-[11px] text-slate-400 truncate">
            {PLATFORM_ROLE_LABELS[currentUser.platformRole] ?? currentUser.platformRole} ·{' '}
            {currentUser.deptCode}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* 3-Zone Top Bar */}
        <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="md:hidden font-bold text-slate-900 text-sm">foliover</span>
            <span className="text-sm font-semibold text-slate-800 truncate">{breadcrumbTitle}</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              title="查看站内待办与未读通知"
            >
              <Bell className="w-3.5 h-3.5 text-slate-500" />
              <span className="font-mono tabular-nums">未读 {unreadCount}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPwdModal(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5 text-slate-500" />
              修改密码
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 text-xs text-slate-600 hover:text-red-700 hover:border-red-200 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              退出
            </button>
          </div>
        </header>

        {/* Mobile Quick Nav */}
        <div className="md:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-2 overflow-x-auto">
          {navItems.map((item) => {
            const active = item.path === '/' ? route === '/' : route.startsWith(item.path);
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => navigate(item.path)}
                className={`px-3 py-1 rounded text-xs whitespace-nowrap ${
                  active ? 'bg-slate-900 text-white font-medium' : 'bg-slate-100 text-slate-700'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto">
          {/* 按路由重建：切到别的页面时自动清掉上一页的出错状态 */}
          <ErrorBoundary key={route} scope="page" onHome={() => navigate('/')}>
            <Suspense fallback={<PageLoading />}>{renderMainContent()}</Suspense>
          </ErrorBoundary>
        </main>
      </div>

      {showPwdModal && <SelfChangePasswordModal onClose={() => setShowPwdModal(false)} />}
    </div>
  );
}

function SelfChangePasswordModal({ onClose }: { onClose: () => void }) {
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8) {
      setError('新密码长度至少 8 位');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致');
      return;
    }
    setLoading(true);
    try {
      await apiFetch('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ oldPassword, newPassword }),
      });
      setOkMsg('密码修改成功');
      window.setTimeout(onClose, 900);
    } catch (err) {
      setError(errorMessage(err, '修改密码失败'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">修改登录密码</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-2.5 rounded border border-red-200 bg-red-50 text-xs text-red-700">
            {error}
          </div>
        )}
        {okMsg && (
          <div className="p-2.5 rounded border border-emerald-200 bg-emerald-50 text-xs text-emerald-700">
            {okMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div>
            <label className="block text-slate-600 mb-1">原密码</label>
            <input
              type="password"
              required
              value={oldPassword}
              onChange={(e) => setOldPassword(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-2"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">新密码（至少 8 位）</label>
            <input
              type="password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-2"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">确认新密码</label>
            <input
              type="password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-2"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded border border-slate-200 text-slate-600"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-1.5 rounded bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-60"
            >
              {loading ? '提交中...' : '确认修改'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
