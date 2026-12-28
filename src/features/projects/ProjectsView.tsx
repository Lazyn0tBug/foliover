import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { formatDateTime } from '../../lib/api.ts';
import { listDictItems, type DictItem } from '../../api/account.ts';
import { listUsers, type AdminUser } from '../../api/admin.ts';
import {
  listProjectSets,
  listStages,
  setProjectsProjectSet,
  type Stage,
} from '../../api/catalog.ts';
import { listProjects, type ProjectListItem } from '../../api/projects.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';
import { PROJECT_PROGRESS_NOT_STARTED, VISIBILITY_LABELS } from '../../lib/labels.ts';
import { ProjectSetManageModal, type ProjectSetItem } from './ProjectSetManageModal.tsx';
import { errorMessage } from '../../lib/errors.ts';
import { CreateProjectModal } from './CreateProjectModal.tsx';
import { useCurrentUser } from '../../app/session.tsx';
import { can } from '../../app/permissions.ts';
import { PageHeader } from '../../components/ui/page-header.tsx';
import { FilterBar } from '../../components/ui/filter-bar.tsx';
import { TablePagination } from '../../components/ui/table-pagination.tsx';

interface ProjectsViewProps {
  onSelectProject: (projectId: string) => void;
}

export function ProjectsView({ onSelectProject }: ProjectsViewProps) {
  const [keyword, setKeyword] = useState('');
  const [progressFilter, setProgressFilter] = useState('');
  const [industryFilter, setIndustryFilter] = useState('');
  const [projectSetFilter, setProjectSetFilter] = useState('');
  const [projectSets, setProjectSets] = useState<ProjectSetItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkProjectSetId, setBulkProjectSetId] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [showProjectSets, setShowProjectSets] = useState(false);
  const canManageProjects = can(useCurrentUser(), 'PROJECT_MANAGE');
  const [depts, setDepts] = useState<DictItem[]>([]);
  const [industries, setIndustries] = useState<DictItem[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [stages, setStages] = useState<Stage[]>([]);
  const [showCreate, setShowCreate] = useState(false);

  // 关键字回车或点「查询」才生效，下拉筛选一变就加载；只认最后一次请求
  const list = useLatestQuery(
    async (signal) => {
      return listProjects(
        {
          keyword: keyword.trim(),
          progress: progressFilter,
          industryCode: industryFilter,
          projectSetId: projectSetFilter,
        },
        { signal },
      );
    },
    [progressFilter, industryFilter, projectSetFilter],
    {
      initial: [] as ProjectListItem[],
      errorText: '加载项目列表失败',
      onData: () => setSelected(new Set()),
    },
  );
  const { data: projects, loading, reload: loadList } = list;

  const loadProjectSets = async () => {
    setProjectSets((await listProjectSets()).projectSets);
  };

  useEffect(() => {
    void Promise.all([
      listDictItems('DEPT'),
      listDictItems('INDUSTRY'),
      listStages({ includeInactive: false }).then((d) => d.stages),
      canManageProjects
        ? listUsers({ pageSize: 100, accountKind: 'PERSON' }).then((d) => d.items)
        : Promise.resolve([] as AdminUser[]),
      listProjectSets().then((d) => d.projectSets),
    ]).then(([d, i, s, u, b]) => {
      setDepts(d);
      setIndustries(i);
      setStages(s);
      setUsers(u);
      setProjectSets(b);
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

  const applyBulkProjectSet = async () => {
    if (!bulkProjectSetId) {
      setBulkError('请选择要移入的项目集');
      return;
    }
    setBulkBusy(true);
    setBulkError(null);
    try {
      await setProjectsProjectSet({
        projectIds: [...selected],
        projectSetId: bulkProjectSetId,
      });
      await Promise.all([loadList(), loadProjectSets()]);
    } catch (err) {
      setBulkError(errorMessage(err, '设置项目集失败'));
    } finally {
      setBulkBusy(false);
    }
  };

  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;
  const pagedProjects = projects.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="space-y-4">
      <PageHeader
        title="项目与阶段活动治理"
        description="极简骨架视图：Project — 有序 Stage — 动态可插拔评审活动；点击进入项目按阶段分组管理活动与分支评审记录"
      />

      {/* Filters */}
      <FilterBar
        search={{
          value: keyword,
          onChange: setKeyword,
          placeholder: '搜索项目编号或名称，按 Enter 查询',
        }}
        items={[
          {
            label: '行业',
            value: industryFilter,
            onChange: setIndustryFilter,
            options: industries.map((i) => ({ value: i.code, label: i.label })),
          },
          {
            label: '项目集',
            value: projectSetFilter,
            onChange: setProjectSetFilter,
            options: projectSets.map((b) => ({ value: b.id, label: b.name })),
          },
          {
            label: '状态',
            value: progressFilter,
            onChange: setProgressFilter,
            options: [
              { value: 'NONE', label: PROJECT_PROGRESS_NOT_STARTED },
              ...progressOptions.map((s) => ({
                value: s.stageCode,
                label: `${s.projectStatusLabel}（${s.name}评审通过）`,
              })),
            ],
          },
        ]}
        count={projects.length > 0 ? `共 ${projects.length} 个项目` : null}
      >
        {canManageProjects && (
          <>
            <button
              type="button"
              onClick={() => setShowProjectSets(true)}
              className="px-3 py-1.5 rounded-md border text-xs font-medium transition-colors"
              style={{ borderColor: 'var(--color-border)', color: 'var(--color-text-secondary)' }}
            >
              管理项目集
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="px-3 py-1.5 rounded-md text-xs font-medium text-white transition-colors"
              style={{ backgroundColor: 'var(--color-primary)' }}
            >
              新建项目
            </button>
          </>
        )}
      </FilterBar>

      {canManageProjects && selected.size > 0 && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center gap-3 text-xs">
          <span className="font-medium text-blue-900">已选 {selected.size} 个项目</span>
          <select
            value={bulkProjectSetId}
            onChange={(e) => setBulkProjectSetId(e.target.value)}
            className="px-3 py-1.5 border border-slate-300 rounded-md bg-white text-slate-700"
          >
            <option value="">移到项目集…</option>
            {projectSets.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={bulkBusy}
            onClick={() => void applyBulkProjectSet()}
            className="px-3 py-1.5 rounded-md bg-blue-600 font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {bulkBusy ? '正在移动...' : '移到该项目集'}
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
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="table">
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
                pagedProjects.map((p) => {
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
                          {p.projectSetName ? `${p.projectSetName} · ` : ''}创建于{' '}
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
        {projects.length > PAGE_SIZE && (
          <TablePagination
            page={page}
            pageSize={PAGE_SIZE}
            total={projects.length}
            onPageChange={setPage}
          />
        )}
      </div>

      {showProjectSets && (
        <ProjectSetManageModal
          projectSets={projectSets}
          onClose={() => setShowProjectSets(false)}
          onChanged={async () => {
            await Promise.all([loadProjectSets(), loadList()]);
          }}
        />
      )}

      {showCreate && (
        <CreateProjectModal
          depts={depts}
          industries={industries}
          users={users}
          stages={stages}
          projectSets={projectSets}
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
