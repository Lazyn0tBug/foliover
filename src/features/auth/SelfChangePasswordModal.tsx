import { useState } from 'react';
import * as account from '../../api/account.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Modal } from '../../components/Modal.tsx';
import { Notice } from '../../components/Notice.tsx';
import { PASSWORD_MIN_LENGTH } from '../../../packages/domain/src/common/password.ts';

/** 登录后右上角「修改密码」的弹窗（首次登录强制改密码在 LoginView 的 ForceChangePasswordView） */
export function SelfChangePasswordModal({ onClose }: { onClose: () => void }) {
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < PASSWORD_MIN_LENGTH) {
      setError(`新密码长度至少 ${PASSWORD_MIN_LENGTH} 位`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致');
      return;
    }
    setLoading(true);
    try {
      await account.changePassword({ oldPassword, newPassword });
      setOkMsg('密码修改成功');
      window.setTimeout(onClose, 900);
    } catch (err) {
      setError(errorMessage(err, '修改密码失败'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal title="修改登录密码" size="sm" onClose={onClose} closeDisabled={loading}>
      {error && <Notice>{error}</Notice>}
      {okMsg && <Notice tone="success">{okMsg}</Notice>}

      <form onSubmit={handleSubmit} className="space-y-3 text-xs">
        <div>
          <label className="block text-slate-600 mb-1">原密码</label>
          <input
            type="password"
            required
            value={oldPassword}
            onChange={(e) => setOldPassword(e.target.value)}
            className="w-full rounded border border-slate-300 px-3 py-2"
          />
        </div>
        <div>
          <label className="block text-slate-600 mb-1">
            新密码（至少 {PASSWORD_MIN_LENGTH} 位）
          </label>
          <input
            type="password"
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full rounded border border-slate-300 px-3 py-2"
          />
        </div>
        <div>
          <label className="block text-slate-600 mb-1">确认新密码</label>
          <input
            type="password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="w-full rounded border border-slate-300 px-3 py-2"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded border border-slate-200 text-slate-600"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-1.5 rounded bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-60"
          >
            {loading ? '提交中...' : '确认修改'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
