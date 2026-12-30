import { useEffect, useState } from 'react';
import { CheckCircle2, FileCheck2, Undo2, XCircle } from 'lucide-react';
import type { ProjectProgress } from '../../../../packages/domain/src/research/stages.ts';
import {
  getProjectInitiation,
  registerInitiationConfirmation,
  returnInitiationProject,
  withdrawInitiationProject,
  type InitiationRecord,
} from '../../../api/confirmations.ts';
import { listProjectMaterials } from '../../../api/materials.ts';
import { formatDateTime } from '../../../lib/api.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { FeedbackNotice, type Feedback } from '../../../components/Notice.tsx';
import { useConfirm } from '../../../components/ConfirmDialog.tsx';
import type { PickableMaterial } from '../../../components/MaterialPickModal.tsx';

const RESULT_LABELS: Record<string, string> = {
  INITIATED: '已立项（进入日常管理）',
  NOT_INITIATED: '未立项',
  RETURNED: '业务管理员退回（未立项）',
  WITHDRAWN: '项目负责人撤回（未立项）',
};

/**
 * 立项确认与退回、撤回面板（DOC-02 §6.1、§8.2）：
 * - 项目在立项环节且进行中时，业务管理员可登记立项确认（已立项/未立项）或退回，项目负责人可主动撤回；
 * - 均提供二次确认，登记后生效，不设更正/撤销流程。
 */
