import { useEffect, useState } from 'react';
import { ArrowRight, FolderPlus, Layers, Search, X } from 'lucide-react';
import { apiFetch, formatDateTime } from '../../lib/api.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';
import { PROJECT_PROGRESS_NOT_STARTED, VISIBILITY_LABELS } from '../../lib/labels.ts';
import { BatchManageModal, type BatchItem } from './BatchManageModal.tsx';
import { errorMessage } from '../../lib/errors.ts';

interface ProjectsViewProps {
  currentUser: any;
  onSelectProject: (projectId: string) => void;
}

export function ProjectsView({ currentUser, onSelectProject }: ProjectsViewProps) {
  const [keyword, setKeyword] = useState('');
  const [progressFilter, setProgressFilter] = useState('');
  const [industryFilter, setIndustryFilter] = useState('');
  const [batchFilter, setBatchFilter] = useState('');
  const [batches, setBatches] = useState<BatchItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBatchId, setBulkBatchId] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [showBatches, setShowBatches] = useState(false);
  const isBizAdmin = currentUser.platformRole === 'BIZ_ADMIN';
  const [depts, setDepts] = useState<any[]>([]);
  const [industries, setIndustries] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [stages, setStages] = useState<any[]>([]);
  const [showCreate, setShowCreate] = useState(false);

  // 关键字回车或点「查询」才生效，下拉筛选一变就加载；只认最后一次请求
  const list = useLatestQuery(
    async (signal) => {
      const qs = new URLSearchParams();
      if (keyword.trim()) qs.set('keyword', keyword.trim());
      if (progressFilter) qs.set('progress', progressFilter);
      if (industryFilter) qs.set('industryCode', industryFilter);
      if (batchFilter) qs.set('batchId', batchFilter);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const data = await apiFetch<any[]>(`/projects${suffix}`, { signal });
      return Array.isArray(data) ? data : [];
    },
    [progressFilter, industryFilter, batchFilter],
    { initial: [], errorText: '加载项目列表失败', onData: () => setSelected(new Set()) },
  );
  const { data: projects, loading, reload: loadList } = list;

  const loadBatches = async () => {
    const d = await apiFetch<{ batches: BatchItem[] }>('/batches');
    setBatches(d.batches ?? []);
  };

  useEffect(() => {
    void Promise.all([
      apiFetch<any[]>('/dicts/DEPT'),
      apiFetch<any[]>('/dicts/INDUSTRY'),
      apiFetch<{ stages: any[] }>('/stages?includeInactive=false').then((d) => d.stages ?? []),
      currentUser.platformRole === 'BIZ_ADMIN'
        ? apiFetch<{ items: any[] }>('/admin/users?pageSize=100').then((d) => d.items)
        : Promise.resolve([]),
      apiFetch<{ batches: BatchItem[] }>('/batches').then((d) => d.batches ?? []),
    ]).then(([d, i, s, u, b]) => {
      setDepts(d);
      setIndustries(i);
      setStages(s);
      setUsers(u);
      setBatches(b);
    });
  }, [currentUser.platformRole]);

  const deptMap = Object.fromEntries(depts.map((d) => [d.code, d.label]));
  const indMap = Object.fromEntries(industries.map((i) => [i.code, i.label]));
  /** 项目状态跟研发阶段走：哪个阶段评审通过，就显示该阶段设定的状态。 */
  const progressOptions = stages.filter((s) => s.projectStatusLabel);

  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const allSelected = projects.length > 0 && projects.every((p) => selected.has(p.id));

  const applyBulkBatch = async () => {
    setBulkBusy(true);
    setBulkError(null);
    try {
      await apiFetch('/projects/batch', {
        method: 'PUT',
        body: JSON.stringify({ projectIds: [...selected], batchId: bulkBatchId || null }),
      });
      await Promise.all([loadList(), loadBatches()]);
    } catch (err) {
      setBulkError(errorMessage(err, '设置批次失败'));
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">项目与阶段活动治理</h1>
          <p className="text-xs text-slate-500 mt-1">
            极简骨架视图：Project — 有序 Stage —
            动态可插拔评审活动；点击进入项目按阶段分组管理活动与分支评审记录
          </p>
        </div>
        {isBizAdmin && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowBatches(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Layers className="w-4 h-4" />
              管理批次
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <FolderPlus className="w-4 h-4" />
              新建项目
            </button>
          </div>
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
        <select
          value={batchFilter}
          onChange={(e) => setBatchFilter(e.target.value)}
          className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-700"
        >
          <option value="">全部批次</option>
          {batches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        <select
          value={progressFilter}
          onChange={(e) => setProgressFilter(e.target.value)}
          className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-700"
        >
          <option value="">全部状态</option>
          <option value="NONE">{PROJECT_PROGRESS_NOT_STARTED}</option>
          {progressOptions.map((s) => (
            <option key={s.stageCode} value={s.stageCode}>
              {s.projectStatusLabel}（{s.name}评审通过）
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void loadList()}
          className="px-3 py-1.5 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          查询
        </button>
      </div>

      {isBizAdmin && selected.size > 0 && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center gap-3 text-xs">
          <span className="font-medium text-blue-900">已选 {selected.size} 个项目</span>
          <select
            value={bulkBatchId}
            onChange={(e) => setBulkBatchId(e.target.value)}
            className="px-3 py-1.5 border border-slate-300 rounded-md bg-white text-slate-700"
          >
            <option value="">移出批次</option>
            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={bulkBusy}
            onClick={() => void applyBulkBatch()}
            className="px-3 py-1.5 rounded-md bg-blue-600 font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {bulkBusy ? '正在设置...' : '设置批次'}
          </button>
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            className="px-3 py-1.5 rounded-md text-slate-600 hover:text-slate-900"
          >
            取消选择
          </button>
          {bulkError && <span className="text-red-700">{bulkError}</span>}
        </div>
      )}

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                {isBizAdmin && (
                  <th className="py-3 pl-4 w-8">
                    <input
                      type="checkbox"
                      aria-label="全选"
                      checked={allSelected}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked ? new Set(projects.map((p) => p.id)) : new Set(),
                        )
                      }
                    />
                  </th>
                )}
                <th className="py-3 px-4">项目编号</th>
                <th className="py-3 px-4">项目名称</th>
                <th className="py-3 px-4">部门 / 所属行业</th>
                <th className="py-3 px-4">负责人</th>
                <th className="py-3 px-4">当前阶段 / 活动进展</th>
                <th className="py-3 px-4">项目状态</th>
                <th className="py-3 px-4">可见范围</th>
                <th className="py-3 px-4 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td
                    colSpan={isBizAdmin ? 9 : 8}
                    className="py-8 text-center text-xs text-slate-400"
                  >
                    正在加载项目列表...
                  </td>
                </tr>
              ) : list.error ? (
                <tr>
                  <td
                    colSpan={isBizAdmin ? 9 : 8}
                    className="py-8 text-center text-xs text-red-700"
                  >
                    {list.error}
                  </td>
                </tr>
              ) : projects.length === 0 ? (
                <tr>
                  <td
                    colSpan={isBizAdmin ? 9 : 8}
                    className="py-10 text-center text-xs text-slate-500"
                  >
                    暂无符合条件的项目
                  </td>
                </tr>
              ) : (
                projects.map((p) => {
                  const started = Boolean(p.progress?.stageCode);
                  return (
                    <tr
                      key={p.id}
                      onClick={() => onSelectProject(p.id)}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      {isBizAdmin && (
                        <td className="py-3 pl-4" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`选择 ${p.projectCode}`}
                            checked={selected.has(p.id)}
                            onChange={(e) => toggle(p.id, e.target.checked)}
                          />
                        </td>
                      )}
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                        {p.projectCode}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900">
                        <div>{p.name}</div>
                        <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                          {p.batchName ? `${p.batchName} · ` : ''}创建于{' '}
                          {formatDateTime(p.createdAt)}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {deptMap[p.deptCode] ?? p.deptCode} ·{' '}
                        <span className="text-slate-900 font-medium">
                          {indMap[p.industryCode] ?? p.industryCode}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {p.ownerName ?? '—'}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap tabular-nums">
                        <span className="font-medium text-slate-800">
                          {p.currentStageName ?? p.currentStageCode ?? '未设定'}
                        </span>
                        <span className="mx-1.5 text-slate-300">·</span>
                        <span className="text-slate-600 font-mono">
                          通过 {p.passedCount ?? 0} / {p.activityCount ?? 0} 项
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span
                          className={`font-medium ${started ? 'text-blue-700' : 'text-slate-500'}`}
                        >
                          {p.progress?.label ?? PROJECT_PROGRESS_NOT_STARTED}
                        </span>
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

      {showBatches && (
        <BatchManageModal
          batches={batches}
          onClose={() => setShowBatches(false)}
          onChanged={async () => {
            await Promise.all([loadBatches(), loadList()]);
          }}
        />
      )}

      {showCreate && (
        <CreateProjectModal
          depts={depts}
          industries={industries}
          users={users}
          stages={stages}
          batches={batches}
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
  stages,
  batches,
  onClose,
  onCreated,
}: {
  depts: any[];
  industries: any[];
  users: any[];
  stages: any[];
  batches: any[];
  onClose: () => void;
  onCreated: (projectId: string) => void;
}) {
  const [projectCode, setProjectCode] = useState(
    `PRJ-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 900 + 100))}`,
  );
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [deptCode, setDeptCode] = useState(depts[0]?.code ?? 'DEPT_RD');
  const [industryCode, setIndustryCode] = useState(industries[0]?.code ?? 'IND_MFG');
  const [ownerId, setOwnerId] = useState(
    users.find((u) => u.username === 'chen_dev')?.id ?? users[0]?.id ?? '',
  );
  const [currentStageCode, setCurrentStageCode] = useState(stages[0]?.stageCode ?? 'INITIATION');
  const [visibilityScope, setVisibilityScope] = useState('PUBLIC_INTERNAL');
  const [batchId, setBatchId] = useState('');
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ id: string }>('/projects', {
        method: 'POST',
        body: JSON.stringify({
          projectCode,
          name,
          description,
          deptCode,
          industryCode,
          ownerId,
          currentStageCode,
          visibilityScope,
          memberIds,
          batchId: batchId || null,
        }),
      });
      onCreated(res.id);
    } catch (err) {
      setError(errorMessage(err, '创建项目失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">新建项目（极简骨架）</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}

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
              <label className="block text-xs font-medium text-slate-700 mb-1">当前所处阶段</label>
              <select
                value={currentStageCode}
                onChange={(e) => setCurrentStageCode(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm bg-white"
              >
                {stages.map((st) => (
                  <option key={st.stageCode} value={st.stageCode}>
                    {st.sortOrder}. {st.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">项目批次</label>
            <select
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm bg-white"
            >
              <option value="">（暂不归入批次）</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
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
              <label className="block text-xs font-medium text-slate-700 mb-1">
                所属行业（用于专家回避）
              </label>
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

          <div className="grid grid-cols-2 gap-3">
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
            <label className="block text-xs font-medium text-slate-700 mb-1">
              其他项目成员（可选）
            </label>
            <div className="max-h-32 overflow-y-auto border border-slate-200 rounded-md p-2 space-y-1">
              {users
                .filter((u) => u.id !== ownerId)
                .map((u) => (
                  <label
                    key={u.id}
                    className="flex items-center gap-2 text-xs text-slate-700 py-0.5 cursor-pointer"
                  >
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
                    <span className="text-slate-400 font-mono">({u.deptCode})</span>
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
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {submitting ? '正在创建...' : '确认创建项目'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
