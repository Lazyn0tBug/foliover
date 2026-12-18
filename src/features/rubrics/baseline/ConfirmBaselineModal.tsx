import { useState } from 'react';
import { describeItemRule } from '../../../../packages/rubric-core/src/index.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { Modal } from '../../../components/Modal.tsx';
import { Notice } from '../../../components/Notice.tsx';
import { confirmItems, toggleTick, type BaselineContent } from './baseline.ts';

/**
 * 逐项检查后确认一份基线（评审里与评分模型页共用）：每项打勾或一次全部确认。
 * 勾选只是检查辅助，不保存；onConfirm 出错时弹窗保持打开并显示原因。
 */
export function ConfirmBaselineModal({
  rubric,
  onClose,
  onConfirm,
}: {
  rubric: Pick<BaselineContent, 'name' | 'revision' | 'schemaJson'>;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const items = confirmItems(rubric);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allTicked = items.every((x) => ticked.has(x.item.itemId));

  const toggle = (id: string) => setTicked((prev) => toggleTick(prev, id));

  return (
    <Modal
      title={
        <>
          确认评分模型：{rubric.name}（修订 {rubric.revision}）
        </>
      }
      size="3xl"
      onClose={onClose}
      footer={
        <>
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
                setError(errorMessage(err, '确认失败'));
              } finally {
                setBusy(false);
              }
            }}
            className="px-4 py-1.5 rounded-md bg-emerald-600 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            提交确认
          </button>
        </>
      }
      closeDisabled={busy}
    >
      <div className="space-y-2">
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
        {error && <Notice>{error}</Notice>}
      </div>
    </Modal>
  );
}