export function InitiationPanel({
  projectId,
  progress,
  canManage,
  isOwner,
  onChanged,
}: {
  projectId: string;
  progress: ProjectProgress;
  canManage: boolean;
  isOwner: boolean;
  onChanged: () => Promise<void>;
}) {
  const [records, setRecords] = useState<InitiationRecord[]>([]);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'CONFIRM' | 'RETURN' | 'WITHDRAW' | null>(null);
  const [confirmResult, setConfirmResult] = useState<'INITIATED' | 'NOT_INITIATED'>('INITIATED');
  const [note, setNote] = useState('');
  const [materialIds, setMaterialIds] = useState<string[]>([]);
  const [materials, setMaterials] = useState<PickableMaterial[]>([]);
  const { confirm, confirmDialog } = useConfirm();

  const load = async () => {
    try {
      const res = await getProjectInitiation(projectId);
      setRecords(res.records);
    } catch {
      setRecords([]);
    }
  };

  useEffect(() => {
    void load();
  }, [projectId, progress.outcome, progress.stageCode]);

  const inInitiation = progress.outcome === 'ONGOING' && progress.stageCode === 'INITIATION';
  if (!inInitiation && records.length === 0) return null;

  const submitConfirm = async () => {
    const label = confirmResult === 'INITIATED' ? '已立项（进入日常管理）' : '未立项（终止立项）';
    const ok = await confirm({
      title: '确认立项登记',
      message: `确定将本项目登记为「${label}」？登记后即时生效，不能修改。`,
      confirmLabel: '确认登记',
      danger: confirmResult === 'NOT_INITIATED',
    });
    if (!ok) return;
    setBusy(true);
    setFeedback(null);
    try {
      await registerInitiationConfirmation(projectId, {
        result: confirmResult,
        materialIds,
        note: note.trim() || null,
      });
      setMode(null);
      setNote('');
      setMaterialIds([]);
      setFeedback({ type: 'ok', text: `已登记：${label}。` });
      await load();
      await onChanged();
    } catch (err) {
      setFeedback({ type: 'err', text: errorMessage(err, '立项确认登记失败') });
    } finally {
      setBusy(false);
    }
  };

  const submitTerminate = async (kind: 'RETURN' | 'WITHDRAW') => {
    const title = kind === 'RETURN' ? '退回立项项目' : '主动撤回立项项目';
    const ok = await confirm({
      title,
      message: `确定${title}？项目结局将变为「未立项」，未终结的评审项将关闭，且不再进入后续任务。`,
      confirmLabel: kind === 'RETURN' ? '确认退回' : '确认撤回',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (kind === 'RETURN') {
        await returnInitiationProject(projectId, { reason: note.trim() });
      } else {
        await withdrawInitiationProject(projectId, { reason: note.trim() });
      }
      setMode(null);
      setNote('');
      setFeedback({ type: 'ok', text: kind === 'RETURN' ? '已退回该项目。' : '已撤回该项目。' });
      await load();
      await onChanged();
    } catch (err) {
      setFeedback({ type: 'err', text: errorMessage(err, `${title}失败`) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <FileCheck2 className="w-4 h-4 text-slate-500" />
            立项确认与立项处置
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            项目进入日常管理以立项确认为准（优先依据立项批复、立项合同）；立项中可由业务管理员退回或项目负责人主动撤回。
          </p>
        </div>
        {inInitiation && mode === null && (
          <div className="flex flex-wrap items-center gap-2">
            {canManage && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMode('CONFIRM');
                    setConfirmResult('INITIATED');
                    setNote('');
                    setMaterialIds([]);
                    void listProjectMaterials(projectId)
                      .then((list) =>
                        setMaterials(
                          list.groups.flatMap((g) =>
                            g.copies.map((c) => ({
                              id: c.latest.id,
                              title: c.latest.title,
                              kindName: g.kindName,
                              versionNo: c.latest.versionNo,
                            })),
                          ),
                        ),
                      )
                      .catch(() => setMaterials([]));
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md btn-primary"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  登记立项确认
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('RETURN');
                    setNote('');
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  退回项目
                </button>
              </>
            )}
            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  setMode('WITHDRAW');
                  setNote('');
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
              >
                <Undo2 className="w-3.5 h-3.5" />
                主动撤回立项
              </button>
            )}
          </div>
        )}
      </div>

      <FeedbackNotice feedback={feedback} />

      {mode === 'CONFIRM' && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/30 p-3 space-y-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                checked={confirmResult === 'INITIATED'}
                onChange={() => setConfirmResult('INITIATED')}
              />
              <span className="font-medium text-emerald-700">已立项（进入日常管理）</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                checked={confirmResult === 'NOT_INITIATED'}
                onChange={() => setConfirmResult('NOT_INITIATED')}
              />
              <span className="font-medium text-red-700">未立项</span>
            </label>
          </div>
          <div className="space-y-1.5">
            <div className="text-[11px] text-slate-600">
              {confirmResult === 'INITIATED'
                ? '依据资料（已立项须至少选 1 份本项目资料，建议选立项批复、立项合同）：'
                : '依据资料（可选）：'}
            </div>
            {materials.length === 0 ? (
              <div className="text-[11px] text-slate-400">
                本项目暂无资料，请先在项目资料页上传或登记立项批复/合同。
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {materials.map((m) => (
                  <label
                    key={m.id}
                    className="flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2 py-1 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={materialIds.includes(m.id)}
                      onChange={() =>
                        setMaterialIds((prev) =>
                          prev.includes(m.id) ? prev.filter((id) => id !== m.id) : [...prev, m.id],
                        )
                      }
                    />
                    <span className="truncate">
                      {m.title}（{m.kindName} · v{m.versionNo}）
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
          <textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={confirmResult === 'INITIATED' ? '说明（可选）' : '未立项原因（必填）'}
            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 bg-white"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={
                busy ||
                (confirmResult === 'INITIATED' && materialIds.length === 0) ||
                (confirmResult === 'NOT_INITIATED' && !note.trim())
              }
              onClick={() => void submitConfirm()}
              className="px-3 py-1.5 rounded-md btn-primary disabled:opacity-60"
            >
              提交立项确认
            </button>
            <button
              type="button"
              onClick={() => setMode(null)}
              className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {(mode === 'RETURN' || mode === 'WITHDRAW') && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/40 p-3 space-y-2.5">
          <div className="font-medium text-slate-900">
            {mode === 'RETURN' ? '填写退回原因（必填）' : '填写撤回原因（必填）'}
          </div>
          <textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="请写明退回或撤回原因..."
            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 bg-white"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || !note.trim()}
              onClick={() => void submitTerminate(mode)}
              className="px-3 py-1.5 rounded-md bg-red-600 text-white hover:bg-red-700 disabled:opacity-60"
            >
              {mode === 'RETURN' ? '确认退回' : '确认撤回'}
            </button>
            <button
              type="button"
              onClick={() => setMode(null)}
              className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {records.length > 0 && (
        <ul className="divide-y divide-slate-100">
          {records.map((r) => (
            <li key={r.id} className="py-2 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-slate-900">
                  {RESULT_LABELS[r.result] ?? r.result}
                </span>
                <span className="text-slate-500">
                  {r.registeredByName ?? r.registeredBy} · {formatDateTime(r.registeredAt)}
                </span>
              </div>
              {r.note && <div className="text-slate-600">说明：{r.note}</div>}
              {r.materials.length > 0 && (
                <div className="text-[11px] text-slate-500">
                  依据资料：{r.materials.map((m) => `${m.title}（v${m.versionNo}）`).join('、')}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {confirmDialog}
    </section>
  );
}
