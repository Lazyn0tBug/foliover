import { createContext, useContext, type ReactNode } from 'react';
import type { CurrentUser } from './permissions.ts';

/** 登录会话：登录者、未读数与两个会改变会话的操作。由 App 在登录后提供。 */
export interface Session {
  user: CurrentUser;
  unreadCount: number;
  /** 重新读取 `/auth/me`（改密码、标记已读之后） */
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ value, children }: { value: Session; children: ReactNode }) {
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) {
    // 只会在登录前渲染了要登录的页面时出现，属于程序错误，交给页面错误边界显示
    throw new Error('useSession 只能在登录后的页面中使用');
  }
  return session;
}

export function useCurrentUser(): CurrentUser {
  return useSession().user;
}
