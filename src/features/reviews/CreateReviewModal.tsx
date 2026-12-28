import { useEffect, useMemo, useState } from 'react';
import { Modal } from '../../components/Modal.tsx';
import { createReview, listReviews } from '../../api/reviews.ts';
import {
  loadSelectableBaselines,
  sortSelectableBaselines,
  type RubricBaselineOption,
} from '../../lib/rubric-options.ts';
import { BaselineOptionGroups } from '../rubrics/baseline/BaselineOptionGroups.tsx';
import { errorMessage } from '../../lib/errors.ts';
import type { KindOption, ProjectSetOption, ProjectOption, ReviewRow } from './review-types.ts';
import { ProjectPicker } from './ReviewFormParts.tsx';
import { Notice } from '../../components/Notice.tsx';

export function CreateReviewModal({
  kinds,
  rubrics,
  projects,
  projectSets,
  onClose,
  onCreated,
}: {
  kinds: KindOption[];
  rubrics: RubricBaselineOption[];
  projects: ProjectOption[];
  projectSets: ProjectSetOption[];
  onClose: () => void;
  onCreated: (reviewId: string) => void;
}) {
  const activeKinds = kinds.filter((k) => k.isActive);
  const [title, setTitle] = useState('');
  const [kindCode, setKindCode] = useState(activeKinds[0]?.kindCode ?? '');
  // 评分模型须明确选择来源，不设默认
  const [source, setSource] = useState<'' | 'derive' | 'baseline' | 'later'>('');
  const [derivedId, setDerivedId] = useState('');
  const [baselineId, setBaselineId] = useState('');
  const [baselines, setBaselines] = useState<RubricBaselineOption[]>(rubrics);
  const [pastReviews, setPastReviews] = useState<ReviewRow[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listReviews()
      .then((d) => setPastReviews(d.reviews.filter((r) => r.status !== 'PLANNING')))
      .catch(() => setPastReviews([]));
    loadSelectableBaselines()
      .then(setBaselines)
      .catch(() => {});
  }, []);

  // 可派生的往次评审：已开评（其基线已冻结），同种类在前，再按新建时间从新到旧
  const deriveOptions = useMemo(
    () =>
      [...pastReviews].sort(
        (a, b) =>
          Number(b.kindCode === kindCode) - Number(a.kindCode === kindCode) ||
          b.createdAt.localeCompare(a.createdAt),
      ),
    [pastReviews, kindCode],
  );

  // 可选用的基线：不含临时基线，同种类的已开评评审基线优先，初始基线标是否已确认
  const selectableBaselines = useMemo(
    () => sortSelectableBaselines(baselines, kindCode),
    [baselines, kindCode],
  );
  const pickedBaseline = useMemo(
    () => selectableBaselines.find((b) => b.baselineId === baselineId) ?? null,
    [selectableBaselines, baselineId],
  );

  const sourceReady =
    source === 'later' ||
    (source === 'derive' && !!derivedId) ||
    (source === 'baseline' && !!baselineId);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceReady) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createReview({
        title: title.trim(),
        kindCode,
        ...(source === 'derive' ? { derivedFromReviewId: derivedId } : {}),
        ...(source === 'baseline' ? { baselineId } : {}),
        projectIds: [...selected],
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
    <Modal title="新建评审" size="2xl" onClose={onClose} closeDisabled={busy}>
      <form onSubmit={submit} className="space-y-4">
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
              {radio('baseline', '选用一份基线')}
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
            {source === 'baseline' && (
              <>
                <select
                  value={baselineId}
                  onChange={(e) => setBaselineId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs"
                >
                  <option value="">
                    请选择一份基线（已开评评审的基线同种类在前，或评分模型初始基线）
                  </option>
                  <BaselineOptionGroups options={baselines} kindCode={kindCode} />
                </select>
                {selectableBaselines.length === 0 && (
                  <div className="text-[11px] text-amber-700">
                    还没有可选用的基线（可先选「暂不选，稍后导入或选用」，或在评分模型页新建）。
                  </div>
                )}
                {pickedBaseline?.kind === 'INITIAL' && !pickedBaseline.confirmed && (
                  <div className="text-[11px] text-amber-700">
                    所选初始基线尚未确认；选用后会复制为本评审的临时基线，开评前须在本评审中逐项检查并确认。
                  </div>
                )}
              </>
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
            projectSets={projectSets}
            selected={selected}
            locked={new Set()}
            onChange={setSelected}
          />
        </div>
        {error && <Notice>{error}</Notice>}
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
    </Modal>
  );
}
