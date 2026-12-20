import { useState } from 'react';
import { CheckCheck, Inbox } from 'lucide-react';
import { formatDateTime } from '../../lib/api.ts';
import * as inbox from '../../api/inbox.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';

/** 站内通知收件箱：全部/未读筛选、标记已读、前往处理。 */
export function NotificationInbox({
  onNavigate,
  onUnreadChanged,
}: {
  onNavigate: (r: string) => void;
  onUnreadChanged: () => void;
}) {
  const [filterUnread, setFilterUnread] = useState(false);
  const notificationList = useLatestQuery(
    async (signal) => {
      const data = await inbox.listNotifications(
        { isRead: filterUnread ? false : undefined, pageSize: 30 },
        { signal },
      );
      return data.items;
    },
    [filterUnread],
    { initial: [] as inbox.NotificationPage['items'], errorText: '加载通知失败' },
  );
  const { data: notifications, setData: setNotifications } = notificationList;

  const markRead = async (id: string) => {
    await inbox.markNotificationRead(id);
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    onUnreadChanged();
  };

  const markAllRead = async () => {
    await inbox.markAllNotificationsRead();
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    onUnreadChanged();
  };

  return (
    <section className="card overflow-hidden">
      <div
        className="px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-3"
        style={{ borderColor: 'var(--color-border)' }}
      >
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
            站内待办与系统通知
          </h2>
          <div
            className="flex items-center gap-1 p-0.5 rounded-md"
            style={{ backgroundColor: 'var(--color-surface-alt)' }}
          >
            <button
              type="button"
              onClick={() => setFilterUnread(false)}
              className={`px-2.5 py-1 text-xs rounded transition-colors ${
                !filterUnread ? 'font-medium' : ''
              }`}
              style={
                !filterUnread
                  ? {
                      backgroundColor: 'var(--color-surface)',
                      color: 'var(--color-text)',
                      boxShadow: '0 1px 2px okl(0.2 0.02 260 / 0.06)',
                    }
                  : { color: 'var(--color-text-secondary)' }
              }
            >
              全部
            </button>
            <button
              type="button"
              onClick={() => setFilterUnread(true)}
              className={`px-2.5 py-1 text-xs rounded transition-colors ${
                filterUnread ? 'font-medium' : ''
              }`}
              style={
                filterUnread
                  ? {
                      backgroundColor: 'var(--color-surface)',
                      color: 'var(--color-text)',
                      boxShadow: '0 1px 2px okl(0.2 0.02 260 / 0.06)',
                    }
                  : { color: 'var(--color-text-secondary)' }
              }
            >
              仅未读
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={markAllRead}
          className="inline-flex items-center gap-1.5 text-xs transition-colors"
          style={{ color: 'var(--color-text-secondary)' }}
        >
          <CheckCheck className="w-3.5 h-3.5" />
          全部标记已读
        </button>
      </div>

      {notificationList.error ? (
        <div className="p-10 text-center text-xs" style={{ color: 'var(--destructive)' }}>
          {notificationList.error}
        </div>
      ) : notifications.length === 0 ? (
        <div className="empty-state">
          <Inbox className="w-6 h-6 mx-auto" style={{ color: 'var(--color-text-tertiary)' }} />
          <div className="empty-state-title">暂无站内通知</div>
        </div>
      ) : (
        <div className="divide-y" style={{ borderColor: 'var(--color-border)' }}>
          {notifications.map((n) => (
            <div
              key={n.id}
              className="px-5 py-3.5 flex items-start justify-between gap-4"
              style={
                n.isRead
                  ? undefined
                  : {
                      backgroundColor:
                        'color-mix(in oklch, var(--color-primary-subtle) 30%, transparent)',
                    }
              }
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className={`text-sm ${n.isRead ? '' : 'font-semibold'}`}
                    style={{
                      color: n.isRead ? 'var(--color-text-secondary)' : 'var(--color-text)',
                    }}
                  >
                    {n.title}
                  </span>
                  {!n.isRead && (
                    <span
                      className="text-[11px] font-medium"
                      style={{ color: 'var(--color-primary)' }}
                    >
                      未读
                    </span>
                  )}
                </div>
                {n.content && (
                  <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                    {n.content}
                  </p>
                )}
                <div
                  className="text-[11px] font-mono tabular-nums"
                  style={{ color: 'var(--color-text-tertiary)' }}
                >
                  {formatDateTime(n.createdAt)}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!n.isRead && (
                  <button
                    type="button"
                    onClick={() => markRead(n.id)}
                    className="px-2.5 py-1 rounded border text-xs transition-colors"
                    style={{
                      borderColor: 'var(--color-border)',
                      color: 'var(--color-text-secondary)',
                    }}
                  >
                    已读
                  </button>
                )}
                {n.targetUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!n.isRead) void markRead(n.id);
                      if (n.targetUrl) onNavigate(n.targetUrl);
                    }}
                    className="px-2.5 py-1 rounded border text-xs transition-colors"
                    style={{ borderColor: 'var(--color-border)', color: 'var(--color-primary)' }}
                  >
                    前往处理
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
