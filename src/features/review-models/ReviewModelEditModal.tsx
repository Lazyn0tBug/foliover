import { useState } from 'react';
import { createReviewModel, updateReviewModel, type ReviewModel } from '../../api/templates.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Modal } from '../../components/Modal.tsx';
import { Notice } from '../../components/Notice.tsx';
import {
  CONFIRM_BASIS_LABELS,
  REVIEW_MODE_LABELS,
  REVIEW_NATURE_LABELS,
  draftOf,
  draftToBody,
  emptyDraft,
  withMaxRounds,
  withNature,
  type ReviewModelDraft,
} from './review-model-form.ts';

const LABEL = 'block text-xs font-medium text-slate-700 mb-1';
const INPUT = 'w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm';

/** 新增或修改评审模型。修改只影响之后选用它的评审。 */
export function ReviewModelEditModal({
  model,
  onClose,
  onSaved,
}: {
  /** 为空即新增 */
  model: ReviewModel | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<ReviewModelDraft>(model ? draftOf(model) : emptyDraft());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<ReviewModelDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const advisory = draft.nature === 'ADVISORY';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const body = draftToBody(draft);
      if (model) await updateReviewModel(model.id, body);
      else await createReviewModel(body);
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '保存评审模型失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={model ? `修改评审模型 · ${model.code}` : '新增评审模型'}
      size="lg"
      onClose={onClose}
      closeDisabled={saving}
    >
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className={LABEL}>名称</label>
            <input
              required
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
              className={INPUT}
            />
          </div>
          <div>
            <label className={LABEL}>性质</label>
            <select
              value={draft.nature}
              onChange={(e) => setDraft((d) => withNature(d, e.target.value as typeof d.nature))}
              className={`${INPUT} bg-white`}
            >
              {Object.entries(REVIEW_NATURE_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
            {advisory && (
              <p className="mt-1 text-[11px] text-slate-500">
                建议性评审只记建议与意见，不判定通过与否，只有一次。
              </p>
            )}
          </div>
          <div>
            <label className={LABEL}>组织方式</label>
            <select
              value={draft.reviewMode}
              onChange={(e) => set({ reviewMode: e.target.value as typeof draft.reviewMode })}
              className={`${INPUT} bg-white`}
            >
              {Object.entries(REVIEW_MODE_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL}>
              专家人数（{draft.reviewMode === 'FORMAL_MEETING' ? '每场' : '每个项目'}，可不填）
            </label>
            <input
              inputMode="numeric"
              value={draft.requiredExperts}
              onChange={(e) => set({ requiredExperts: e.target.value })}
              className={INPUT}
            />
          </div>
          <div>
            <label className={LABEL}>最多次数</label>
            <input
              inputMode="numeric"
              required
              disabled={advisory}
              value={draft.maxRounds}
              onChange={(e) => setDraft((d) => withMaxRounds(d, e.target.value))}
              className={INPUT}
            />
          </div>
          <div className="col-span-2">
            <label className={LABEL}>各次分数上限（空白为满分）</label>
            <div className="flex flex-wrap gap-2">
              {draft.scoreCaps.map((cap, i) => (
                <label key={i} className="flex items-center gap-1 text-xs text-slate-600">
                  第 {i + 1} 次
                  <input
                    inputMode="decimal"
                    value={cap}
                    placeholder="满分"
                    onChange={(e) =>
                      set({
                        scoreCaps: draft.scoreCaps.map((c, j) => (j === i ? e.target.value : c)),
                      })
                    }
                    className="w-20 rounded-md border border-slate-300 px-2 py-1 text-sm"
                  />
                </label>
              ))}
            </div>
          </div>
          <div>
            <label className={LABEL}>确认依据</label>
            <select
              value={draft.confirmBasis}
              onChange={(e) => set({ confirmBasis: e.target.value as typeof draft.confirmBasis })}
              className={`${INPUT} bg-white`}
            >
              {Object.entries(CONFIRM_BASIS_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end gap-4 pb-1.5 text-xs text-slate-700">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={draft.allowRevoke}
                onChange={(e) => set({ allowRevoke: e.target.checked })}
              />
              能撤回
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={draft.isActive}
                onChange={(e) => set({ isActive: e.target.checked })}
              />
              启用
            </label>
          </div>
          <div className="col-span-2">
            <label className={LABEL}>说明</label>
            <textarea
              rows={2}
              value={draft.description}
              onChange={(e) => set({ description: e.target.value })}
              className={INPUT}
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-3.5 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-3.5 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {saving ? '保存中...' : '保存'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
