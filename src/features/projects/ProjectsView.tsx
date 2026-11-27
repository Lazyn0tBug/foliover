import { useEffect, useState } from 'react';
import { FolderPlus, Search, ArrowRight, X } from 'lucide-react';
import { apiFetch, formatDateTime } from '../../lib/api.ts';
import { NODE_STATUS_META, PROJECT_STATUS_META, VISIBILITY_LABELS } from '../../lib/labels.ts';

interface ProjectsViewProps {
  currentUser: any;
  onSelectProject: (projectId: string) => void;
}

export function ProjectsView({ currentUser, onSelectProject }: ProjectsViewProps) {
  const [projects, setProjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [keyword, setKeyword] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [industryFilter, setIndustryFilter] = useState('');
  const [depts, setDepts] = useState<any[]>([]);
  const [industries, setIndustries] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [showCreate, setShowCreate] = useState(false);

  const loadList = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (keyword.trim()) qs.set('keyword', keyword.trim());
      if (statusFilter) qs.set('status', statusFilter);
      if (industryFilter) qs.set('industryCode', industryFilter);
      const data = await apiFetch<{ items: any[] }>(`/projects?${qs.toString()}&pageSize=50`);
      setProjects(data.items);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadList();
  }, [statusFilter, industryFilter]);

  useEffect(() => {
    void Promise.all([
      apiFetch<any[]>('/dicts/DEPT'),
      apiFetch<any[]>('/dicts/INDUSTRY'),
      currentUser.platformRole === 'BIZ_ADMIN'
        ? apiFetch<{ items: any[] }>('/admin/users?pageSize=100').then((d) => d.items)
        : Promise.resolve([]),
    ]).then(([d, i, u]) => {
      setDepts(d);
      setIndustries(i);
      setUsers(u);
    });
  }, []);

  const deptMap = Object.fromEntries(depts.map((d) => [d.code, d.label]));
  const indMap = Object.fromEntries(industries.map((i) => [i.code, i.label]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">项目治理与评审目录</h1>
          <p className="text-xs text-slate-500 mt-1">新建项目按当前项目流程快照生成节点与评审任务，后续修改流程不影响已有项目</p>
        </div>
        {currentUser.platformRole === 'BIZ_ADMIN' && (
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <FolderPlus className="w-4 h-4" />
            新建研发项目
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void loadList()}
            placeholder="搜索项目编号或名称，按 Enter 查询"
            className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-100"
          />
        </div>
        <select
          value={industryFilter}
          onChange={(e) => setIndustryFilter(e.target.value)}
          className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-700"
        >
          <option value="">全部所属行业</option>
          {industries.map((i) => (
            <option key={i.code} value={i.code}>
              {i.label}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
          {[
            { v: '', label: '全部状态' },
            { v: 'IN_PROGRESS', label: '进行中' },
            { v: 'SUSPENDED', label: '已中止' },
            { v: 'COMPLETED', label: '已完成' },
          ].map((tab) => (
            <button
              key={tab.v}
              type="button"
              onClick={() => setStatusFilter(tab.v)}
              className={`px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap ${
                statusFilter === tab.v ? 'bg-white text-slate-900 font-medium shadow-xs' : 'text-slate-600'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void loadList()}
          className="px-3 py-1.5 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          查询
        </button>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">项目编号</th>
                <th className="py-3 px-4">项目名称</th>
                <th className="py-3 px-4">部门 / 所属行业</th>
                <th className="py-3 px-4">负责人</th>
                <th className="py-3 px-4">当前节点</th>
                <th className="py-3 px-4">项目状态</th>
                <th className="py-3 px-4">可见范围</th>
                <th className="py-3 px-4 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-xs text-slate-400">
                    正在加载项目列表...
                  </td>
                </tr>
              ) : projects.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-xs text-slate-500">
                    暂无符合条件的研发项目
                  </td>
                </tr>
              ) : (
                projects.map((p) => {
                  const st = PROJECT_STATUS_META[p.status] ?? { label: p.status, tone: 'text-slate-600' };
                  const nst = NODE_STATUS_META[p.currentNodeStatus] ?? { label: p.currentNodeStatus ?? '—', tone: 'text-slate-500' };
                  return (
                    <tr
                      key={p.id}
                      onClick={() => onSelectProject(p.id)}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                        {p.projectCode}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900">
                        <div>{p.name}</div>
                        <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                          创建于 {formatDateTime(p.createdAt)}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {deptMap[p.deptCode] ?? p.deptCode} · <span className="text-slate-900 font-medium">{indMap[p.industryCode] ?? p.industryCode}</span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">{p.ownerName ?? '—'}</td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span className="font-medium text-slate-800">{p.currentStageName ?? '—'}</span>
                        <span className="mx-1 text-slate-300">·</span>
                        <span className={nst.tone.split(' ')[0]}>{nst.label}</span>
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span className={`font-medium ${st.tone.split(' ')[0]}`}>{st.label}</span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500 whitespace-nowrap">
                        {VISIBILITY_LABELS[p.visibilityScope] ?? p.visibilityScope}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600">
                          进入看板
                          <ArrowRight className="w-3.5 h-3.5" />
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showCreate && (
        <CreateProjectModal
          depts={depts}
          industries={industries}
          users={users}
          onClose={() => setShowCreate(false)}
          onCreated={(pid) => {
            setShowCreate(false);
            onSelectProject(pid);
          }}
        />
      )}
    </div>
  );
}

function CreateProjectModal({
  depts,
  industries,
  users,
  onClose,
  onCreated,
}: {
  depts: any[];
  industries: any[];
  users: any[];
  onClose: () => void;
  onCreated: (projectId: string) => void;
}) {
  const [projectCode, setProjectCode] = useState(`PRJ-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 900 + 100))}`);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [deptCode, setDeptCode] = useState(depts[0]?.code ?? 'DEPT_RD');
  const [industryCode, setIndustryCode] = useState(industries[0]?.code ?? 'IND_MFG');
  const [ownerId, setOwnerId] = useState(users.find((u) => u.username === 'chen_dev')?.id ?? users[0]?.id ?? '');
  const [visibilityScope, setVisibilityScope] = useState('PUBLIC_INTERNAL');
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ projectId: string }>('/projects', {
        method: 'POST',
        body: JSON.stringify({
          projectCode,
          name,
          description,
          deptCode,
          industryCode,
          ownerId,
          visibilityScope,
          memberIds,
        }),
      });
      onCreated(res.projectId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建项目失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">新建研发项目</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">项目编号</label>
              <input
                type="text"
                required
                value={projectCode}
                onChange={(e) => setProjectCode(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">可见范围</label>
              <select
                value={visibilityScope}
                onChange={(e) => setVisibilityScope(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm bg-white"
              >
                <option value="PUBLIC_INTERNAL">全员可见</option>
                <option value="DEPT_ONLY">仅本部门可见</option>
                <option value="RESTRICTED">仅项目成员可见</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">项目名称</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：智慧能源调度平台二期"
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">所属部门</label>
              <select
                value={deptCode}
                onChange={(e) => setDeptCode(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm bg-white"
              >
                {depts.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">所属行业（用于专家回避）</label>
              <select
                value={industryCode}
                onChange={(e) => setIndustryCode(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm bg-white"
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
            <label className="block text-xs font-medium text-slate-700 mb-1">项目负责人</label>
            <select
              value={ownerId}
              onChange={(e) => setOwnerId(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm bg-white"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName} ({u.username})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">其他项目成员（可选）</label>
            <div className="max-h-32 overflow-y-auto border border-slate-200 rounded-md p-2 space-y-1">
              {users
                .filter((u) => u.id !== ownerId)
                .map((u) => (
                  <label key={u.id} className="flex items-center gap-2 text-xs text-slate-700 py-0.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={memberIds.includes(u.id)}
                      onChange={(e) =>
                        setMemberIds((prev) =>
                          e.target.checked ? [...prev, u.id] : prev.filter((id) => id !== u.id),
                        )
                      }
                    />
                    <span>{u.displayName}</span>
                    <span className="text-slate-400">({u.deptCode})</span>
                  </label>
                ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">项目简介</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700">
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {submitting ? '正在生成流程快照...' : '确认创建'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
