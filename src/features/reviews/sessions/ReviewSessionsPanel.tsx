import { useEffect, useState } from 'react';
import { CalendarPlus, Megaphone, Pencil, Plus } from 'lucide-react';
import {
  cancelSessionItem,
  listReviewSessions,
  sendSessionNotice,
  updateSessionItem,
  type ReviewSessionItemView,
  type ReviewSessionList,
  type ReviewSessionView,
} from '../../../api/review-sessions.ts';
import { formatDateTime, fromDateTimeInput, toDateTimeInput } from '../../../lib/api.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { useConfirm } from '../../../components/ConfirmDialog.tsx';
import { FeedbackNotice, type Feedback } from '../../../components/Notice.tsx';
import { SessionFormModal } from './SessionFormModal.tsx';
import { SESSION_TONES } from './session-form.ts';

/**
 * 评审会：每一场的时间、方式、地点与通知，参加的项目各一条日程，计划与实际对照。
 * 专家由分派给出（选择专家是评审会的前置任务），这里只提示哪些项目还没有专家。
 */
export function ReviewSessionsPanel({
  reviewId,
  closed,
  refreshKey,
  onChanged,
}: {
  reviewId: string;
  closed: boolean;
  /** 评审详情重新载入时随之重读 */
  refreshKey: unknown;
  onChanged: () => void;
}) {
  const [data, setData] = useState<ReviewSessionList | null>(null);
  const [form, setForm] = useState<{ session?: ReviewSessionView } | null>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<Feedback | null>(null);
  const { confirm, confirmWithReason, confirmDialog } = useConfirm();

  const load = async () => {
    try {
      setData(await listReviewSessions(reviewId));
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '加载评审会失败') });
    }
  };
  useEffect(() => {
    void load();
  }, [reviewId, refreshKey]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setBanner(null);
    try {
      await fn();
      setBanner({ type: 'ok', text: ok });
      await load();
      onChanged();
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '操作失败') });
    } finally {
      setBusy(false);
    }
  };

  const notice = async (s: ReviewSessionView) => {
    const ok = await confirm({
      title: s.noticeSentAt ? '重发通知' : '发出通知',
      message: `给「${s.title}」日程里各项目的人员与分派到这些项目的专家发站内通知${
        s.missingExpertCount > 0 ? `；有 ${s.missingExpertCount} 个项目还没有分派专家` : ''
      }。`,
      confirmLabel: s.noticeSentAt ? '重发' : '发出',
    });
    if (ok) await run(() => sendSessionNotice(s.id), '通知已发出');
  };

  const cancel = async (item: ReviewSessionItemView) => {
    const reason = await confirmWithReason({
      title: '取消日程',
      message: `取消「${item.projectName ?? '项目'}」在这一场的日程。日程保留，用于计划与实际对照，项目可以再排进别的一场。`,
      reasonLabel: '取消原因',
      confirmLabel: '取消日程',
      danger: true,
    });
    if (reason) await run(() => cancelSessionItem(item.id, { reason }), '日程已取消');
  };

  const replan = async (item: ReviewSessionItemView, value: string) => {
    const plannedAt = fromDateTimeInput(value);
    if (plannedAt === item.plannedAt) return;
    await run(() => updateSessionItem(item.id, { plannedAt }), '计划时间已更新');
  };

  if (!data) return <FeedbackNotice feedback={banner} />;
  const notStarted = data.activities.filter((a) => a.notStarted);
  return (
    <section className="card">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
        <h2 className="text-sm font-semibold text-slate-900">
          评审会（{data.sessions.length} 场）
        </h2>
        {!closed && (
          <button
            type="button"
            onClick={() => setForm({})}
            disabled={busy}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-md btn-primary text-[11px] font-medium"
          >
            <CalendarPlus className="w-3.5 h-3.5" />
            登记评审会
          </button>
        )}
      </div>
      <div className="p-4 space-y-3">
        <FeedbackNotice feedback={banner} />
        <p className="text-[11px] text-slate-500">
          只登记线下已经安排好的评审会。项目排进一场才能开评，再评另记一场；成绩记在评审上，这里对照计划与实际。
        </p>
        {notStarted.length > 0 && (
          <div className="text-xs text-slate-600">
            未开始（还没有排进评审会）：{notStarted.map((a) => a.projectName ?? '项目').join('、')}
          </div>
        )}
        {data.sessions.length === 0 && (
          <div className="empty-state p-4">
            <div className="empty-state-title">还没有登记评审会</div>
          </div>
        )}
        {data.sessions.map((s) => (
          <div key={s.id} className="rounded-md border border-slate-200">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 bg-slate-50 text-xs">
              <span className="font-semibold text-slate-900">{s.title}</span>
              <span className={SESSION_TONES[s.status]}>{s.statusLabel}</span>
              <span className="text-slate-600">{formatDateTime(s.scheduledAt)}</span>
              {(s.modeLabel || s.location) && (
                <span className="text-slate-600">
                  {[s.modeLabel, s.location].filter(Boolean).join(' · ')}
                </span>
              )}
              <span className={s.noticeStale ? 'text-amber-700' : 'text-slate-500'}>
                {!s.noticeSentAt
                  ? '未发通知'
                  : s.noticeStale
                    ? '安排有调整，通知须重发'
                    : `通知已发出 ${formatDateTime(s.noticeSentAt)}`}
              </span>
              {s.missingExpertCount > 0 && (
                <span className="text-amber-700">{s.missingExpertCount} 个项目还没有分派专家</span>
              )}
              {!closed && (
                <span className="ml-auto flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void notice(s)}
                    className="inline-flex items-center gap-1 text-sky-700 hover:underline"
                  >
                    <Megaphone className="w-3.5 h-3.5" />
                    {s.noticeSentAt ? '重发通知' : '发出通知'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setForm({ session: s })}
                    className="inline-flex items-center gap-1 text-slate-600 hover:underline"
                  >
                    {s.status === 'DONE' ? (
                      <Pencil className="w-3.5 h-3.5" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                    {s.status === 'DONE' ? '修改' : '修改或加项目'}
                  </button>
                </span>
              )}
            </div>
            {s.note && <div className="px-3 pt-2 text-[11px] text-slate-500">{s.note}</div>}
            <table className="w-full text-xs">
              <thead className="text-slate-500">
                <tr>
                  <th className="text-left font-medium px-3 py-1.5">项目</th>
                  <th className="text-left font-medium px-3 py-1.5">计划时间</th>
                  <th className="text-left font-medium px-3 py-1.5">实际开评</th>
                  <th className="text-left font-medium px-3 py-1.5">出分</th>
                  <th className="text-left font-medium px-3 py-1.5">专家</th>
                  <th className="text-left font-medium px-3 py-1.5">日程</th>
                  <th className="px-3 py-1.5" />
                </tr>
              </thead>
              <tbody>
                {s.items.map((i) => (
                  <tr key={i.id} className="border-t border-slate-100">
                    <td className="px-3 py-1.5 text-slate-900">
                      {i.projectName ?? '项目已不存在'}
                    </td>
                    <td className="px-3 py-1.5 text-slate-600">
                      {i.status === 'SCHEDULED' && !closed ? (
                        <input
                          type="datetime-local"
                          aria-label={`${i.projectName ?? '项目'}的计划时间`}
                          defaultValue={toDateTimeInput(i.plannedAt)}
                          disabled={busy}
                          onBlur={(e) => void replan(i, e.target.value)}
                          className="rounded border border-slate-300 px-1.5 py-0.5 text-[11px]"
                        />
                      ) : (
                        formatDateTime(i.plannedAt)
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-slate-600">
                      {formatDateTime(i.startedAt)}
                      {i.roundNo != null && (
                        <span className="text-slate-400"> · 第 {i.roundNo} 次</span>
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-slate-600">
                      {formatDateTime(i.scoredAt)}
                      {i.revoked && <span className="text-slate-400"> · 已作废</span>}
                    </td>
                    <td className="px-3 py-1.5">
                      {i.expertCount > 0 ? (
                        <span className="text-slate-600">{i.expertCount} 位</span>
                      ) : (
                        <span className="text-amber-700">未分派</span>
                      )}
                    </td>
                    <td className={`px-3 py-1.5 ${SESSION_TONES[i.status]}`}>
                      {i.statusLabel}
                      {i.cancelReason && (
                        <span className="text-slate-400 no-underline">（{i.cancelReason}）</span>
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {i.status === 'SCHEDULED' && !closed && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void cancel(i)}
                          className="text-rose-700 hover:underline"
                        >
                          取消
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      {form && (
        <SessionFormModal
          reviewId={reviewId}
          session={form.session}
          activities={data.activities}
          nextSeq={data.sessions.length + 1}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            setBanner({ type: 'ok', text: '评审会已保存' });
            void load();
            onChanged();
          }}
        />
      )}
      {confirmDialog}
    </section>
  );
}
