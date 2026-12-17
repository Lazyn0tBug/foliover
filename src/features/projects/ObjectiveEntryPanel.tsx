import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ObjectiveEntryItemDTO,
  ObjectiveEntryViewDTO,
} from '../../../packages/rubric-core/src/index.ts';
import { ApiError, apiFetch, formatDateTime } from '../../lib/api.ts';
import { errorMessage } from '../../../packages/domain/src/common/errors.ts';

/**
 * v7.2 客观数据录入（业务管理员，执行节点筹备期）：
 * 每个客观项录入「应完成」「已完成」两个个数，或在可不适用的项填「/」。
 * 逐行自动保存（停止输入片刻或离开输入框时保存），保存时由后端按公式算出结果；
 * 开评前须全部录完，开评后冻结只读。
 */

interface RowDraft {
  target: string;
  actual: string;
  notApplicable: boolean;
  comment: string;
}

type RowStatus =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'error'; message: string };

const AUTOSAVE_DELAY_MS = 800;

function draftOf(item: ObjectiveEntryItemDTO): RowDraft {
  const v = item.value;
  return {
    target: v?.target !== undefined && v?.target !== null ? String(v.target) : '',
    actual: v?.actual !== undefined && v?.actual !== null ? String(v.actual) : '',
    notApplicable: v?.notApplicable === true,
    comment: v?.comment ?? '',
  };
}

