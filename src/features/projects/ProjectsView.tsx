import { useEffect, useState } from 'react';
import { ArrowRight, FolderPlus, Layers, Search } from 'lucide-react';
import { apiFetch, formatDateTime } from '../../lib/api.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';
import { PROJECT_PROGRESS_NOT_STARTED, VISIBILITY_LABELS } from '../../lib/labels.ts';
import { BatchManageModal, type BatchItem } from './BatchManageModal.tsx';
import { errorMessage } from '../../lib/errors.ts';
import { CreateProjectModal } from './CreateProjectModal.tsx';
import { useCurrentUser } from '../../app/session.tsx';
import { can } from '../../app/permissions.ts';

interface ProjectsViewProps {
  onSelectProject: (projectId: string) => void;
}

export function ProjectsView({ onSelectProject }: ProjectsViewProps) {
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
  const canManageProjects = can(useCurrentUser(), 'PROJECT_MANAGE');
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
      canManageProjects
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
  }, [canManageProjects]);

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
        {canManageProjects && (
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

      {canManageProjects && selected.size > 0 && (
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
                {canManageProjects && (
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
                    colSpan={canManageProjects ? 9 : 8}
                    className="py-8 text-center text-xs text-slate-400"
                  >
                    正在加载项目列表...
                  </td>
                </tr>
              ) : list.error ? (
                <tr>
                  <td
                    colSpan={canManageProjects ? 9 : 8}
                    className="py-8 text-center text-xs text-red-700"
                  >
                    {list.error}
                  </td>
                </tr>
              ) : projects.length === 0 ? (
                <tr>
                  <td
                    colSpan={canManageProjects ? 9 : 8}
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
                      {canManageProjects && (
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
