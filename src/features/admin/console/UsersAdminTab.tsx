import { useEffect, useState } from 'react';
import { Edit3, KeyRound, Plus, ShieldCheck, Upload } from 'lucide-react';
import { formatDateTime } from '../../../lib/api.ts';
import * as admin from '../../../api/admin.ts';
import { listDictItems, type DictItem } from '../../../api/account.ts';
import { useLatestQuery } from '../../../lib/latest-query.ts';
import { roleLabelOf } from '../../../lib/labels.ts';
import { can } from '../../../app/permissions.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { EditUserModal, CreateUserModal } from './UserModals.tsx';
import { useCurrentUser } from '../../../app/session.tsx';
import { Modal } from '../../../components/Modal.tsx';
import { Notice, FeedbackNotice, type Feedback } from '../../../components/Notice.tsx';
import { PASSWORD_MIN_LENGTH } from '../../../../packages/domain/src/common/password.ts';

/**
 * 人员列表：同一张表，按登录者的能力显示不同的操作。
 * - 业务管理员（人员与角色页）：新增、导入、编辑人员信息与领导、专家角色；
 * - 系统管理员（管理台的人员账号页）：启用与停用账号、重置口令、授权或取消业务管理员。
 * 只列人员；管理账号在管理台另一页维护。
 */