/** 空串为 null；不是数字的原样交给后端，由后端逐项指出错误 */
function toCount(raw: string): number | null {
  const t = raw.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

function resultText(item: ObjectiveEntryItemDTO): string {
  const v = item.value;
  if (!v?.complete || !v.result) return '未录完';
  if (v.notApplicable) {
    return item.kind === 'SCORE' ? `不适用（按 ${v.result.score ?? 0} 分计）` : '不适用';
  }
  if (item.kind === 'SCORE') return `${v.result.score ?? '—'} / ${item.maxScore ?? '—'} 分`;
  return v.result.passed ? '通过' : '不通过';
}

function rowErrorMessage(err: unknown, itemId: string): string {
  if (err instanceof ApiError && Array.isArray(err.details)) {
    const hit = (err.details as Array<{ itemId?: string; message?: string }>).find(
      (d) => d.itemId === itemId,
    );
    if (hit?.message) return hit.message;
  }
  return errorMessage(err, '保存失败');
}

export function ObjectiveEntryPanel({
  execId,
  reloadKey,
  onProgress,
}: {
  execId: string;
  /** 评分模型保存后变化，用于重新读取（换评分模型时后端会重算并清除不再适用的项） */
  reloadKey: number;
  onProgress: (progress: { total: number; entered: number }) => void;
}) {
  const [view, setView] = useState<ObjectiveEntryViewDTO | null>(null);
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [status, setStatus] = useState<Record<string, RowStatus>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;

  /** 整体读取后：用后端数据重置全部输入 */
  const applyView = useCallback(
    (next: ObjectiveEntryViewDTO) => {
      setView(next);
      onProgress(next.progress);
      const all: Record<string, RowDraft> = {};
      for (const item of next.items) all[item.itemId] = draftOf(item);
      draftsRef.current = all;
      setDrafts(all);
    },
    [onProgress],
  );

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    apiFetch<ObjectiveEntryViewDTO>(`/executions/${execId}/objective`)
      .then((res) => {
        if (cancelled) return;
        setStatus({});
        applyView(res);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(errorMessage(err, '读取客观数据失败'));
      });
    return () => {
      cancelled = true;
    };
  }, [execId, reloadKey, applyView]);

  useEffect(
    () => () => {
      for (const t of Object.values(timers.current)) clearTimeout(t);
    },
    [],
  );

  const saveRow = async (itemId: string) => {
    clearTimeout(timers.current[itemId]);
    delete timers.current[itemId];
    const d = draftsRef.current[itemId];
    if (!d) return;
    setStatus((s) => ({ ...s, [itemId]: { kind: 'saving' } }));
    try {
      const res = await apiFetch<ObjectiveEntryViewDTO>(`/executions/${execId}/objective`, {
        method: 'PUT',
        body: JSON.stringify({
          values: [
            d.notApplicable
              ? { itemId, notApplicable: true, comment: d.comment }
              : {
                  itemId,
                  target: toCount(d.target),
                  actual: toCount(d.actual),
                  comment: d.comment,
                },
          ],
        }),
      });
      // 只更新结果与进度，不覆盖输入框：别的行可能正在输入
      setView(res);
      onProgress(res.progress);
      setStatus((s) => ({ ...s, [itemId]: { kind: 'saved' } }));
    } catch (err) {
      setStatus((s) => ({
        ...s,
        [itemId]: { kind: 'error', message: rowErrorMessage(err, itemId) },
      }));
    }
  };

  const change = (itemId: string, patch: Partial<RowDraft>, immediate = false) => {
    // 先同步更新引用，立即保存时读到的是本次修改后的值
    const prev = draftsRef.current;
    const next = { ...prev, [itemId]: { ...prev[itemId]!, ...patch } };
    draftsRef.current = next;
    setDrafts(next);
    clearTimeout(timers.current[itemId]);
    if (immediate) void saveRow(itemId);
    else timers.current[itemId] = setTimeout(() => void saveRow(itemId), AUTOSAVE_DELAY_MS);
  };

  /** 离开输入框时：若还有待保存的修改，立即保存 */
  const saveRowIfDirty = (item: ObjectiveEntryItemDTO) => {
    if (timers.current[item.itemId] !== undefined) {
      clearTimeout(timers.current[item.itemId]);
      delete timers.current[item.itemId];
      return saveRow(item.itemId);
    }
    return undefined;
  };

  if (loadError) {
    return (
      <div className="p-2.5 rounded border border-red-200 bg-red-50 text-xs text-red-700">
        {loadError}
      </div>
    );
  }
  if (!view) return <div className="text-xs text-slate-400">正在读取客观数据...</div>;
  if (view.items.length === 0) return null;

  const editable = view.editable;
  const { total, entered } = view.progress;

  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-slate-700">客观数据（开评前须全部录完，开评后冻结）</span>
        <span
          className={`font-mono tabular-nums ${entered === total ? 'text-emerald-700' : 'text-amber-700'}`}
        >
          已录完 {entered} / {total} 项
        </span>
      </div>
      <div className="overflow-x-auto border border-slate-200 rounded">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="text-left font-medium px-3 py-2">评估项</th>
              <th className="text-left font-medium px-2 py-2 w-24">应完成</th>
              <th className="text-left font-medium px-2 py-2 w-24">已完成</th>
              <th className="text-center font-medium px-2 py-2 w-14">「/」</th>
              <th className="text-left font-medium px-2 py-2">说明</th>
              <th className="text-right font-medium px-3 py-2 w-40">结果</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {view.items.map((item) => {
              const d = drafts[item.itemId] ?? draftOf(item);
              const st = status[item.itemId] ?? { kind: 'idle' };
              const countsDisabled = !editable || d.notApplicable;
              return (
                <tr key={item.itemId} className="align-top">
                  <td className="px-3 py-2">
                    <div className="text-slate-800">
                      {item.title}
                      {item.bonus && <span className="ml-1 text-amber-700">（加分）</span>}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {item.dimensionTitle} ·{' '}
                      {item.kind === 'SCORE' ? `计分，满分 ${item.maxScore}` : '通过项'}
                      {item.unit ? ` · 单位：${item.unit}` : ''} ·{' '}
                      <span className="font-mono">{item.formula}</span>
                    </div>
                  </td>
                  <td className="px-2 py-2">
                    <input
                      type="number"
                      min={1}
                      step={1}
                      inputMode="numeric"
                      aria-label={`${item.title} 应完成`}
                      disabled={countsDisabled}
                      value={d.notApplicable ? '' : d.target}
                      onChange={(e) => change(item.itemId, { target: e.target.value })}
                      onBlur={() => editable && st.kind !== 'saving' && void saveRowIfDirty(item)}
                      className="w-full rounded border border-slate-300 px-2 py-1 font-mono tabular-nums disabled:bg-slate-50"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <input
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      aria-label={`${item.title} 已完成`}
                      disabled={countsDisabled}
                      value={d.notApplicable ? '' : d.actual}
                      onChange={(e) => change(item.itemId, { actual: e.target.value })}
                      onBlur={() => editable && st.kind !== 'saving' && void saveRowIfDirty(item)}
                      className="w-full rounded border border-slate-300 px-2 py-1 font-mono tabular-nums disabled:bg-slate-50"
                    />
                  </td>
                  <td className="px-2 py-2 text-center">
                    {item.allowNotApplicable ? (
                      <input
                        type="checkbox"
                        aria-label={`${item.title} 不适用`}
                        disabled={!editable}
                        checked={d.notApplicable}
                        onChange={(e) =>
                          change(
                            item.itemId,
                            e.target.checked
                              ? { notApplicable: true, target: '', actual: '' }
                              : { notApplicable: false },
                            true,
                          )
                        }
                      />
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                  </td>
                  <td className="px-2 py-2">
                    <input
                      type="text"
                      maxLength={1000}
                      aria-label={`${item.title} 说明`}
                      disabled={!editable}
                      value={d.comment}
                      onChange={(e) => change(item.itemId, { comment: e.target.value })}
                      placeholder="数据来源或说明（可不填）"
                      className="w-full rounded border border-slate-300 px-2 py-1 disabled:bg-slate-50"
                    />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div
                      className={`font-semibold ${
                        !item.value?.complete
                          ? 'text-slate-400'
                          : item.value.notApplicable
                            ? 'text-slate-500'
                            : item.value.result?.passed === false
                              ? 'text-red-700'
                              : 'text-emerald-700'
                      }`}
                    >
                      {resultText(item)}
                    </div>
                    <div className="text-[11px]">
                      {st.kind === 'saving' && <span className="text-slate-400">保存中...</span>}
                      {st.kind === 'saved' && <span className="text-emerald-600">已保存</span>}
                      {st.kind === 'error' && <span className="text-red-600">{st.message}</span>}
                      {st.kind === 'idle' && item.value?.enteredBy?.name && (
                        <span className="text-slate-400">
                          {item.value.enteredBy.name} · {formatDateTime(item.value.enteredAt)}
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
