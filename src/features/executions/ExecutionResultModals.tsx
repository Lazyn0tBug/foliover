import { useEffect, useState } from 'react';
import { UserCheck, X } from 'lucide-react';
import { replaceExecutionExpert } from '../../api/executions.ts';
import { listReplacementCandidates, type ReplacementCandidates } from '../../api/tasks.ts';
import { errorMessage } from '../../lib/errors.ts';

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
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">{description}</p>
        {error && (
          <div className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}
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
      </div>
    </div>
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
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">
            更换评审专家：{oldExpert.displayName}
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        {error && (
          <div className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}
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
            <label className="block text-xs font-medium text-slate-700 mb-1">
              更换原因（必填）
            </label>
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
      </div>
    </div>
  );
}
