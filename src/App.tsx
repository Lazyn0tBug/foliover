import { useEffect, useRef, useState } from 'react';
import { ForceChangePasswordView, LoginView } from './features/auth/LoginView.tsx';
import * as account from './api/account.ts';
import { onSessionExpired, setMemorySessionToken } from './lib/api.ts';
import { appDataCache } from './lib/data-engine/cache.ts';
import { clearScoringDrafts, sessionDraftStore } from './lib/scoring-draft.ts';
import { sessionExpiredNotice } from './app/session-expiry.ts';
import { AppShell } from './app/AppShell.tsx';
import { useLocationPath } from './app/navigation.ts';
import type { CurrentUser } from './app/permissions.ts';
import { SessionProvider } from './app/session.tsx';

/**
 * 入口：启动时读登录状态，未登录显示登录页，需改密码时显示强制改密码页，
 * 其余交给 AppShell（侧栏、顶栏与按路由表渲染的页面）。登录者经 SessionProvider 提供给各页面。
 *
 * 登录失效：任何请求收到 401（会话过期、他处退出、改密码或被管理员重置、禁用），
 * api.ts 通知这里，切回登录页并说明原因。地址栏不变，重新登录后停在原来的页面；
 * 换了账号登录则回首页，并清掉上一个账号在本标签页暂存的评分。
 * 主动退出回首页，同时清掉全部暂存。
 */
export default function App() {
  const [booting, setBooting] = useState(true);
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const { path, navigate } = useLocationPath();
  // 登录失效的原因（显示在登录页上）；null 表示不是因失效来到登录页
  const [expiredNotice, setExpiredNotice] = useState<string | null>(null);
  // 失效前登录的账号：重新登录的是同一账号才回原页面；账号名用来预填登录框
  const expiredUserId = useRef<string | null>(null);
  const [expiredUsername, setExpiredUsername] = useState<string | null>(null);
  const userRef = useRef<CurrentUser | null>(null);
  userRef.current = currentUser;

  useEffect(
    () =>
      onSessionExpired((message) => {
        const user = userRef.current;
        // 未登录时的 401（启动时读登录状态）不是失效
        if (!user) return;
        // 同一批请求可能接连收到多个 401，只处理第一个
        userRef.current = null;
        expiredUserId.current = user.id;
        setMemorySessionToken(null);
        appDataCache.clear();
        setCurrentUser(null);
        setUnreadCount(0);
        setExpiredUsername(user.username);
        setExpiredNotice(sessionExpiredNotice(message));
      }),
    [],
  );

  const refreshMe = async () => {
    try {
      const me = await account.getMe();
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
      await account.logout();
    } catch {
      // Ignore logout network error
    }
    setMemorySessionToken(null);
    appDataCache.clear();
    clearScoringDrafts(sessionDraftStore());
    expiredUserId.current = null;
    setExpiredNotice(null);
    setExpiredUsername(null);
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
        notice={expiredNotice}
        presetUsername={expiredUsername}
        onSuccess={({ user }) => {
          const previous = expiredUserId.current;
          expiredUserId.current = null;
          setExpiredNotice(null);
          setExpiredUsername(null);
          // 上一个账号留在本标签页的暂存不给新账号看到
          clearScoringDrafts(sessionDraftStore(), user.id);
          setCurrentUser(user);
          void refreshMe();
          // 同一账号重新登录（或打开链接后登录）停在当前地址；换了账号回首页
          if (previous && previous !== user.id) navigate('/');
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
