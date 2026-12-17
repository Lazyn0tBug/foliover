import { Suspense, useState, type ComponentType } from 'react';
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
} from 'lucide-react';
import { version as appVersion } from '../../package.json';
import { ErrorBoundary } from '../components/ErrorBoundary.tsx';
import { SelfChangePasswordModal } from '../features/auth/SelfChangePasswordModal.tsx';
import { PLATFORM_ROLE_LABELS } from '../lib/labels.ts';
import { roleFlags } from './permissions.ts';
import { renderPage } from './pages.tsx';
import { isNavActive, navItemsFor, resolveRoute, type NavIconKey } from './route-table.ts';
import { useSession } from './session.tsx';

const NAV_ICONS: Record<NavIconKey, ComponentType<{ className?: string }>> = {
  todos: LayoutDashboard,
  projects: FolderKanban,
  rubrics: BookOpenCheck,
  reviews: Layers,
  dashboard: BarChart3,
  stages: GitBranch,
  reviewKinds: ClipboardList,
  experts: Users,
  admin: Shield,
};

function PageLoading() {
  return <div className="py-16 text-center text-xs text-slate-500">正在加载页面…</div>;
}

/** 登录后的外框：侧栏、顶栏、手机端快捷导航与主内容区。页面由路由表决定。 */
export function AppShell({ path, navigate }: { path: string; navigate: (route: string) => void }) {
  const { user: currentUser, unreadCount, refresh, logout } = useSession();
  const [showPwdModal, setShowPwdModal] = useState(false);

  const navItems = navItemsFor(currentUser);
  const match = resolveRoute(path, currentUser);

  return (
    <div className="min-h-screen bg-slate-50 flex text-slate-900">
      {/* Left Sidebar (256px) */}
      <aside className="w-64 shrink-0 bg-slate-900 text-slate-200 hidden md:flex flex-col border-r border-slate-800">
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-800">
          <span className="text-base font-bold tracking-tight text-white">foliover</span>
          <span className="text-[11px] font-mono text-slate-400">v{appVersion}</span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = NAV_ICONS[item.icon];
            const active = isNavActive(item, path);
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
            <span className="text-sm font-semibold text-slate-800 truncate">{match.title}</span>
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
              onClick={() => void logout()}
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
            const active = isNavActive(item, path);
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
          <ErrorBoundary key={path} scope="page" onHome={() => navigate('/')}>
            <Suspense fallback={<PageLoading />}>
              {renderPage(match, {
                navigate,
                refreshSession: () => void refresh(),
                canAnalyze: roleFlags(currentUser).isBizAdmin,
              })}
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>

      {showPwdModal && <SelfChangePasswordModal onClose={() => setShowPwdModal(false)} />}
    </div>
  );
}
