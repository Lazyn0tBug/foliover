import { useEffect, useState } from 'react';
import {
  Activity,
  Cpu,
  DatabaseBackup,
  Edit3,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { apiFetch, apiUpload, formatDateTime } from '../../lib/api.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';
import { AUDIT_ACTION_LABELS, CAPABILITY_LABELS, PLATFORM_ROLE_LABELS } from '../../lib/labels.ts';
import { errorMessage } from '../../lib/errors.ts';

export function ExpertsPoolView({ currentUser }: { currentUser: any }) {
  const [industries, setIndustries] = useState<any[]>([]);
  const [industryFilter, setIndustryFilter] = useState('');
  const [keyword, setKeyword] = useState('');
  const [banner, setBanner] = useState<string | null>(null);

  // 行业字典只取一次；人员列表在行业变化或回车搜索时加载，只认最后一次请求
  useEffect(() => {
    apiFetch<any[]>('/dicts/INDUSTRY')
      .then(setIndustries)
      .catch(() => setIndustries([]));
  }, []);
  const expertList = useLatestQuery(
    async (signal) => {
      const qs = new URLSearchParams({ includeNonExperts: 'true' });
      if (industryFilter) qs.set('industryCode', industryFilter);
      if (keyword.trim()) qs.set('keyword', keyword.trim());
      const expData = await apiFetch<any[]>(`/experts?${qs.toString()}`, { signal });
      return Array.isArray(expData) ? expData : [];
    },
    [industryFilter],
    { initial: [] as any[], errorText: '加载人员列表失败' },
  );
  const { data: experts, setData: setExperts, loading, reload: loadData } = expertList;

  const toggleExpert = async (userId: string, nextVal: boolean) => {
    setBanner(null);
    await apiFetch(`/experts/${userId}`, {
      method: 'PUT',
      body: JSON.stringify({ isExpert: nextVal }),
    });
    setExperts((prev) => prev.map((u) => (u.userId === userId ? { ...u, isExpert: nextVal } : u)));
    setBanner('专家资格已更新并写入审计日志。');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">专家库资格维护</h1>
        <p className="text-xs text-slate-500 mt-1">
          业务管理员（{currentUser.displayName}
          ）可从企业人员库勾选具备独立评审资格的专家；发起评审时系统按项目所属行业自动回避。
        </p>
      </div>

      {banner && (
        <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50 text-xs text-emerald-800">
          {banner}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-52">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void loadData()}
            placeholder="搜索姓名或账号..."
            className="w-full rounded-md border border-slate-300 pl-8 pr-3 py-1.5 text-xs"
          />
        </div>
        <select
          value={industryFilter}
          onChange={(e) => setIndustryFilter(e.target.value)}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-xs bg-white"
        >
          <option value="">全部行业</option>
          {industries.map((i) => (
            <option key={i.code} value={i.code}>
              {i.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void loadData()}
          className="px-3 py-1.5 rounded-md border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 whitespace-nowrap"
        >
          查询
        </button>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">加载中...</div>
        ) : expertList.error ? (
          <div className="p-8 text-center text-xs text-red-700">{expertList.error}</div>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="px-5 py-3">姓名 / 账号</th>
                <th className="px-4 py-3">所属部门</th>
                <th className="px-4 py-3">所属行业</th>
                <th className="px-4 py-3">当前在评待办</th>
                <th className="px-5 py-3 text-right">专家资格</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {experts.map((u) => (
                <tr key={u.userId} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3">
                    <div className="font-medium text-slate-900">{u.displayName}</div>
                    <div className="font-mono text-[11px] text-slate-500">{u.username}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-600">{u.deptCode}</td>
                  <td className="px-4 py-3 font-mono text-slate-600">{u.industryCode}</td>
                  <td className="px-4 py-3 font-mono tabular-nums text-slate-700">
                    {u.pendingCount} 项
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleExpert(u.userId, !u.isExpert)}
                      className={`inline-flex items-center gap-1 px-3 py-1 rounded border text-xs font-medium whitespace-nowrap ${
                        u.isExpert
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      {u.isExpert ? '已入专家库（点击移出）' : '设为评审专家'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

export function AdminConsoleView({ currentUser }: { currentUser: any }) {
  const isSysAdmin = currentUser.platformRole === 'SYS_ADMIN';
  const [tab, setTab] = useState<'users' | 'roles' | 'models' | 'configs' | 'audit' | 'health'>(
    isSysAdmin ? 'users' : 'audit',
  );

  const tabs = isSysAdmin
    ? [
        { id: 'users', label: '人员与账号' },
        { id: 'roles', label: '角色与权限矩阵' },
        { id: 'models', label: '模型' },
        { id: 'configs', label: '系统参数与字典' },
        { id: 'audit', label: '全链路审计日志' },
        { id: 'health', label: '系统健康与备份' },
      ]
    : [
        { id: 'audit', label: '全链路审计日志' },
        { id: 'roles', label: '平台角色权限说明' },
      ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">
          {isSysAdmin ? '平台管理与安全运维台' : '全链路业务审计日志与权限台'}
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          {isSysAdmin
            ? '管理系统用户、角色权限边界、OpenAI 兼容内部模型端点（AES-256-GCM 加密）、全局参数字典、操作审计及备份健康状态。'
            : '查阅项目治理、评分模型、分支链表执行与撤回等关键业务审计留痕（仅追加不可篡改）。'}
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-1.5 inline-flex flex-wrap gap-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as any)}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              tab === t.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'users' && isSysAdmin && <UsersAdminTab currentUser={currentUser} />}
      {tab === 'roles' && <RolesMatrixTab />}
      {tab === 'models' && isSysAdmin && <ModelsTab />}
      {tab === 'configs' && isSysAdmin && <ConfigsDictsTab />}
      {tab === 'audit' && <AuditLogsTab isSysAdmin={isSysAdmin} />}
      {tab === 'health' && isSysAdmin && <HealthBackupTab />}
    </div>
  );
}

function RolesMatrixTab() {
  const [roles, setRoles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void apiFetch<any[]>('/admin/roles')
      .then((d) => setRoles(Array.isArray(d) ? d : []))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <div className="p-8 text-xs text-slate-400">正在加载角色与权限矩阵...</div>;
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {roles.map((r) => (
        <section key={r.role} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-semibold text-slate-900">{r.label}</h3>
              </div>
              <div className="font-mono text-[11px] text-slate-400 mt-0.5">{r.role}</div>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-600">{r.userCount} 人</span>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">{r.description}</p>

          <div className="text-xs">
            <span
              className={
                r.scoreBlind ? 'font-semibold text-amber-700' : 'text-emerald-700 font-medium'
              }
            >
              {r.scoreBlind
                ? '盲评分数隔离：禁止查看/导出任何评审分值'
                : '分数可见性：按业务职责与出分阶段受控访问'}
            </span>
          </div>

          <div className="border-t border-slate-100 pt-3 space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              具备能力边界
            </div>
            <ul className="space-y-1 text-xs text-slate-700">
              {(r.capabilities ?? []).map((cap: string) => (
                <li key={cap} className="flex items-center justify-between gap-2">
                  <span>{CAPABILITY_LABELS[cap] ?? cap}</span>
                  <span className="font-mono text-[10px] text-slate-400">{cap}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ))}
    </div>
  );
}

function UsersAdminTab({ currentUser }: { currentUser: any }) {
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

function EditUserModal({
  user,
  isSelf,
  depts,
  industries,
  onClose,
  onSaved,
}: {
  user: any;
  isSelf: boolean;
  depts: any[];
  industries: any[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [deptCode, setDeptCode] = useState(user.deptCode);
  const [industryCode, setIndustryCode] = useState(user.industryCode);
  const [jobGrade, setJobGrade] = useState<string>(user.jobGrade ?? '');
  const [platformRole, setPlatformRole] = useState(user.platformRole);
  const [isExpert, setIsExpert] = useState(Boolean(user.isExpert));
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/admin/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          displayName,
          deptCode,
          industryCode,
          jobGrade: jobGrade.trim() || null,
          ...(isSelf ? {} : { platformRole }),
          isExpert,
        }),
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '更新失败'));
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">编辑账号属性 ({user.username})</h3>
          <button type="button" onClick={onClose} className="text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 space-y-3 text-xs">
          {error && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700">
              {error}
            </div>
          )}
          <div>
            <label className="block text-slate-600 mb-1">姓名 *</label>
            <input
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">
              平台角色 {isSelf ? '（本人角色受保护不可改）' : ''}
            </label>
            <select
              disabled={isSelf}
              value={platformRole}
              onChange={(e) => setPlatformRole(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white disabled:bg-slate-100"
            >
              <option value="USER">普通员工 / 专家</option>
              <option value="BIZ_ADMIN">业务管理员 (PMO)</option>
              <option value="SYS_ADMIN">系统管理员</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-600 mb-1">所属部门 *</label>
              <select
                value={deptCode}
                onChange={(e) => setDeptCode(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                {depts.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">所属行业 *</label>
              <select
                value={industryCode}
                onChange={(e) => setIndustryCode(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                {industries.map((i) => (
                  <option key={i.code} value={i.code}>
                    {i.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-slate-600 mb-1">职级（只记录，不参与回避）</label>
            <input
              value={jobGrade}
              onChange={(e) => setJobGrade(e.target.value)}
              placeholder="如 P7"
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={isExpert}
              onChange={(e) => setIsExpert(e.target.checked)}
            />
            纳入评审专家库
          </label>
          <div className="flex justify-end gap-2 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded border border-slate-200 text-slate-600"
            >
              取消
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded bg-blue-600 text-white font-medium"
            >
              保存属性
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function CreateUserModal({
  depts,
  industries,
  onClose,
  onCreated,
}: {
  depts: any[];
  industries: any[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [empNo, setEmpNo] = useState('');
  const [deptCode, setDeptCode] = useState(depts[0]?.code ?? 'DEPT_ARCH');
  const [industryCode, setIndustryCode] = useState(industries[0]?.code ?? 'IND_FIN');
  const [jobGrade, setJobGrade] = useState('');
  const [platformRole, setPlatformRole] = useState('USER');
  const [isExpert, setIsExpert] = useState(false);
  const [initPassword, setInitPassword] = useState('Foliover@2026');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          username,
          displayName,
          empNo,
          deptCode,
          industryCode,
          jobGrade: jobGrade.trim() || null,
          platformRole,
          isExpert,
          initPassword,
        }),
      });
      onCreated();
    } catch (err) {
      setError(errorMessage(err, '创建用户失败'));
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">新增企业人员账号</h3>
          <button type="button" onClick={onClose} className="text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 space-y-3 text-xs">
          {error && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700">
              {error}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-600 mb-1">登录账号 *</label>
              <input
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">姓名 *</label>
              <input
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-600 mb-1">工号</label>
              <input
                value={empNo}
                onChange={(e) => setEmpNo(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">平台角色 *</label>
              <select
                value={platformRole}
                onChange={(e) => setPlatformRole(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                <option value="USER">普通员工 / 专家</option>
                <option value="BIZ_ADMIN">业务管理员 (PMO)</option>
                <option value="SYS_ADMIN">系统管理员</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-600 mb-1">所属部门 *</label>
              <select
                value={deptCode}
                onChange={(e) => setDeptCode(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                {depts.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">所属行业 *</label>
              <select
                value={industryCode}
                onChange={(e) => setIndustryCode(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                {industries.map((i) => (
                  <option key={i.code} value={i.code}>
                    {i.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-slate-600 mb-1">职级（只记录，不参与回避）</label>
            <input
              value={jobGrade}
              onChange={(e) => setJobGrade(e.target.value)}
              placeholder="如 P7"
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">初始密码 *（首次登录将强制改密）</label>
            <input
              required
              value={initPassword}
              onChange={(e) => setInitPassword(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={isExpert}
              onChange={(e) => setIsExpert(e.target.checked)}
            />
            同时纳入评审专家库
          </label>
          <div className="flex justify-end gap-2 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded border border-slate-200 text-slate-600"
            >
              取消
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded bg-blue-600 text-white font-medium"
            >
              确认创建
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

type ModelRow = {
  id: string;
  displayName: string;
  priority: number;
  baseUrl: string;
  apiKeyMask: string;
  modelName: string;
  timeoutMs: number;
  isActive: boolean;
  lastTestStatus: 'OK' | 'FAILED' | null;
  lastTestLatencyMs: number | null;
};

type ModelForm = {
  displayName: string;
  baseUrl: string;
  modelName: string;
  apiKey: string;
  timeoutSec: string;
};

const EMPTY_MODEL_FORM: ModelForm = {
  displayName: '',
  baseUrl: 'https://api.openai.com/v1',
  modelName: '',
  apiKey: '',
  timeoutSec: '60',
};

/** 本應用使用的模型：一份按優先順序的清單，第 1 個啟用中的是主模型，其餘依序備用。 */
function ModelsTab() {
  const [models, setModels] = useState<ModelRow[]>([]);
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<ModelForm>(EMPTY_MODEL_FORM);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  const loadData = async () => {
    setModels(await apiFetch<ModelRow[]>('/admin/models'));
  };

  useEffect(() => {
    void loadData();
  }, []);

  const run = async (id: string | null, action: () => Promise<string | void>) => {
    setBusyId(id);
    try {
      const message = await action();
      if (message) setBanner({ tone: 'info', text: message });
      await loadData();
    } catch (err) {
      setBanner({ tone: 'error', text: errorMessage(err, '操作失败') });
    } finally {
      setBusyId(null);
    }
  };

  const activeIds = models.filter((m) => m.isActive).map((m) => m.id);
  const roleOf = (m: ModelRow) => {
    if (!m.isActive) return { text: '已停用', cls: 'bg-slate-100 text-slate-500' };
    const index = activeIds.indexOf(m.id);
    return index === 0
      ? { text: '主模型', cls: 'bg-blue-600 text-white' }
      : { text: `备用 ${index}`, cls: 'bg-blue-50 text-blue-700' };
  };

  const startCreate = () => {
    setForm(EMPTY_MODEL_FORM);
    setEditingId('new');
  };

  const startEdit = (m: ModelRow) => {
    setForm({
      displayName: m.displayName,
      baseUrl: m.baseUrl,
      modelName: m.modelName,
      apiKey: '',
      timeoutSec: String(Math.round(m.timeoutMs / 1000)),
    });
    setEditingId(m.id);
  };

  const saveForm = (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      displayName: form.displayName,
      baseUrl: form.baseUrl,
      modelName: form.modelName,
      timeoutMs: Math.max(1, Number(form.timeoutSec) || 60) * 1000,
      ...(form.apiKey ? { apiKey: form.apiKey } : {}),
    };
    void run(editingId, async () => {
      if (editingId === 'new') {
        await apiFetch('/admin/models', { method: 'POST', body: JSON.stringify(payload) });
        setEditingId(null);
        return `已添加模型「${form.displayName}」，排在最后。`;
      }
      await apiFetch(`/admin/models/${editingId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setEditingId(null);
      return `已保存模型「${form.displayName}」。`;
    });
  };

  const move = (index: number, delta: -1 | 1) => {
    const ids = models.map((m) => m.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    void run(null, async () => {
      await apiFetch('/admin/models/order', {
        method: 'PUT',
        body: JSON.stringify({ orderedIds: ids }),
      });
    });
  };

  const toggleActive = (m: ModelRow) =>
    run(m.id, async () => {
      await apiFetch(`/admin/models/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !m.isActive }),
      });
      return `模型「${m.displayName}」已${m.isActive ? '停用' : '启用'}。`;
    });

  const testModel = (m: ModelRow) =>
    run(m.id, async () => {
      const res = await apiFetch<{ status: string; latencyMs: number; diagnosticMessage: string }>(
        `/admin/models/${m.id}/test`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      return `「${m.displayName}」连通性 ${res.status}（${res.latencyMs} ms）：${res.diagnosticMessage}`;
    });

  const deleteModel = (m: ModelRow) => {
    if (!window.confirm(`确定删除模型「${m.displayName}」？删除后无法恢复。`)) return;
    void run(m.id, async () => {
      await apiFetch(`/admin/models/${m.id}`, { method: 'DELETE' });
      return `已删除模型「${m.displayName}」。`;
    });
  };

  const field = (
    key: keyof ModelForm,
    label: string,
    props: React.InputHTMLAttributes<HTMLInputElement> = {},
  ) => (
    <div>
      <label className="block text-slate-600 mb-1">{label}</label>
      <input
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
        {...props}
      />
    </div>
  );

  const editor = (
    <form
      onSubmit={saveForm}
      className="p-4 bg-slate-50 border-b border-slate-200 grid grid-cols-1 md:grid-cols-6 gap-3 text-xs items-end"
    >
      {field('displayName', '名称', { required: true, placeholder: '内网 Qwen-72B' })}
      <div className="md:col-span-2">
        {field('baseUrl', '接口地址（OpenAI 兼容）', {
          required: true,
          className: 'w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono',
        })}
      </div>
      {field('modelName', '模型标识', {
        required: true,
        placeholder: 'qwen2.5-72b-instruct',
        className: 'w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono',
      })}
      {field('apiKey', editingId === 'new' ? 'API Key' : 'API Key（留空不变）', {
        type: 'password',
        required: editingId === 'new',
        className: 'w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono',
      })}
      <div className="flex gap-1.5 items-end">
        <div className="w-20">
          {field('timeoutSec', '超时（秒）', { type: 'number', min: 1, max: 600 })}
        </div>
        <button
          type="submit"
          className="px-3 py-1.5 rounded bg-slate-900 text-white whitespace-nowrap"
        >
          保存
        </button>
        <button
          type="button"
          onClick={() => setEditingId(null)}
          className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-600 whitespace-nowrap"
        >
          取消
        </button>
      </div>
    </form>
  );

  const btn =
    'px-2.5 py-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap disabled:opacity-40';

  return (
    <div className="space-y-4">
      {banner && (
        <div
          className={`p-3 rounded-lg border text-xs ${banner.tone === 'error' ? 'border-red-200 bg-red-50 text-red-700' : 'border-blue-200 bg-blue-50 text-blue-800'}`}
        >
          {banner.text}
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-blue-600" />
              <h2 className="text-sm font-semibold text-slate-900">本应用使用的模型</h2>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              按顺序调用：先用主模型，失败或超时就依次换备用模型；都不可用时改用离线解析。
            </p>
          </div>
          <button
            type="button"
            onClick={startCreate}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            添加模型
          </button>
        </div>

        {editingId === 'new' && editor}

        {models.length === 0 && editingId !== 'new' && (
          <div className="px-5 py-6 text-xs text-slate-500">
            还没有模型。添加后，第一个启用的模型就是主模型。
          </div>
        )}

        <div className="divide-y divide-slate-100">
          {models.map((m, index) => {
            const role = roleOf(m);
            if (editingId === m.id) return <div key={m.id}>{editor}</div>;
            return (
              <div
                key={m.id}
                className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 text-xs"
              >
                <div className="flex items-center gap-3">
                  <div className="flex flex-col">
                    <button
                      type="button"
                      aria-label="上移"
                      disabled={index === 0 || busyId !== null}
                      onClick={() => move(index, -1)}
                      className="px-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      aria-label="下移"
                      disabled={index === models.length - 1 || busyId !== null}
                      onClick={() => move(index, 1)}
                      className="px-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                    >
                      ▼
                    </button>
                  </div>
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${role.cls}`}>
                        {role.text}
                      </span>
                      <span className="font-semibold text-slate-900">{m.displayName}</span>
                      {m.lastTestStatus && (
                        <span
                          className={`font-mono text-[11px] ${m.lastTestStatus === 'OK' ? 'text-emerald-700' : 'text-red-600'}`}
                        >
                          {m.lastTestStatus === 'OK' ? '连通' : '不通'} {m.lastTestLatencyMs ?? 0}ms
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {m.modelName} · {m.baseUrl} · key={m.apiKeyMask}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === m.id}
                    onClick={() => testModel(m)}
                    className={btn}
                  >
                    {busyId === m.id ? '处理中...' : '测试'}
                  </button>
                  <button type="button" onClick={() => startEdit(m)} className={btn}>
                    编辑
                  </button>
                  <button
                    type="button"
                    disabled={busyId === m.id}
                    onClick={() => toggleActive(m)}
                    className={btn}
                  >
                    {m.isActive ? '停用' : '启用'}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === m.id}
                    onClick={() => deleteModel(m)}
                    className="px-2.5 py-1.5 rounded border border-red-200 text-red-600 hover:bg-red-50 whitespace-nowrap disabled:opacity-40"
                  >
                    删除
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function ConfigsDictsTab() {
  const [configs, setConfigs] = useState<any[]>([]);
  const [depts, setDepts] = useState<any[]>([]);
  const [industries, setIndustries] = useState<any[]>([]);
  const [dictType, setDictType] = useState<'DEPT' | 'INDUSTRY'>('DEPT');
  const [dictCode, setDictCode] = useState('');
  const [dictLabel, setDictLabel] = useState('');
  const [banner, setBanner] = useState<string | null>(null);

  const loadData = async () => {
    const [cData, dData, iData] = await Promise.all([
      apiFetch<any[]>('/admin/configs'),
      apiFetch<any[]>('/dicts/DEPT?includeInactive=true'),
      apiFetch<any[]>('/dicts/INDUSTRY?includeInactive=true'),
    ]);
    setConfigs(cData);
    setDepts(dData);
    setIndustries(iData);
  };

  useEffect(() => {
    void loadData();
  }, []);

  const saveConfig = async (key: string, rawVal: string) => {
    let parsed: unknown = rawVal;
    try {
      parsed = JSON.parse(rawVal);
    } catch {
      parsed = rawVal;
    }
    await apiFetch(`/admin/configs/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: JSON.stringify({ value: parsed }),
    });
    setBanner(`系统参数 ${key} 已更新。`);
    await loadData();
  };

  const addDict = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/admin/dicts', {
      method: 'POST',
      body: JSON.stringify({ dictType, dictCode, dictLabel, isActive: true }),
    });
    setDictCode('');
    setDictLabel('');
    setBanner('字典项已保存。');
    await loadData();
  };

  return (
    <div className="space-y-6">
      {banner && (
        <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50 text-xs text-emerald-800">
          {banner}
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">系统运行参数 (sys_config)</h2>
        </div>
        <div className="divide-y divide-slate-100">
          {configs.map((c) => (
            <ConfigRow key={c.configKey} config={c} onSave={(v) => saveConfig(c.configKey, v)} />
          ))}
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">部门与行业字典管理</h2>
        <form onSubmit={addDict} className="flex flex-wrap items-end gap-3 text-xs">
          <select
            value={dictType}
            onChange={(e) => setDictType(e.target.value as any)}
            className="rounded border border-slate-300 px-3 py-1.5 bg-white"
          >
            <option value="DEPT">部门字典 (DEPT)</option>
            <option value="INDUSTRY">行业字典 (INDUSTRY)</option>
          </select>
          <input
            required
            value={dictCode}
            onChange={(e) => setDictCode(e.target.value)}
            placeholder="编码如 IND_HEALTH"
            className="rounded border border-slate-300 px-3 py-1.5 font-mono w-44"
          />
          <input
            required
            value={dictLabel}
            onChange={(e) => setDictLabel(e.target.value)}
            placeholder="显示名称"
            className="rounded border border-slate-300 px-3 py-1.5 w-48"
          />
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded bg-blue-600 text-white font-medium whitespace-nowrap"
          >
            新增 / 更新字典项
          </button>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {[
            { title: '部门列表 (DEPT)', items: depts },
            { title: '行业列表（用于专家回避匹配）', items: industries },
          ].map((grp) => (
            <div key={grp.title} className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-medium text-slate-700">
                {grp.title}
              </div>
              <div className="divide-y divide-slate-100">
                {grp.items.map((it) => (
                  <div key={it.id} className="px-4 py-2 flex items-center justify-between">
                    <span>{it.label}</span>
                    <span className="font-mono text-slate-500">{it.code}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function ConfigRow({ config, onSave }: { config: any; onSave: (val: string) => void }) {
  const [val, setVal] = useState(JSON.stringify(config.value));
  return (
    <div className="px-5 py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
      <div>
        <div className="font-mono font-semibold text-slate-900">{config.configKey}</div>
        <div className="text-slate-500 mt-0.5">{config.description}</div>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={val}
          onChange={(e) => setVal(e.target.value)}
          className="rounded border border-slate-300 px-2.5 py-1.5 font-mono w-64"
        />
        <button
          type="button"
          onClick={() => onSave(val)}
          className="px-3 py-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap"
        >
          保存
        </button>
      </div>
    </div>
  );
}

function AuditLogsTab({ isSysAdmin }: { isSysAdmin: boolean }) {
  const [actionFilter, setActionFilter] = useState('');
  const [selectedLog, setSelectedLog] = useState<any | null>(null);

  // 切换操作类型时只认最后一次请求
  const logList = useLatestQuery(
    async (signal) => {
      const qs = new URLSearchParams({ pageSize: '50' });
      if (actionFilter) qs.set('action', actionFilter);
      const data = await apiFetch<{ items: any[] }>(`/admin/audit-logs?${qs.toString()}`, {
        signal,
      });
      return data.items;
    },
    [actionFilter],
    { initial: [] as any[], errorText: '加载审计日志失败' },
  );
  const { data: logs, reload: loadLogs } = logList;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3">
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="rounded border border-slate-300 px-3 py-1.5 bg-white"
          >
            <option value="">全部操作类型</option>
            {Object.entries(AUDIT_ACTION_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void loadLogs()}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            刷新
          </button>
        </div>
        {isSysAdmin && (
          <div className="inline-flex items-center gap-1.5 text-amber-700">
            <ShieldAlert className="w-3.5 h-3.5" />
            三权分立保护：评审分值字段对系统管理员自动脱敏。
          </div>
        )}
      </div>

      {logList.error && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
          {logList.error}
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="px-5 py-3">时间</th>
                <th className="px-4 py-3">操作人</th>
                <th className="px-4 py-3">动作</th>
                <th className="px-4 py-3">目标对象</th>
                <th className="px-4 py-3">原因说明</th>
                <th className="px-5 py-3 text-right">变更快照</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3 font-mono tabular-nums text-slate-500">
                    {formatDateTime(l.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-slate-900">{l.actorName}</td>
                  <td className="px-4 py-3 font-medium text-slate-800">
                    {AUDIT_ACTION_LABELS[l.action] ?? l.action}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-600">
                    {l.targetType}:{l.targetId.slice(0, 12)}
                  </td>
                  <td className="px-4 py-3 text-slate-600 max-w-xs truncate">{l.reason || '—'}</td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelectedLog(l)}
                      className="px-2.5 py-1 rounded border border-slate-200 text-blue-700 hover:bg-blue-50 whitespace-nowrap"
                    >
                      查看 JSON
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {selectedLog && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                审计快照 #{selectedLog.id} ·{' '}
                {AUDIT_ACTION_LABELS[selectedLog.action] ?? selectedLog.action}
              </h3>
              <button type="button" onClick={() => setSelectedLog(null)} className="text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-[11px] font-mono text-slate-500">
              traceId: {selectedLog.traceId}
            </div>
            <pre className="bg-slate-900 text-slate-100 rounded-lg p-4 text-xs font-mono overflow-x-auto max-h-96">
              {JSON.stringify(selectedLog.diffSnapshot, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

function HealthBackupTab() {
  const [health, setHealth] = useState<any | null>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [backingUp, setBackingUp] = useState(false);

  const loadHealth = async () => {
    const data = await apiFetch<any>('/admin/health');
    setHealth(data);
  };

  useEffect(() => {
    void loadHealth();
  }, []);

  const triggerBackup = async () => {
    setBackingUp(true);
    setBackupMsg('正在执行数据库冷备份...');
    try {
      const res = await apiFetch<{ backupFile: string; createdAt: string }>(
        '/admin/backups/trigger',
        {
          method: 'POST',
          body: JSON.stringify({}),
        },
      );
      setBackupMsg(`备份完成：${res.backupFile}（${formatDateTime(res.createdAt)}）`);
      await loadHealth();
    } catch (err) {
      setBackupMsg(`备份失败：${errorMessage(err, '未知错误')}`);
    } finally {
      setBackingUp(false);
    }
  };

  if (!health) {
    return <div className="p-8 text-xs text-slate-400">正在采集运行健康探针...</div>;
  }

  return (
    <div className="space-y-6">
      {backupMsg && (
        <div className="p-3 rounded-lg border border-blue-200 bg-blue-50 text-xs text-blue-800">
          {backupMsg}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">数据库探活</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-emerald-700 mt-1">
            {health.dbStatus} · {health.dbLatencyMs}ms
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">磁盘剩余空间</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {health.diskFreePct}%
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">已配置模型端点</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {(health.modelEndpoints ?? []).filter((m: any) => m.isActive).length} /{' '}
            {(health.modelEndpoints ?? []).length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">最近一次数据库备份</div>
          <div className="text-sm font-mono tabular-nums text-slate-900 mt-1">
            {formatDateTime(health.lastBackupAt)}
          </div>
        </div>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Activity className="w-5 h-5 text-blue-600" />
          <div>
            <div className="text-sm font-semibold text-slate-900">存储引擎与手工备份触发</div>
            <div className="text-xs text-slate-500 mt-0.5">{health.storageEngine}</div>
          </div>
        </div>
        <button
          type="button"
          disabled={backingUp}
          onClick={triggerBackup}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap disabled:opacity-50"
        >
          <DatabaseBackup className="w-3.5 h-3.5" />
          {backingUp ? '正在备份...' : '立即触发数据库备份'}
        </button>
      </section>
    </div>
  );
}
