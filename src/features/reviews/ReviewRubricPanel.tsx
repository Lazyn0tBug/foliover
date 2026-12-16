import { useEffect, useState } from 'react';
import { CheckCircle2, FileSpreadsheet, Lock, Pencil, X } from 'lucide-react';
import {
  describeItemRule,
  type FormulaIssueDTO,
  type HybridRubricSchemaDTO,
} from '../../../packages/rubric-core/src/index.ts';
import { apiFetch, formatDateTime } from '../../lib/api.ts';
import {
  loadSelectableRubricVersions,
  rubricVersionLabel,
  type RubricVersionOption,
} from '../../lib/rubric-options.ts';
import {
  CompileExcelModal,
  RubricWorkshop,
  type RubricSavePayload,
} from '../rubrics/RubricsView.tsx';

/**
 * v7.3：评审里的评分模型。开评前业务管理员可以：改选一个完成的版本、从 Excel 导入、
 * 修改（第一次修改生成同一模型的新版本）、逐项检查后确认。开评须已确认当前内容；开评后只读。
 */

interface ReviewRubricView {
  reviewId: string;
  rubric: {
    id: string;
    code: string;
    name: string;
    version: number;
    completedAt: string | null;
    revision: number;
    schemaJson: HybridRubricSchemaDTO;
    sopMarkdown: string;
    sourceMetaJson?: Record<string, unknown>;
  } | null;
  owned: boolean;
  locked: boolean;
  confirmation: {
    confirmedBy: string | null;
    confirmedAt: string | null;
    confirmedRevision: number | null;
    current: boolean;
  };
  formulaErrors: FormulaIssueDTO[];
}

const errText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

