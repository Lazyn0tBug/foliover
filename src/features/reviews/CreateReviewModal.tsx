import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { rubricVersionLabel, type RubricVersionOption } from '../../lib/rubric-options.ts';
import { errorMessage } from '../../lib/errors.ts';
import type { KindOption, BatchOption, ReviewRow, ReviewDetail } from './review-types.ts';
import { ProjectPicker } from './ReviewFormParts.tsx';

export function CreateReviewModal({
  kinds,
  rubrics,
  projects,
  batches,
  onClose,
  onCreated,
}: {
  kinds: KindOption[];
  rubrics: RubricVersionOption[];
  projects: any[];
  batches: BatchOption[];
  onClose: () => void;
  onCreated: (reviewId: string) => void;
}) {
  const activeKinds = kinds.filter((k) => k.isActive);
  const [title, setTitle] = useState('');
  const [kindCode, setKindCode] = useState(activeKinds[0]?.kindCode ?? '');
  // v7.4：评分模型须明确选择来源，不设默认
  const [source, setSource] = useState<'' | 'derive' | 'version' | 'later'>('');
  const [derivedId, setDerivedId] = useState('');
  const [rubricId, setRubricId] = useState('');
  const [pastReviews, setPastReviews] = useState<ReviewRow[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ reviews: ReviewRow[] }>('/reviews')
      .then((d) => setPastReviews((d.reviews ?? []).filter((r) => r.status !== 'PLANNING')))
      .catch(() => setPastReviews([]));
  }, []);

  // 可派生的往次评审：已开评（所用版本已完成），同种类在前，再按新建时间从新到旧
  const deriveOptions = useMemo(
    () =>
      [...pastReviews].sort(
        (a, b) =>
          Number(b.kindCode === kindCode) - Number(a.kindCode === kindCode) ||
          b.createdAt.localeCompare(a.createdAt),
      ),
    [pastReviews, kindCode],
  );

  const sourceReady =
    source === 'later' ||
    (source === 'derive' && !!derivedId) ||
    (source === 'version' && !!rubricId);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceReady) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<ReviewDetail>('/reviews', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          kindCode,
          ...(source === 'derive' ? { derivedFromReviewId: derivedId } : {}),
          ...(source === 'version' ? { rubricId } : {}),
          projectIds: [...selected],
        }),
      });
      onCreated(res.review.id);
    } catch (err) {
      setError(errorMessage(err, '新建评审失败'));
    } finally {
      setBusy(false);
    }
  };

  const radio = (value: typeof source, label: string) => (
    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
      <input
        type="radio"
        name="rubric-source"
        checked={source === value}
        onChange={() => setSource(value)}
      />
      {label}
    </label>
  );

  return (
    <div className="fixed inset-0 z-40 bg-slate-900/40 flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="bg-white rounded-xl shadow-xl w-full max-w-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">新建评审</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">评审名称</label>
            <input
              required
              maxLength={100}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="如 26 年第一批立项评审"
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">评审种类</label>
            <select
              required
              value={kindCode}
              onChange={(e) => setKindCode(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs"
            >
              {activeKinds.map((k) => (
                <option key={k.kindCode} value={k.kindCode}>
                  {k.name}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2 space-y-2">
            <div className="text-[11px] font-medium text-slate-600">
              评分模型（含再评规则；须选择一项，创建后可在评审里修改或从 Excel 导入）
            </div>
            <div className="flex flex-wrap gap-4">
              {radio('derive', '派生自往次评审')}
              {radio('version', '选用一个完成的版本')}
              {radio('later', '暂不选，稍后导入或选用')}
            </div>
            {source === 'derive' && (
              <select
                value={derivedId}
                onChange={(e) => setDerivedId(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs"
              >
                <option value="">请选择往次评审（只列已开评的，同种类在前）</option>
                {deriveOptions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.reviewCode} {r.title}（{r.kindName}）
                  </option>
                ))}
              </select>
            )}
            {source === 'derive' && deriveOptions.length === 0 && (
              <div className="text-[11px] text-amber-700">还没有已开评的评审可以派生。</div>
            )}
            {source === 'version' && (
              <select
                value={rubricId}
                onChange={(e) => setRubricId(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs"
              >
                <option value="">请选择一个完成的版本</option>
                {rubrics.map((r) => (
                  <option key={r.id} value={r.id}>
                    {rubricVersionLabel(r)}
                  </option>
                ))}
              </select>
            )}
            {source === 'later' && (
              <div className="text-[11px] text-slate-500">
                评审先不带评分模型；开评前须在评审里导入或选用并确认。
              </div>
            )}
          </div>
        </div>
        <div>
          <div className="text-[11px] font-medium text-slate-600 mb-1">参评项目（可稍后再加）</div>
          <ProjectPicker
            projects={projects}
            batches={batches}
            selected={selected}
            locked={new Set()}
            onChange={setSelected}
          />
        </div>
        {error && <div className="text-xs text-red-600">{error}</div>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={busy || !kindCode || !sourceReady}
            className="px-4 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {busy ? '创建中...' : '创建评审'}
          </button>
        </div>
      </form>
    </div>
  );
}
