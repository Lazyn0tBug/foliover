import { useState } from 'react';
import { Edit3, KeyRound, Plus } from 'lucide-react';
import { formatDateTime } from '../../../lib/api.ts';
import * as admin from '../../../api/admin.ts';
import { useLatestQuery } from '../../../lib/latest-query.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { useCurrentUser } from '../../../app/session.tsx';
import { Modal } from '../../../components/Modal.tsx';
import { Notice, FeedbackNotice, type Feedback } from '../../../components/Notice.tsx';
import { PASSWORD_MIN_LENGTH } from '../../../../packages/domain/src/common/password.ts';

/**
 * 管理账号（系统管理员）：系统管理员使用的账号，不在人员库中、没有业务角色。
 * 可以新增、改名称、重置口令、启用与停用；不能停用自己。
 */
export function AdminAccountsTab() {
  const currentUser = useCurrentUser();
  const [banner, setBanner] = useState<Feedback | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [renameTarget, setRenameTarget] = useState<admin.AdminUser | null>(null);
  const [resetTarget, setResetTarget] = useState<admin.AdminUser | null>(null);

  const accountList = useLatestQuery(
    async (signal) => (await admin.listAdminAccounts({ pageSize: 100 }, { signal })).items,
    [],
    { initial: [] as admin.AdminUser[], errorText: '加载管理账号失败' },
  );
  const { data: accounts, reload } = accountList;

  const toggleStatus = async (u: admin.AdminUser) => {
    setBanner(null);
    try {
      await admin.setUserStatus(u.id, { status: u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' });
      await reload();
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '状态修改失败') });
    }
  };

  return (
    <div className="space-y-4">
      <FeedbackNotice feedback={banner} />

      <div className="card p-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-600">
          管理账号只用于系统设置与账号管理，不在人员库中，不能担任领导、业务管理员或专家。
        </p>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          新增管理账号
        </button>
      </div>

      {accountList.error && <Notice>{accountList.error}</Notice>}

      <section className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="table text-xs">
            <thead>
              <tr>
                <th className="px-4 py-3.5">登录名 / 名称</th>
                <th className="px-4 py-3.5">状态</th>
                <th className="px-4 py-3.5">最近登录</th>
                <th className="px-5 py-3 text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3.5">
                    <div className="font-medium text-slate-900">{u.displayName}</div>
                    <div className="font-mono text-[11px] text-slate-500">{u.username}</div>
                  </td>
                  <td className="px-4 py-3.5">
                    <span
                      className={
                        u.status === 'ACTIVE' ? 'text-emerald-700 font-medium' : 'text-red-600'
                      }
                    >
                      {u.status === 'ACTIVE' ? '正常' : '已禁用'}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-slate-500">
                    {formatDateTime(u.lastLoginAt)}
                  </td>
                  <td className="px-5 py-3 text-right space-x-2 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => setRenameTarget(u)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded btn-secondary"
                    >
                      <Edit3 className="w-3 h-3" />
                      改名称
                    </button>
                    <button
                      type="button"
                      onClick={() => setResetTarget(u)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded btn-secondary"
                    >
                      <KeyRound className="w-3 h-3" />
                      重置密码
                    </button>
                    {u.id !== currentUser.id && (
                      <button
                        type="button"
                        onClick={() => toggleStatus(u)}
                        className={`px-2.5 py-1 rounded border ${
                          u.status === 'ACTIVE'
                            ? 'border-red-200 text-red-700 hover:bg-red-50'
                            : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                        }`}
                      >
                        {u.status === 'ACTIVE' ? '禁用' : '启用'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {showCreate && (
        <CreateAdminAccountModal
          onClose={() => setShowCreate(false)}
          onCreated={async (name) => {
            setShowCreate(false);
            setBanner({ type: 'ok', text: `已新增管理账号 ${name}，首次登录须修改密码。` });
            await reload();
          }}
        />
      )}

      {renameTarget && (
        <RenameAdminAccountModal
          account={renameTarget}
          onClose={() => setRenameTarget(null)}
          onSaved={async () => {
            setRenameTarget(null);
            await reload();
          }}
        />
      )}

      {resetTarget && (
        <ResetPasswordModal
          account={resetTarget}
          onClose={() => setResetTarget(null)}
          onDone={() => {
            setBanner({
              type: 'ok',
              text: `已重置 ${resetTarget.username} 密码，并强制其下次登录改密。`,
            });
            setResetTarget(null);
          }}
        />
      )}
    </div>
  );
}

function CreateAdminAccountModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (username: string) => void;
}) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [initPassword, setInitPassword] = useState('Foliover@2026');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await admin.createAdminAccount({ username, displayName, initPassword });
      onCreated(username);
    } catch (err) {
      setError(errorMessage(err, '新增管理账号失败'));
    }
  };

  return (
    <Modal title="新增管理账号" size="sm" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        {error && <Notice>{error}</Notice>}
        <div>
          <label className="block text-slate-600 mb-1">登录名 *</label>
          <input
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="input w-full px-2.5 py-1.5 font-mono"
          />
        </div>
        <div>
          <label className="block text-slate-600 mb-1">名称 *</label>
          <input
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="如 运维值班"
            className="input w-full px-2.5 py-1.5"
          />
        </div>
        <div>
          <label className="block text-slate-600 mb-1">初始密码 *（首次登录将强制改密）</label>
          <input
            required
            value={initPassword}
            onChange={(e) => setInitPassword(e.target.value)}
            className="input w-full px-2.5 py-1.5 font-mono"
          />
        </div>
        <div className="flex justify-end gap-2 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded border border-slate-200 text-slate-600"
          >
            取消
          </button>
          <button type="submit" className="px-4 py-1.5 rounded btn-primary font-medium">
            确认新增
          </button>
        </div>
      </form>
    </Modal>
  );
}

function RenameAdminAccountModal({
  account,
  onClose,
  onSaved,
}: {
  account: admin.AdminUser;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [displayName, setDisplayName] = useState(account.displayName);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await admin.updateAdminAccount(account.id, { displayName });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '修改失败'));
    }
  };

  return (
    <Modal title={<>修改名称 ({account.username})</>} size="sm" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        {error && <Notice>{error}</Notice>}
        <div>
          <label className="block text-slate-600 mb-1">名称 *</label>
          <input
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="input w-full px-2.5 py-1.5"
          />
        </div>
        <div className="flex justify-end gap-2 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded border border-slate-200 text-slate-600"
          >
            取消
          </button>
          <button type="submit" className="px-4 py-1.5 rounded btn-primary font-medium">
            保存
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ResetPasswordModal({
  account,
  onClose,
  onDone,
}: {
  account: admin.AdminUser;
  onClose: () => void;
  onDone: () => void;
}) {
  const [newPassword, setNewPassword] = useState('Foliover@2026');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await admin.resetUserPassword(account.id, { newPassword });
      onDone();
    } catch (err) {
      setError(errorMessage(err, '重置密码失败'));
    }
  };

  return (
    <Modal title={<>重置 {account.displayName} 密码</>} size="sm" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        {error && <Notice>{error}</Notice>}
        <div>
          <label className="block text-xs text-slate-600 mb-1">
            临时密码（至少 {PASSWORD_MIN_LENGTH} 位）
          </label>
          <input
            type="text"
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono"
          />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3 py-1.5 text-xs text-slate-600">
            取消
          </button>
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded bg-blue-600 text-xs font-medium text-white"
          >
            确认重置
          </button>
        </div>
      </form>
    </Modal>
  );
}
