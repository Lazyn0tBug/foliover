import { Suspense, useEffect, useState } from 'react';
import { Bell, ChevronDown, KeyRound, LogOut, Search, Settings } from 'lucide-react';
import { CommandPalette } from '../components/CommandPalette.tsx';
import { ErrorBoundary } from '../components/ErrorBoundary.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { SelfChangePasswordModal } from '../features/auth/SelfChangePasswordModal.tsx';
import { roleLabelOf } from '../lib/labels.ts';
import { renderPage } from './pages.tsx';
import { can, homePathFor, isReadOnlyViewer, isSystemOpsAccount } from './permissions.ts';
import {
  configMenuItemsFor,
  resolveRoute,
  spaceOfPath,
  subNavItemsFor,
  topSpacesFor,
} from './route-table.ts';
import { useSession } from './session.tsx';

function PageLoading() {
  return (
    <div className="py-20 text-center text-sm" style={{ color: 'var(--color-text-tertiary)' }}>
      正在加载页面…
    </div>
  );
}

/**
 * 登录后外框（DOC-10）：无侧栏、极简 56px 毛玻璃顶栏 + 左右统一胶囊语言 + Ctrl/Cmd+K 全局定位。
 */
export function AppShell({ path, navigate }: { path: string; navigate: (route: string) => void }) {
  const { user: currentUser, unreadCount, refresh, logout } = useSession();
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [cmdkOpen, setCmdkOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<'config' | 'user' | null>(null);

  const match = resolveRoute(path, currentUser);
  const activeSpace = spaceOfPath(path);
  const spaces = topSpacesFor(currentUser);
  const configItems = configMenuItemsFor(currentUser);
  const subNavItems = subNavItemsFor(activeSpace, currentUser);
  const homePath = homePathFor(currentUser);
  const readOnly = isReadOnlyViewer(currentUser);
  const sysOps = isSystemOpsAccount(currentUser);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (sysOps) return;
        e.preventDefault();
        setCmdkOpen((o) => !o);
      } else if (e.key === 'Escape') {
        setOpenMenu(null);
      }
    };
    const onClick = () => setOpenMenu(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', onClick);
    };
  }, [sysOps]);

  const go = (route: string) => {
    setOpenMenu(null);
    navigate(route);
  };

  return (
    <div
      className="min-h-screen flex flex-col text-sm"
      style={{ backgroundColor: 'var(--color-surface-alt)', color: 'var(--color-text)' }}
    >
      {/* 56px Frosted-Glass Single Topbar */}
      <header className="topbar-glass h-14 px-4 sm:px-7 flex items-center justify-between gap-4 sticky top-0 z-30">
        <div className="flex items-center gap-3.5 min-w-0">
          <button
            type="button"
            onClick={() => go(homePath)}
            className="inline-flex items-center gap-2 px-1.5 py-1 rounded-lg hover:bg-slate-200/50 transition-colors shrink-0"
          >
            <img
              src="/favicon.svg"
              alt="foliover"
              width={22}
              height={22}
              className="rounded-md block"
            />
            <span className="text-[15px] font-bold tracking-tight text-slate-900">foliover</span>
          </button>

          <nav
            aria-label="主空间导航"
            className="topbar-pill-group hidden sm:flex items-center gap-0.5 p-0.5 rounded-full"
          >
            {spaces.map((sp) => {
              const active = activeSpace === sp.id;
              return (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => go(sp.path)}
                  className={`px-3.5 py-1 rounded-full text-xs font-medium transition-all whitespace-nowrap ${
                    active
                      ? sp.asset
                        ? 'bg-white text-teal-700 font-semibold shadow-xs'
                        : 'bg-white text-slate-900 font-semibold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {sp.label}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {readOnly && <StatusBadge tone="primary">只读</StatusBadge>}

          <div className="topbar-pill-group flex items-center gap-0.5 p-0.5 rounded-full">
            {!sysOps && (
              <button
                type="button"
                onClick={() => setCmdkOpen(true)}
                className="h-7 px-2.5 rounded-full text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-white hover:shadow-xs transition-all inline-flex items-center gap-1.5"
                title="快速定位 (Ctrl+K)"
              >
                <Search className="w-3.5 h-3.5" />
                <span className="hidden md:inline">搜索</span>
                <kbd className="hidden lg:inline font-mono text-[10px] px-1.5 py-0.5 rounded-full border border-slate-200 bg-white/80 text-slate-500">
                  Ctrl K
                </kbd>
              </button>
            )}

            {configItems.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenMenu((m) => (m === 'config' ? null : 'config'));
                  }}
                  className={`h-7 px-2.5 rounded-full text-xs font-medium transition-all inline-flex items-center gap-1 ${
                    openMenu === 'config' || activeSpace === 'config'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                  }`}
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">配置</span>
                </button>
                {openMenu === 'config' && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute right-0 top-full mt-2 w-52 bg-white border border-slate-200 rounded-xl shadow-lg p-1.5 z-40"
                  >
                    {configItems.map((item, idx) => {
                      const prevGroup = idx > 0 ? configItems[idx - 1]?.group : null;
                      return (
                        <div key={item.path}>
                          {item.group && item.group !== prevGroup && (
                            <div className="px-2.5 pt-2 pb-1 text-[10.5px] font-semibold text-slate-400">
                              {item.group}
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => go(item.path)}
                            className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs transition-colors ${
                              path === item.path
                                ? 'bg-blue-50 text-blue-700 font-semibold'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {item.label}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMenu((m) => (m === 'user' ? null : 'user'));
                }}
                className={`h-7 pl-1 pr-2 rounded-full text-xs font-medium transition-all inline-flex items-center gap-1.5 ${
                  openMenu === 'user'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-700 hover:bg-white'
                }`}
              >
                <span
                  className="w-5 h-5 rounded-full text-[11px] font-semibold text-white inline-flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'var(--color-primary)' }}
                >
                  {currentUser.displayName.slice(0, 1).toUpperCase()}
                </span>
                <span className="max-w-[96px] truncate hidden sm:inline">
                  {currentUser.displayName}
                </span>
                {unreadCount > 0 && (
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                )}
                <ChevronDown className="w-3 h-3 opacity-60" />
              </button>

              {openMenu === 'user' && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 top-full mt-2 w-56 bg-white border border-slate-200 rounded-xl shadow-lg p-1.5 z-40"
                >
                  <div className="px-2.5 py-2 border-b border-slate-100 mb-1">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {currentUser.displayName}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {roleLabelOf(currentUser)}
                      {currentUser.deptCode ? ` · ${currentUser.deptCode}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => go('/')}
                    className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center justify-between"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Bell className="w-3.5 h-3.5 text-slate-400" />
                      未读通知
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">{unreadCount}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      setShowPwdModal(true);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-slate-400" />
                    修改密码
                  </button>
                  <div className="h-px bg-slate-100 my-1" />
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      void logout();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-red-600 hover:bg-red-50 flex items-center gap-2"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    退出登录
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Mobile space bar */}
      <nav className="sm:hidden flex items-center gap-1 px-4 py-2 bg-white border-b border-slate-200 overflow-x-auto">
        {spaces.map((sp) => (
          <button
            key={sp.id}
            type="button"
            onClick={() => go(sp.path)}
            className={`px-3 py-1 rounded-full text-xs whitespace-nowrap ${
              activeSpace === sp.id
                ? 'bg-slate-900 text-white font-medium'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {sp.label}
          </button>
        ))}
      </nav>

      {/* Full-width Immersive Content */}
      <main className="flex-1 w-full max-w-[82rem] mx-auto px-4 sm:px-7 py-6 space-y-5">
        {subNavItems.length > 0 && (
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span className="text-xs font-medium text-slate-500">{match.title}</span>
            <div className="flex items-center gap-1">
              {subNavItems.map((item) => {
                const active = path === item.path || path.startsWith(`${item.path}/`);
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => go(item.path)}
                    className={`px-2.5 py-1 rounded-md text-xs transition-colors ${
                      active
                        ? 'bg-white border border-slate-200 text-blue-700 font-semibold shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <ErrorBoundary key={`${match.id}:${path}`} scope="page" onHome={() => go(homePath)}>
          <Suspense fallback={<PageLoading />}>
            {renderPage(match, {
              navigate: go,
              refreshSession: () => {
                void refresh();
              },
              canAnalyze: can(currentUser, 'DASHBOARD_ANALYZE'),
            })}
          </Suspense>
        </ErrorBoundary>
      </main>

      {!sysOps && (
        <CommandPalette open={cmdkOpen} onClose={() => setCmdkOpen(false)} onNavigate={go} />
      )}

      {showPwdModal && <SelfChangePasswordModal onClose={() => setShowPwdModal(false)} />}
    </div>
  );
}
