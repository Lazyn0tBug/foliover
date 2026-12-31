import { Suspense, useState, type ComponentType } from 'react';
import {
  Award,
  BarChart3,
  Bell,
  BookOpenCheck,
  Boxes,
  ClipboardCheck,
  FileStack,
  Files,
  FolderKanban,
  KeyRound,
  Layers,
  LayoutDashboard,
  ListChecks,
  ListTree,
  LogOut,
  PackageCheck,
  Scale,
  Shield,
  UserCog,
  Users,
} from 'lucide-react';
import { version as appVersion } from '../../package.json';
import { ErrorBoundary } from '../components/ErrorBoundary.tsx';
import { SelfChangePasswordModal } from '../features/auth/SelfChangePasswordModal.tsx';
import { roleLabelOf } from '../lib/labels.ts';
import { can } from './permissions.ts';
import { renderPage } from './pages.tsx';
import { isNavActive, navItemsFor, resolveRoute, type NavIconKey } from './route-table.ts';
import { useSession } from './session.tsx';

const NAV_ICONS: Record<NavIconKey, ComponentType<{ className?: string }>> = {
  todos: LayoutDashboard,
  projects: FolderKanban,
  rubrics: BookOpenCheck,
  reviews: Layers,
  checks: ClipboardCheck,
  delivery: PackageCheck,
  capabilities: Boxes,
  achievements: Award,
  dashboard: BarChart3,
  taskTemplates: ListTree,
  metaTaskTemplates: ListChecks,
  reviewModels: Scale,
  materialKinds: Files,
  materialSets: FileStack,
  experts: Users,
  people: UserCog,
  admin: Shield,
};

/** 侧栏导航分组：按导航项顺序分组，null 标签为分隔 */

function PageLoading() {
  return (
    <div className="py-20 text-center text-sm" style={{ color: 'var(--color-text-tertiary)' }}>
      正在加载页面…
    </div>
  );
}

