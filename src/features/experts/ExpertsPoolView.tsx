import { useEffect, useState } from 'react';
import { UserCheck } from 'lucide-react';
import { listExperts, setExpertProfile, type ExpertListItem } from '../../api/experts.ts';
import { listDictItems, type DictItem } from '../../api/account.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';
import { useCurrentUser } from '../../app/session.tsx';
import { PageHeader } from '../../components/ui/page-header.tsx';
import { FilterBar } from '../../components/ui/filter-bar.tsx';
import { TablePagination } from '../../components/ui/table-pagination.tsx';
import { ExpertGroupsPanel } from './ExpertGroupsPanel.tsx';

export function ExpertsPoolView() {
  const currentUser = useCurrentUser();
  const [industries, setIndustries] = useState<DictItem[]>([]);
  const [depts, setDepts] = useState<DictItem[]>([]);
  const [industryFilter, setIndustryFilter] = useState('');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;

  // 行业字典只取一次；人员列表在行业变化或回车搜索时加载，只认最后一次请求
  useEffect(() => {
    Promise.all([listDictItems('INDUSTRY'), listDictItems('DEPT')])
      .then(([i, d]) => {
        setIndustries(i);
        setDepts(d);
      })
      .catch(() => {
        setIndustries([]);
        setDepts([]);
      });
  }, []);
  const expertList = useLatestQuery(
    async (signal) => {
      return listExperts(
        { includeNonExperts: true, industryCode: industryFilter, keyword: keyword.trim() },
        { signal },
      );
    },
    [industryFilter],
    { initial: [] as ExpertListItem[], errorText: '加载人员列表失败' },
  );
  const { data: experts, setData: setExperts, loading } = expertList;
  const pagedExperts = experts.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const toggleExpert = async (userId: string, nextVal: boolean) => {
    await setExpertProfile(userId, { isExpert: nextVal });
    setExperts((prev) => prev.map((u) => (u.userId === userId ? { ...u, isExpert: nextVal } : u)));
  };

  const deptMap = Object.fromEntries(depts.map((d) => [d.code, d.label]));

  return (
    <div className="space-y-4">
      <PageHeader
        title="专家库与专家组维护"
        description={`业务管理员（${currentUser.displayName}）可维护具备独立评审资格的专家及专家组；领导不兼任专家；专家组评审按回避规则分派，正式评审会由全体所选专家评全部参评项目。`}
      />

      <ExpertGroupsPanel activeExperts={experts.filter((u) => u.isExpert)} />

      <FilterBar
        search={{ value: keyword, onChange: setKeyword, placeholder: '搜索姓名或账号...' }}
        items={[
          {
            label: '行业',
            value: industryFilter,
            onChange: setIndustryFilter,
            options: industries.map((i) => ({ value: i.code, label: i.label })),
          },
        ]}
        count={experts.length > 0 ? `共 ${experts.length} 位` : null}
      />

      <section className="card overflow-hidden">
        {loading ? (
          <div className="p-8 flex flex-col items-center gap-2">
            <div className="skeleton w-16 h-4 rounded"></div>
            <div className="skeleton w-24 h-4 rounded"></div>
            <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
              加载中...
            </div>
          </div>
        ) : expertList.error ? (
          <div className="p-8 text-center text-xs text-red-700">{expertList.error}</div>
        ) : (
          <>
            <table className="table text-xs">
              <thead>
                <tr>
                  <th className="px-4 py-3.5">姓名 / 账号</th>
                  <th className="px-4 py-3.5">所属部门</th>
                  <th className="px-4 py-3.5">所属行业</th>
                  <th className="px-4 py-3.5">当前在评待办</th>
                  <th className="px-5 py-3 text-right">专家资格</th>
                </tr>
              </thead>
              <tbody>
                {pagedExperts.map((u) => (
                  <tr key={u.userId} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3.5">
                      <div className="font-medium text-slate-900">{u.displayName}</div>
                      <div className="font-mono text-[11px] text-slate-500">{u.username}</div>
                    </td>
                    <td className="px-4 py-3.5" style={{ color: 'var(--color-text-secondary)' }}>
                      {deptMap[u.deptCode] ?? u.deptCode}
                    </td>
                    <td className="px-4 py-3.5" style={{ color: 'var(--color-text-secondary)' }}>
                      {industries.find((i) => i.code === u.industryCode)?.label ?? u.industryCode}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-700">
                      {u.pendingCount} 项
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleExpert(u.userId, !u.isExpert)}
                        style={
                          u.isExpert
                            ? {
                                color: 'var(--color-success)',
                                borderColor:
                                  'color-mix(in oklch, var(--color-success) 30%, transparent)',
                                backgroundColor:
                                  'color-mix(in oklch, var(--color-success) 8%, transparent)',
                              }
                            : {
                                color: 'var(--color-text-secondary)',
                                borderColor: 'var(--color-border)',
                                backgroundColor: 'var(--color-surface)',
                              }
                        }
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        {u.isExpert ? '已入专家库（点击移出）' : '设为评审专家'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {experts.length > PAGE_SIZE && (
              <TablePagination
                page={page}
                pageSize={PAGE_SIZE}
                total={experts.length}
                onPageChange={setPage}
              />
            )}
          </>
        )}
      </section>
    </div>
  );
}
