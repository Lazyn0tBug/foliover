import { useEffect, useState } from 'react';
import { UserCheck } from 'lucide-react';
import { replaceExecutionExpert } from '../../api/executions.ts';
import { listReplacementCandidates, type ReplacementCandidates } from '../../api/tasks.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Modal } from '../../components/Modal.tsx';
import { Notice } from '../../components/Notice.tsx';

export function ReasonModal({
  title,
  description,
  confirmText,
  danger = false,
  onClose,
  onConfirm,
}: {
  title: string;
  description: string;
  confirmText: string;
  danger?: boolean;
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
    <Modal title={title} size="md" onClose={onClose} closeDisabled={submitting}>
      <p className="text-xs text-slate-600 leading-relaxed">{description}</p>
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleConfirm} className="space-y-4">
        <textarea
          rows={3}
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="请填写操作原因（必填，永久写入审计日志）"
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
        />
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

export function ReplaceExpertModal({
  execId,
  activityId,
  oldExpert,
  existingUserIds,
  onClose,
  onReplaced,
}: {
  execId: string;
  activityId: string;
  oldExpert: { userId: string; displayName: string };
  existingUserIds: string[];
  onClose: () => void;
  onReplaced: () => void;
}) {
  const [candidates, setCandidates] = useState<ReplacementCandidates>([]);
  const [newUserId, setNewUserId] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    void listReplacementCandidates(activityId).then((list) => {
      const avail = list.filter((c) => !existingUserIds.includes(c.userId));
      setCandidates(avail);
      if (avail[0]) setNewUserId(avail[0].userId);
    });
  }, [activityId]);

  const handleReplace = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await replaceExecutionExpert(execId, oldExpert.userId, { newUserId, reason });
      onReplaced();
    } catch (err) {
      setError(errorMessage(err, '更换专家失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title={<>更换评审专家：{oldExpert.displayName}</>}
      size="md"
      onClose={onClose}
      closeDisabled={submitting}
    >
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleReplace} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            选择替补专家（已按回避规则过滤）
          </label>
          <select
            value={newUserId}
            onChange={(e) => setNewUserId(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs bg-white"
          >
            {candidates.map((c) => (
              <option key={c.userId} value={c.userId}>
                {c.displayName} ({c.industryCode} · 待评 {c.pendingCount})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">更换原因（必填）</label>
          <textarea
            rows={2}
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="例如：专家临时出差无法按时参评"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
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
            disabled={submitting || !newUserId}
            className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white disabled:opacity-60"
          >
            <UserCheck className="w-3.5 h-3.5" /> 确认更换
          </button>
        </div>
      </form>
    </Modal>
  );
}