/** 登录后的外框：侧栏、顶栏、手机端快捷导航与主内容区。页面由路由表决定。 */
export function AppShell({ path, navigate }: { path: string; navigate: (route: string) => void }) {
  const { user: currentUser, unreadCount, refresh, logout } = useSession();
  const [showPwdModal, setShowPwdModal] = useState(false);

  const navItems = navItemsFor(currentUser);
  const match = resolveRoute(path, currentUser);

  /** 侧栏分组：按导航项顺序分组，null 标签为分隔 */
  const navGroups: Array<{ label: string | null; items: typeof navItems }> = [];
  const groupLabels: Record<string, string> = {
    todos: '工作台',
    projects: '项目与阶段治理',
    rubrics: '评审管理',
    reviews: '评审',
    dashboard: '结果看板',
    taskTemplates: '任务模板',
    metaTaskTemplates: '元任务',
    reviewModels: '评审模型',
    materialKinds: '材料名录',
    materialSets: '材料集',
    experts: '专家库',
    people: '人员与角色',
    admin: '系统管理',
  };
  for (const item of navItems) {
    const label = groupLabels[item.path] ?? null;
    const last = navGroups[navGroups.length - 1];
    if (last && last.label === label) {
      last.items.push(item);
    } else {
      navGroups.push({ label, items: [item] });
    }
  }

  return (
    <div
      className="min-h-screen flex text-sm"
      style={{ backgroundColor: 'var(--color-surface-alt)', color: 'var(--color-text)' }}
    >
      {/* Left Sidebar */}
      <aside
        className="w-64 shrink-0 hidden md:flex flex-col border-r"
        style={{
          backgroundColor: 'var(--color-sidebar)',
          borderColor: 'var(--color-sidebar-border)',
        }}
      >
        {/* Brand */}
        <div
          className="h-12 px-5 flex items-center justify-between border-b"
          style={{ borderColor: 'var(--color-sidebar-border)' }}
        >
          <span
            className="text-base font-bold tracking-tight"
            style={{ color: 'var(--color-sidebar-text-active)' }}
          >
            foliover
          </span>
          <span
            className="text-[11px] font-mono"
            style={{ color: 'var(--color-sidebar-text)', opacity: 0.6 }}
          >
            v{appVersion}
          </span>
        </div>

        {/* Navigation */}
        <nav className="flex-1 p-3 space-y-0.5 overflow-y-auto">
          {navGroups.map((group, groupIdx) => (
            <div key={groupIdx}>
              {group.label && (
                <div
                  className="px-3 pt-4 pb-1.5 text-[11px] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--color-sidebar-text)', opacity: 0.5 }}
                >
                  {group.label}
                </div>
              )}
              {group.items.map((item) => {
                const Icon = NAV_ICONS[item.icon];
                const active = isNavActive(item, path);
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => navigate(item.path)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left transition-colors relative ${
                      active ? '' : ''
                    }`}
                    style={{
                      backgroundColor: active ? 'var(--color-sidebar-active)' : undefined,
                      color: active
                        ? 'var(--color-sidebar-text-active)'
                        : 'var(--color-sidebar-text)',
                    }}
                  >
                    {active && (
                      <span
                        className="absolute left-0 top-1/2 -translate-y-1/2 h-5 w-[3px] rounded-full"
                        style={{ backgroundColor: 'var(--color-primary)' }}
                      />
                    )}
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active
                          ? 'text-[var(--color-sidebar-text-active)]'
                          : 'text-[var(--color-sidebar-text)] opacity-70'
                      }`}
                    />
                    <span className="truncate text-xs font-medium">{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* User — 融入导航流，无分隔线 */}
        <div className="p-3 space-y-1">
          <div
            className="font-medium text-sm truncate"
            style={{ color: 'var(--color-sidebar-text-active)' }}
          >
            {currentUser.displayName}
          </div>
          <div
            className="text-[11px] truncate"
            style={{ color: 'var(--color-sidebar-text)', opacity: 0.6 }}
          >
            {roleLabelOf(currentUser)}
            {currentUser.deptCode ? ` · ${currentUser.deptCode}` : ''}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar — 48px，面包屑 + 操作 */}
        <header
          className="h-12 px-6 flex items-center justify-between gap-4 shrink-0 border-b"
          style={{
            backgroundColor: 'var(--color-surface)',
            borderColor: 'var(--color-border)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="md:hidden font-bold text-sm" style={{ color: 'var(--color-text)' }}>
              foliover
            </span>
            <span className="text-sm font-medium truncate" style={{ color: 'var(--color-text)' }}>
              {match.title}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs transition-colors"
              style={{
                borderColor: 'var(--color-border)',
                color: 'var(--color-text-secondary)',
              }}
              title="查看站内待办与未读通知"
            >
              <Bell className="w-3.5 h-3.5" />
              <span className="font-mono tabular-nums">未读 {unreadCount}</span>
            </button>

            <div className="w-px h-6" style={{ backgroundColor: 'var(--color-border)' }} />

            <button
              type="button"
              onClick={() => setShowPwdModal(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-xs transition-colors"
              style={{
                borderColor: 'var(--color-border)',
                color: 'var(--color-text-secondary)',
              }}
            >
              <KeyRound className="w-3.5 h-3.5" />
              修改密码
            </button>

            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-xs transition-colors"
              style={{
                borderColor: 'var(--color-border)',
                color: 'var(--color-text-secondary)',
              }}
            >
              <LogOut className="w-3.5 h-3.5" />
              退出
            </button>
          </div>
        </header>

        {/* Mobile Quick Nav */}
        <div
          className="md:hidden px-4 py-2 flex items-center gap-2 overflow-x-auto border-b"
          style={{
            backgroundColor: 'var(--color-surface)',
            borderColor: 'var(--color-border)',
          }}
        >
          {navItems.map((item) => {
            const active = isNavActive(item, path);
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => navigate(item.path)}
                className="px-3 py-1 rounded text-xs whitespace-nowrap transition-colors"
                style={{
                  backgroundColor: active ? 'var(--color-primary)' : 'var(--color-surface-alt)',
                  color: active ? 'white' : 'var(--color-text-secondary)',
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <main className="flex-1 p-6 lg:p-8 max-w-[80rem] w-full mx-auto">
          {/* 按路由重建：切到别的页面时自动清掉上一页的出错状态 */}
          <ErrorBoundary key={path} scope="page" onHome={() => navigate('/')}>
            <Suspense fallback={<PageLoading />}>
              {renderPage(match, {
                navigate,
                refreshSession: () => void refresh(),
                canAnalyze: can(currentUser, 'DASHBOARD_ANALYZE'),
              })}
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>

      {showPwdModal && <SelfChangePasswordModal onClose={() => setShowPwdModal(false)} />}
    </div>
  );
}
