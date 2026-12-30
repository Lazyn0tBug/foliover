import { useState } from 'react';
import { errorMessage } from '../lib/errors.ts';
import { Modal } from './Modal.tsx';
import { Notice } from './Notice.tsx';

/** 可以选作依据的一份资料 */
export interface PickableMaterial {
  id: string;
  title: string;
  kindName: string;
  versionNo: number;
  /** 是签字材料（按签字材料确认时只认这些） */
  signed?: boolean;
}

/**
 * 登记时选本项目资料作依据、再写一段文字的弹窗（评审确认、研发中止）。
 * textRequired 为是时文字必填；needSigned 为是时至少要选一份签字材料。
 */
export function MaterialPickModal({
  title,
  description,
  materials,
  textLabel,
  textRequired = false,
  needSigned = false,
  confirmText,
  danger = false,
  onClose,
  onConfirm,
}: {
  title: string;
  description: string;
  materials: readonly PickableMaterial[];
  textLabel: string;
  textRequired?: boolean;
  needSigned?: boolean;
  confirmText: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: (input: { materialIds: string[]; text: string }) => Promise<void>;
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listed = needSigned ? materials.filter((m) => m.signed) : materials;

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (textRequired && !text.trim()) {
      setError(`请填写${textLabel}`);
      return;
    }
    if (needSigned && picked.size === 0) {
      setError('请选本项目的签字材料');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm({ materialIds: [...picked], text: text.trim() });
    } catch (err) {
      setError(errorMessage(err, '登记失败'));
      setSubmitting(false);
    }
  };

  return (
    <Modal title={title} size="md" onClose={onClose} closeDisabled={submitting}>
      <p className="text-xs text-slate-600 leading-relaxed">{description}</p>
      {error && <Notice>{error}</Notice>}
      <form onSubmit={submit} className="space-y-4">
        <fieldset className="space-y-1.5">
          <legend className="text-xs font-medium text-slate-700 mb-1">
            依据资料{needSigned ? '（签字材料，至少选一份）' : '（可选）'}
          </legend>
          {listed.length === 0 ? (
            <p className="text-xs text-slate-500">
              {needSigned
                ? '本项目还没有签字材料，请先在项目资料里上传签字表。'
                : '本项目还没有资料。'}
            </p>
          ) : (
            listed.map((m) => (
              <label key={m.id} className="flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={picked.has(m.id)} onChange={() => toggle(m.id)} />
                <span>
                  {m.kindName} · {m.title}（第 {m.versionNo} 版）
                </span>
              </label>
            ))
          )}
        </fieldset>
        <label className="block space-y-1">
          <span className="text-xs font-medium text-slate-700">
            {textLabel}
            {textRequired ? '（必填）' : '（可选）'}
          </span>
          <textarea
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
          />
        </label>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 text-xs"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={submitting}
            className={`px-4 py-2 rounded-lg text-xs font-medium text-white disabled:opacity-60 ${
              danger ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {submitting ? '提交中...' : confirmText}
          </button>
        </div>
      </form>
    </Modal>
  );
}
