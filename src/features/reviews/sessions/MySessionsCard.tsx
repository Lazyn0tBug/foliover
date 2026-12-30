import { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import type { MySessionList } from '../../../api/review-sessions.ts';
import { formatDateTime } from '../../../lib/api.ts';
import { SESSION_TONES } from './session-form.ts';

/**
 * 与本人有关的评审会日程：项目页列本项目的日程，待办页列专家所分项目的日程。
 * 只读；没有日程时不显示。
 */
export function MySessionsCard({
  title,
  load,
  hideDone = false,
}: {
  title: string;
  load: () => Promise<MySessionList>;
  /** 待办页只看还没完成的场次 */
  hideDone?: boolean;
}) {
  const [data, setData] = useState<MySessionList | null>(null);
  useEffect(() => {
    let active = true;
    load()
      .then((d) => active && setData(d))
      .catch(() => active && setData({ sessions: [] }));
    return () => {
      active = false;
    };
  }, [load]);
  const sessions = (data?.sessions ?? []).filter((s) => !hideDone || s.status !== 'DONE');
  if (sessions.length === 0) return null;
  return (
    <section className="card">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-100">
        <CalendarClock className="w-4 h-4 text-slate-500" />
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
      </div>
      <ul className="divide-y divide-slate-100 text-xs">
        {sessions.map((s) => (
          <li key={s.id} className="px-4 py-2 space-y-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-slate-900 font-medium">
                {s.reviewTitle ?? '评审'} · {s.title}
              </span>
              <span className={SESSION_TONES[s.status]}>{s.statusLabel}</span>
              <span className="text-slate-600">{formatDateTime(s.scheduledAt)}</span>
              {(s.modeLabel || s.location) && (
                <span className="text-slate-600">
                  {[s.modeLabel, s.location].filter(Boolean).join(' · ')}
                </span>
              )}
            </div>
            {s.items.map((i) => (
              <div key={i.id} className="flex flex-wrap gap-x-3 text-slate-600">
                <span>{i.projectName ?? '项目'}</span>
                <span>计划 {formatDateTime(i.plannedAt)}</span>
                {i.startedAt && <span>开评 {formatDateTime(i.startedAt)}</span>}
                <span className={SESSION_TONES[i.status]}>{i.statusLabel}</span>
                {i.cancelReason && <span className="text-slate-400">（{i.cancelReason}）</span>}
              </div>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
