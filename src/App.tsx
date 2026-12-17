import { useEffect, useState } from 'react';
import { ForceChangePasswordView, LoginView } from './features/auth/LoginView.tsx';
import { apiFetch, setMemorySessionToken } from './lib/api.ts';
import { AppShell } from './app/AppShell.tsx';
import { useLocationPath } from './app/navigation.ts';
import type { CurrentUser } from './app/permissions.ts';
import { SessionProvider } from './app/session.tsx';

/**
 * 入口：启动时读登录状态，未登录显示登录页，需改密码时显示强制改密码页，
 * 其余交给 AppShell（侧栏、顶栏与按路由表渲染的页面）。登录者经 SessionProvider 提供给各页面。
 */
export default function App() {
  const [booting, setBooting] = useState(true);
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const { path, navigate } = useLocationPath();

  const refreshMe = async () => {
    try {
      const me = await apiFetch<{ user: CurrentUser; unreadCount: number }>('/auth/me');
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

  return (
    <SessionProvider
      value={{ user: currentUser, unreadCount, refresh: refreshMe, logout: handleLogout }}
    >
      <AppShell path={path} navigate={navigate} />
    </SessionProvider>
  );
}
