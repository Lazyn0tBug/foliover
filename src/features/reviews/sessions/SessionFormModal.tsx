import { useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import { Modal } from '../../../components/Modal.tsx';
import { FeedbackNotice, type Feedback } from '../../../components/Notice.tsx';
import {
  addSessionItems,
  createReviewSession,
  updateReviewSession,
  type ReviewSessionActivity,
  type ReviewSessionView,
} from '../../../api/review-sessions.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { fromDateTimeInput, toDateTimeInput } from '../../../lib/api.ts';
import { MODE_OPTIONS } from './session-form.ts';

type Mode = 'OFFLINE' | 'ONLINE' | '';

/**
 * 登记或修改一场评审会：名称、时间、方式、地点、说明；新建与加项目时勾选能排的项目，
 * 每个项目可以填自己的计划时间（不填取这一场的时间）。
 */
export function SessionFormModal({
  reviewId,
  session,
  activities,
  nextSeq,
  onClose,
  onSaved,
}: {
  reviewId: string;
  /** 修改时传入；只加项目时也传入 */
  session?: ReviewSessionView;
  activities: readonly ReviewSessionActivity[];
  nextSeq: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = !!session;
  const [title, setTitle] = useState(session?.title ?? '');
  const [scheduledAt, setScheduledAt] = useState(toDateTimeInput(session?.scheduledAt));
  const [mode, setMode] = useState<Mode>((session?.mode as Mode) ?? '');
  const [location, setLocation] = useState(session?.location ?? '');
  const [note, setNote] = useState(session?.note ?? '');
  const schedulable = activities.filter((a) => a.schedulable);
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(editing ? [] : schedulable.map((a) => a.activityId)),
  );
  const [planned, setPlanned] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<Feedback | null>(null);

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const items = () =>
    [...picked].map((activityId) => ({
      activityId,
      plannedAt: fromDateTimeInput(planned[activityId] || scheduledAt),
    }));

  const save = async () => {
    setBusy(true);
    setBanner(null);
    try {
      const fields = {
        title: title.trim() || undefined,
        scheduledAt: fromDateTimeInput(scheduledAt),
        mode: mode || null,
        location: location.trim() || null,
        note: note.trim() || null,
      };
      if (session) {
        await updateReviewSession(session.id, { ...fields, title: title.trim() || session.title });
        if (picked.size > 0) await addSessionItems(session.id, { items: items() });
      } else {
        await createReviewSession(reviewId, { ...fields, items: items() });
      }
      onSaved();
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '保存评审会失败') });
      setBusy(false);
    }
  };

  const input =
    'w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-sky-500';
  return (
    <Modal
      title={editing ? `修改评审会：${session.title}` : '登记评审会'}
      icon={<CalendarPlus className="w-4 h-4" />}
      onClose={onClose}
      closeDisabled={busy}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="px-3 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy}
            className="px-3 py-1.5 rounded-md btn-primary text-xs font-medium disabled:opacity-60"
          >
            保存
          </button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        <FeedbackNotice feedback={banner} />
        <p className="text-slate-500">
          只登记线下已经安排好的评审会。项目排进一场评审会才能开评；再评另记一场。
        </p>
        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-slate-600">名称</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={`第 ${nextSeq} 场`}
              className={input}
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600">时间</span>
            <input
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              className={input}
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600">方式</span>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as Mode)}
              className={input}
            >
              <option value="">未定</option>
              {MODE_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-600">地点或会议方式</span>
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className={input}
            />
          </label>
        </div>
        <label className="block space-y-1">
          <span className="text-slate-600">说明</span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            className={input}
          />
        </label>
        <div className="space-y-1">
          <div className="text-slate-600">
            {editing ? '加入这一场的项目' : '参加这一场的项目'}（计划时间不填取这一场的时间）
          </div>
          {schedulable.length === 0 ? (
            <div className="text-slate-400">
              没有能排的项目：有结论、在等开评或正在打分的不能排。
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
              {schedulable.map((a) => (
                <li key={a.activityId} className="flex items-center gap-3 px-3 py-1.5">
                  <label className="flex flex-1 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={picked.has(a.activityId)}
                      onChange={() => toggle(a.activityId)}
                    />
                    <span className="text-slate-800">{a.projectName ?? '项目'}</span>
                    {a.notStarted && <span className="text-slate-400">未开始</span>}
                  </label>
                  <input
                    type="datetime-local"
                    aria-label={`${a.projectName ?? '项目'}的计划时间`}
                    value={planned[a.activityId] ?? ''}
                    onChange={(e) => setPlanned((p) => ({ ...p, [a.activityId]: e.target.value }))}
                    disabled={!picked.has(a.activityId)}
                    className="rounded-md border border-slate-300 px-2 py-1 text-[11px] disabled:opacity-40"
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}