export function ReviewRubricPanel({
  reviewId,
  closed,
  onChanged,
}: {
  reviewId: string;
  closed: boolean;
  /** 评分模型变化后刷新评审详情 */
  onChanged: () => void;
}) {
  const [view, setView] = useState<ReviewRubricView | null>(null);
  const [options, setOptions] = useState<RubricVersionOption[]>([]);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const load = async () => {
    try {
      setView(await apiFetch<ReviewRubricView>(`/reviews/${reviewId}/rubric`));
    } catch (err) {
      setBanner({ type: 'err', text: errText(err, '读取评审的评分模型失败') });
    }
  };

  useEffect(() => {
    void load();
    loadSelectableRubricVersions()
      .then(setOptions)
      .catch(() => setOptions([]));
  }, [reviewId]);

  if (!view) {
    return (
      <section className="bg-white border border-slate-200 rounded-lg p-4 text-xs text-slate-400">
        正在读取评分模型...
      </section>
    );
  }

  const { rubric, locked, confirmation } = view;
  const editable = !locked && !closed;

  const afterChange = async (text: string) => {
    await load();
    onChanged();
    setBanner({ type: 'ok', text });
  };

  const reselect = async () => {
    if (!pick) return;
    if (
      view.owned &&
      !window.confirm('改选后，本评审修改中的版本如果没有别处在用会被删除。确认改选？')
    ) {
      return;
    }
    setBusy(true);
    setBanner(null);
    try {
      await apiFetch(`/reviews/${reviewId}`, {
        method: 'PATCH',
        body: JSON.stringify({ rubricId: pick }),
      });
      setPick('');
      await afterChange('已改选评分模型，请检查后确认。');
    } catch (err) {
      setBanner({ type: 'err', text: errText(err, '改选失败') });
    } finally {
      setBusy(false);
    }
  };

  const status = !rubric
    ? { label: '未选用', tone: 'text-slate-500' }
    : confirmation.current
      ? { label: '已确认', tone: 'text-emerald-700' }
      : confirmation.confirmedRevision !== null
        ? { label: '确认后有修改，需重新确认', tone: 'text-amber-700' }
        : { label: '未确认', tone: 'text-amber-700' };

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">评分模型</h2>
        {locked && (
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
            <Lock className="w-3 h-3" />
            评审已开评，评分模型只读
          </span>
        )}
      </div>

      {banner && (
        <div
          className={`p-2.5 rounded border text-xs ${
            banner.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {banner.text}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        {rubric ? (
          <>
            <span className="font-medium text-slate-900">
              {rubric.name} v{rubric.version}
            </span>
            <span className="font-mono text-slate-500">{rubric.code}</span>
            <span className={rubric.completedAt ? 'text-emerald-700' : 'text-amber-700'}>
              {rubric.completedAt ? '完成' : view.owned ? '本评审修改中' : '编辑中'}
            </span>
            <span className={`font-medium ${status.tone}`}>{status.label}</span>
            {confirmation.current && confirmation.confirmedAt && (
              <span className="text-slate-500">
                确认于 {formatDateTime(confirmation.confirmedAt)}
              </span>
            )}
          </>
        ) : (
          <span className="text-slate-500">还没有选用评分模型。</span>
        )}
      </div>

      {view.formulaErrors.length > 0 && (
        <div className="text-[11px] text-red-700">
          有 {view.formulaErrors.length} 个公式有错误，改正后才能确认：
          {view.formulaErrors.map((f) => `「${f.title}」${f.message}`).join('；')}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {rubric && (
          <button
            type="button"
            onClick={() => setWorkshopOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50"
          >
            <Pencil className="w-3.5 h-3.5" />
            {editable ? '查看与修改' : '查看'}
          </button>
        )}
        {editable && rubric && (
          <button
            type="button"
            disabled={busy || view.formulaErrors.length > 0 || confirmation.current}
            onClick={() => setConfirmOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {confirmation.current ? '已确认' : '逐项检查并确认'}
          </button>
        )}
        {editable && (
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            从 Excel 导入
          </button>
        )}
        {editable && (
          <span className="inline-flex items-center gap-1.5">
            <select
              value={pick}
              onChange={(e) => setPick(e.target.value)}
              className="rounded-md border border-slate-300 px-2 py-1.5 text-xs max-w-72"
            >
              <option value="">改选一个完成的版本…</option>
              {options
                .filter((o) => o.id !== rubric?.id)
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {rubricVersionLabel(o)}
                  </option>
                ))}
            </select>
            <button
              type="button"
              disabled={busy || !pick}
              onClick={() => void reselect()}
              className="px-3 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              改选
            </button>
          </span>
        )}
      </div>
      {editable && (
        <p className="text-[11px] text-slate-500">
          第一次修改会把所选版本复制为同一模型的新版本，归本评审修改；之后的修改都在这个版本上。
          修改、导入或改选后须重新确认；开评须已确认，开评后这个版本即为完成，可被其他评审选用。
        </p>
      )}

      {workshopOpen && rubric && (
        <div className="fixed inset-0 z-40 overflow-y-auto bg-slate-50 p-6">
          <RubricWorkshop
            initialRubric={rubric}
            editable={editable}
            closeLabel="返回评审"
            onClose={() => {
              setWorkshopOpen(false);
              void load();
              onChanged();
            }}
            onSave={
              editable
                ? async (payload: RubricSavePayload) => {
                    const res = await apiFetch<{ rubricId: string }>(
                      `/reviews/${reviewId}/rubric`,
                      { method: 'PUT', body: JSON.stringify(payload) },
                    );
                    return apiFetch<any>(`/rubrics/${res.rubricId}`);
                  }
                : undefined
            }
            copilotUrl={editable ? `/reviews/${reviewId}/rubric/copilot/chat` : undefined}
            headerSlot={
              editable ? (
                <span className="text-[11px] text-slate-500">保存后回到评审页确认</span>
              ) : undefined
            }
          />
        </div>
      )}

      {importOpen && (
        <CompileExcelModal
          uploadUrl={`/reviews/${reviewId}/rubric/import-excel`}
          onClose={() => setImportOpen(false)}
          onCompiled={(res) => {
            setImportOpen(false);
            const n = res.formulaErrors?.length ?? 0;
            void afterChange(
              `已导入为新的评分模型「${res.rubric?.name ?? ''}」v1${
                n > 0 ? `，有 ${n} 个公式有错误，请修改` : ''
              }，请逐项检查后确认。`,
            );
          }}
        />
      )}

      {confirmOpen && rubric && (
        <ConfirmRubricModal
          rubric={rubric}
          onClose={() => setConfirmOpen(false)}
          onConfirm={async () => {
            await apiFetch(`/reviews/${reviewId}/rubric/confirm`, {
              method: 'POST',
              body: JSON.stringify({ revision: rubric.revision }),
            });
            setConfirmOpen(false);
            await afterChange('评分模型已确认，可以开评。');
          }}
        />
      )}
    </section>
  );
}

/** 逐项检查：每项打勾或一次全部确认。勾选只是检查辅助，不保存。 */
function ConfirmRubricModal({
  rubric,
  onClose,
  onConfirm,
}: {
  rubric: NonNullable<ReviewRubricView['rubric']>;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const items = rubric.schemaJson.dimensions.flatMap((d) =>
    d.items.map((it) => ({ dimension: d.title, item: it })),
  );
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allTicked = items.every((x) => ticked.has(x.item.itemId));

  const toggle = (id: string) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            确认评分模型：{rubric.name} v{rubric.version}
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto text-xs space-y-2">
          <p className="text-slate-500">
            请逐项核对评分规则（尤其是 AI 写出的客观项公式），全部勾选或点「全部确认」后提交。
          </p>
          <table className="w-full">
            <tbody className="divide-y divide-slate-100">
              {items.map(({ dimension, item }) => (
                <tr key={item.itemId}>
                  <td className="py-1.5 pr-2 align-top">
                    <input
                      type="checkbox"
                      checked={ticked.has(item.itemId)}
                      onChange={() => toggle(item.itemId)}
                    />
                  </td>
                  <td className="py-1.5 pr-3 align-top text-slate-500">{dimension}</td>
                  <td className="py-1.5 pr-3 align-top text-slate-900">{item.title}</td>
                  <td className="py-1.5 align-top text-slate-600">
                    {describeItemRule(item)}
                    {item.scoring.method === 'OBJECTIVE' && (
                      <div className="font-mono text-[11px] text-slate-500">
                        {item.scoring.formula}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {error && <div className="text-red-600">{error}</div>}
        </div>
        <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setTicked(new Set(items.map((x) => x.item.itemId)))}
            className="px-3.5 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700"
          >
            全部确认
          </button>
          <button
            type="button"
            disabled={!allTicked || busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onConfirm();
              } catch (err) {
                setError(errText(err, '确认失败'));
              } finally {
                setBusy(false);
              }
            }}
            className="px-4 py-1.5 rounded-md bg-emerald-600 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            提交确认
          </button>
        </div>
      </div>
    </div>
  );
}