export function UsersAdminTab() {
  const currentUser = useCurrentUser();
  const canManagePeople = can(currentUser, 'PERSON_MANAGE');
  const canImport = can(currentUser, 'PERSON_IMPORT');
  const canManageAccounts = can(currentUser, 'ACCOUNT_MANAGE');
  const canGrantBizAdmin = can(currentUser, 'BIZ_ADMIN_GRANT');
  const [depts, setDepts] = useState<DictItem[]>([]);
  const [industries, setIndustries] = useState<DictItem[]>([]);
  const [keyword, setKeyword] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [editTarget, setEditTarget] = useState<admin.AdminUser | null>(null);
  const [importResult, setImportResult] = useState<admin.UserImportResult | null>(null);
  const [resetTarget, setResetTarget] = useState<admin.AdminUser | null>(null);
  const [resetPwd, setResetPwd] = useState('Foliover@2026');
  const [banner, setBanner] = useState<Feedback | null>(null);

  // 部门与行业字典只取一次；人员列表在回车搜索、导入与增改后重新加载，只认最后一次请求
  useEffect(() => {
    void Promise.all([listDictItems('DEPT'), listDictItems('INDUSTRY')])
      .then(([dData, iData]) => {
        setDepts(dData);
        setIndustries(iData);
      })
      .catch((err) => setBanner({ type: 'err', text: errorMessage(err, '加载部门与行业失败') }));
  }, []);
  const userList = useLatestQuery(
    async (signal) => {
      const uData = await admin.listUsers(
        { pageSize: 100, keyword: keyword.trim(), accountKind: 'PERSON' },
        { signal },
      );
      return uData.items;
    },
    [],
    { initial: [] as admin.AdminUser[], errorText: '加载人员列表失败' },
  );
  const { data: users, reload: loadData } = userList;

  const handleBulkImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBanner(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await admin.importUsers(fd);
      setImportResult(res);
      await loadData();
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '导入失败') });
    }
  };

  const toggleStatus = async (u: admin.AdminUser) => {
    setBanner(null);
    try {
      await admin.setUserStatus(u.id, { status: u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' });
      await loadData();
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '状态修改失败') });
    }
  };

  const toggleBizAdmin = async (u: admin.AdminUser) => {
    setBanner(null);
    try {
      await admin.setBizAdmin(u.id, { granted: !u.isBizAdmin });
      setBanner({
        type: 'ok',
        text: u.isBizAdmin
          ? `已取消 ${u.displayName} 的业务管理员角色。`
          : `已授权 ${u.displayName} 为业务管理员。`,
      });
      await loadData();
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '授权修改失败') });
    }
  };

  const handleResetPwd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    try {
      await admin.resetUserPassword(resetTarget.id, { newPassword: resetPwd });
      setBanner({
        type: 'ok',
        text: `已重置 ${resetTarget.username} 密码，并强制其下次登录改密。`,
      });
      setResetTarget(null);
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '重置密码失败') });
    }
  };

  return (
    <div className="space-y-4">
      <FeedbackNotice feedback={banner} />

      <div className="card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void loadData()}
            placeholder="搜索账号 / 姓名 / 工号..."
            className="rounded-md border border-slate-300 px-3 py-1.5 text-xs w-60"
          />
          <button
            type="button"
            onClick={() => void loadData()}
            className="px-3 py-1.5 rounded-md border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
          >
            搜索
          </button>
        </div>

        {canManagePeople && (
          <div className="flex items-center gap-2">
            {canImport && (
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap">
                <Upload className="w-3.5 h-3.5" />
                批量导入 (.xlsx)
                <input type="file" accept=".xlsx" onChange={handleBulkImport} className="hidden" />
              </label>
            )}
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              新增人员
            </button>
          </div>
        )}
      </div>

      {importResult && (
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs space-y-2">
          <div className="font-medium text-slate-900">
            批量导入完成：总计 {importResult.total} 条，成功 {importResult.imported} 条，失败{' '}
            {importResult.failedRows.length} 条
          </div>
          {importResult.failedRows.length > 0 && (
            <div className="text-red-700 space-y-1">
              {importResult.failedRows.map((f, idx) => (
                <div key={idx}>
                  第 {f.rowNo} 行（{f.username || '空'}）：{f.reason}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {userList.error && <Notice>{userList.error}</Notice>}

      <section className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="table text-xs">
            <thead>
              <tr>
                <th className="px-4 py-3.5">账号 / 姓名</th>
                <th className="px-4 py-3.5">部门 / 行业 / 职级</th>
                <th className="px-4 py-3.5">角色</th>
                <th className="px-4 py-3.5">状态</th>
                <th className="px-4 py-3.5">最近登录</th>
                <th className="px-5 py-3 text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3.5">
                    <div className="font-medium text-slate-900">
                      {u.displayName}{' '}
                      {u.empNo ? (
                        <span className="text-slate-400 font-mono">({u.empNo})</span>
                      ) : null}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">{u.username}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-600">
                    {u.deptCode} / {u.industryCode}
                    {u.jobGrade ? (
                      <span className="ml-1 text-slate-400">· {u.jobGrade}</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-slate-700">{roleLabelOf(u)}</td>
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
                    {canManagePeople && (
                      <button
                        type="button"
                        onClick={() => setEditTarget(u)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded btn-secondary"
                      >
                        <Edit3 className="w-3 h-3" />
                        编辑
                      </button>
                    )}
                    {canGrantBizAdmin && (
                      <button
                        type="button"
                        onClick={() => toggleBizAdmin(u)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded btn-secondary"
                      >
                        <ShieldCheck className="w-3 h-3" />
                        {u.isBizAdmin ? '取消业务管理员' : '授权业务管理员'}
                      </button>
                    )}
                    {canManageAccounts && (
                      <button
                        type="button"
                        onClick={() => {
                          setResetTarget(u);
                          setResetPwd('Foliover@2026');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded btn-secondary"
                      >
                        <KeyRound className="w-3 h-3" />
                        重置密码
                      </button>
                    )}
                    {canManageAccounts && u.id !== currentUser.id && (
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
        <CreateUserModal
          depts={depts}
          industries={industries}
          onClose={() => setShowCreate(false)}
          onCreated={async () => {
            setShowCreate(false);
            await loadData();
          }}
        />
      )}

      {editTarget && (
        <EditUserModal
          user={editTarget}
          depts={depts}
          industries={industries}
          onClose={() => setEditTarget(null)}
          onSaved={async () => {
            setEditTarget(null);
            setBanner({ type: 'ok', text: `已更新 ${editTarget.displayName} 的信息与角色。` });
            await loadData();
          }}
        />
      )}

      {resetTarget && (
        <Modal
          title={<>重置 {resetTarget.displayName} 密码</>}
          size="sm"
          onClose={() => setResetTarget(null)}
        >
          <form onSubmit={handleResetPwd} className="space-y-3">
            <div>
              <label className="block text-xs text-slate-600 mb-1">
                临时密码（至少 {PASSWORD_MIN_LENGTH} 位）
              </label>
              <input
                type="text"
                required
                value={resetPwd}
                onChange={(e) => setResetPwd(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="px-3 py-1.5 text-xs text-slate-600"
              >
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
      )}
    </div>
  );
}
