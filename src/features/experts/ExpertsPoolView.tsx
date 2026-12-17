import { useEffect, useState } from 'react';
import { Search, UserCheck } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';
import { useCurrentUser } from '../../app/session.tsx';
import { PLATFORM_ROLE_LABELS } from '../../lib/labels.ts';

export function ExpertsPoolView() {
  const currentUser = useCurrentUser();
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
          {PLATFORM_ROLE_LABELS[currentUser.platformRole] ?? currentUser.platformRole}（
          {currentUser.displayName}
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
