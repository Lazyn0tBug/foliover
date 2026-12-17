import { useEffect, useState } from 'react';
import { Edit3, KeyRound, Plus, Upload, X } from 'lucide-react';
import { apiFetch, apiUpload, formatDateTime } from '../../../lib/api.ts';
import { useLatestQuery } from '../../../lib/latest-query.ts';
import { PLATFORM_ROLE_LABELS } from '../../../lib/labels.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { EditUserModal, CreateUserModal } from './UserModals.tsx';
import { useCurrentUser } from '../../../app/session.tsx';

export function UsersAdminTab() {
  const currentUser = useCurrentUser();
  const [depts, setDepts] = useState<any[]>([]);
  const [industries, setIndustries] = useState<any[]>([]);
  const [keyword, setKeyword] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [editTarget, setEditTarget] = useState<any | null>(null);
  const [importResult, setImportResult] = useState<any | null>(null);
  const [resetTarget, setResetTarget] = useState<any | null>(null);
  const [resetPwd, setResetPwd] = useState('Foliover@2026');
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // 部门与行业字典只取一次；人员列表在回车搜索、导入与增改后重新加载，只认最后一次请求
  useEffect(() => {
    void Promise.all([apiFetch<any[]>('/dicts/DEPT'), apiFetch<any[]>('/dicts/INDUSTRY')])
      .then(([dData, iData]) => {
        setDepts(dData);
        setIndustries(iData);
      })
      .catch((err) => setBanner({ type: 'err', text: errorMessage(err, '加载部门与行业失败') }));
  }, []);
  const userList = useLatestQuery(
    async (signal) => {
      const qs = new URLSearchParams({ pageSize: '100' });
      if (keyword.trim()) qs.set('keyword', keyword.trim());
      const uData = await apiFetch<{ items: any[] }>(`/admin/users?${qs.toString()}`, { signal });
      return uData.items;
    },
    [],
    { initial: [] as any[], errorText: '加载人员列表失败' },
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
      const res = await apiUpload<any>('/admin/users/import', fd);
      setImportResult(res);
      await loadData();
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '导入失败') });
    }
  };

  const toggleStatus = async (u: any) => {
    setBanner(null);
    try {
      await apiFetch(`/admin/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' }),
      });
      await loadData();
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '状态修改失败') });
    }
  };

  const handleResetPwd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    try {
      await apiFetch(`/admin/users/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: resetPwd }),
      });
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
      {banner && (
        <div
          className={`p-3 rounded-lg border text-xs ${
            banner.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {banner.text}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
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

        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap">
            <Upload className="w-3.5 h-3.5" />
            批量导入 (.xlsx)
            <input type="file" accept=".xlsx" onChange={handleBulkImport} className="hidden" />
          </label>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            新增人员
          </button>
        </div>
      </div>

      {importResult && (
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs space-y-2">
          <div className="font-medium text-slate-900">
            批量导入完成：总计 {importResult.total} 条，成功 {importResult.imported} 条，失败{' '}
            {importResult.failedRows.length} 条
          </div>
          {importResult.failedRows.length > 0 && (
            <div className="text-red-700 space-y-1">
              {importResult.failedRows.map((f: any, idx: number) => (
                <div key={idx}>
                  第 {f.rowNo} 行（{f.username || '空'}）：{f.reason}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {userList.error && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
          {userList.error}
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="px-5 py-3">账号 / 姓名</th>
                <th className="px-4 py-3">部门 / 行业 / 职级</th>
                <th className="px-4 py-3">平台角色 / 专家</th>
                <th className="px-4 py-3">状态</th>
                <th className="px-4 py-3">最近登录</th>
                <th className="px-5 py-3 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3">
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
                  <td className="px-4 py-3 text-slate-700">
                    <span>{PLATFORM_ROLE_LABELS[u.platformRole] ?? u.platformRole}</span>
                    {u.isExpert && (
                      <span className="ml-1.5 text-emerald-700 font-medium">· 评审专家</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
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
                      onClick={() => setEditTarget(u)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                    >
                      <Edit3 className="w-3 h-3" />
                      编辑角色/属性
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setResetTarget(u);
                        setResetPwd('Foliover@2026');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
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
          isSelf={editTarget.id === currentUser.id}
          depts={depts}
          industries={industries}
          onClose={() => setEditTarget(null)}
          onSaved={async () => {
            setEditTarget(null);
            setBanner({ type: 'ok', text: `已更新 ${editTarget.displayName} 的角色与归属属性。` });
            await loadData();
          }}
        />
      )}

      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                重置 {resetTarget.displayName} 密码
              </h3>
              <button type="button" onClick={() => setResetTarget(null)} className="text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleResetPwd} className="space-y-3">
              <div>
                <label className="block text-xs text-slate-600 mb-1">临时密码（至少 8 位）</label>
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
          </div>
        </div>
      )}
    </div>
  );
}
