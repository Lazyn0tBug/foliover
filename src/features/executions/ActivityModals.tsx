import { useState } from 'react';
import { errorMessage } from '../../lib/errors.ts';
import { Modal } from '../../components/Modal.tsx';
import { Notice } from '../../components/Notice.tsx';

export function RevokeModal({
  exec,
  preparing,
  onClose,
  onConfirm,
}: {
  exec: { depth: number; sequenceNo: number };
  /** 作废的是还没有开评的筹备 */
  preparing: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError('原因不能为空');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
    } catch (err) {
      setError(errorMessage(err, '操作失败'));
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title={
        preparing
          ? `作废筹备中的这一次 D${exec.depth}#${exec.sequenceNo}`
          : `作废评审结果 D${exec.depth}#${exec.sequenceNo}`
      }
      size="md"
      onClose={onClose}
      closeDisabled={submitting}
    >
      <p className="text-xs text-slate-600 leading-relaxed">
        {preparing
          ? '这一次还没有开评。作废后保留记录、不占评审次数，评审项回到上一次有效的结果或待评。'
          : '作废主链最后一次已出分的评审后，它作为旁枝保留在时间线上、不占评审次数，评审项的状态按其余有效的评审重新推出。'}
      </p>
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleConfirm} className="space-y-4">
        <textarea
          rows={3}
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="请填写原因（必填，永久写入审计日志）"
          className="input w-full px-3 py-2 text-xs"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded border border-slate-300 text-xs"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 rounded btn-danger text-xs font-medium hover:bg-red-700 disabled:opacity-60"
          >
            {submitting ? '正在处理...' : '确认'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
