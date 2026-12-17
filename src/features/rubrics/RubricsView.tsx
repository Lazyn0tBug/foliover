import { useEffect, useState } from 'react';
import { GitCompare, X } from 'lucide-react';
import {
  describeItemRule,
  type HybridRubricDimensionDTO,
} from '../../../packages/rubric-core/src/index.ts';
import { apiFetch, formatDateTime } from '../../lib/api.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';
import { RUBRIC_SOURCE_LABELS } from '../../lib/labels.ts';
import { errorMessage } from '../../lib/errors.ts';
import { summarizeVerdictRule } from './workshop/rubric-draft.ts';
import { RubricWorkshop } from './workshop/RubricWorkshop.tsx';

function versionStatus(v: { completed: boolean }) {
  return v.completed
    ? { label: '完成', tone: 'text-emerald-700' }
    : { label: '编辑中', tone: 'text-amber-700' };
}

/**
 * v7.3：评分模型目录（只看）。每个评分模型列出全部版本；修改、导入与确认都在评审页里进行。
 */
export function RubricsView({ currentUser: _currentUser }: { currentUser: any }) {
  const [filterKeyword, setFilterKeyword] = useState('');
  const [viewing, setViewing] = useState<any | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 关键字回车或点「查询」才加载；连续查询只认最后一次
  const list = useLatestQuery(
    async (signal) => {
      const qs = new URLSearchParams({ pageSize: '50' });
      if (filterKeyword.trim()) qs.set('keyword', filterKeyword.trim());
      const data = await apiFetch<{ items: RubricModelRow[] }>(`/rubrics?${qs.toString()}`, {
        signal,
      });
      return data.items;
    },
    [],
    { initial: [] as RubricModelRow[], errorText: '加载评分模型目录失败' },
  );
  const { data: models, loading, reload: loadRubrics } = list;

  const openViewer = async (rubricId: string) => {
    try {
      setViewing(await apiFetch<any>(`/rubrics/${rubricId}`));
    } catch (err) {
      setError(errorMessage(err, '读取评分模型失败'));
    }
  };

  const versionOptions = models.flatMap((m) =>
    m.versions.map((v) => ({
      id: v.id,
      label: `${m.name}（${m.code}）v${v.version} · ${versionStatus(v).label}`,
    })),
  );

  if (viewing) {
    return (
      <RubricWorkshop
        initialRubric={viewing}
        editable={false}
        closeLabel="返回目录"
        onClose={() => {
          setViewing(null);
          void loadRubrics();
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">评分模型</h1>
        <p className="text-xs text-slate-500 mt-1">
          评分模型只有内容和版本号。评审开评后它用的版本即为「完成」，之后可被其他评审选用；
          修改、从 Excel 导入与确认都在评审页里进行，修改时会生成同一模型的新版本。
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700 flex items-center justify-between">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-red-600 hover:text-red-800"
          >
            关闭
          </button>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={filterKeyword}
          onChange={(e) => setFilterKeyword(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void loadRubrics()}
          placeholder="搜索模型名称或编码..."
          className="rounded-md border border-slate-300 px-3 py-1.5 text-xs w-64"
        />
        <button
          type="button"
          onClick={() => void loadRubrics()}
          className="px-3 py-1.5 rounded-md border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
        >
          查询
        </button>
        <button
          type="button"
          onClick={() => setDiffOpen(true)}
          disabled={versionOptions.length < 2}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap ml-auto"
        >
          <GitCompare className="w-3.5 h-3.5" />
          版本对比
        </button>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">正在加载评分模型目录...</div>
        ) : list.error ? (
          <div className="p-8 text-center text-xs text-red-700">{list.error}</div>
        ) : models.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">暂无符合条件的评分模型。</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-5 py-3">模型名称 / 编码</th>
                  <th className="px-4 py-3">版本</th>
                  <th className="px-4 py-3">状态 · 来源</th>
                  <th className="px-4 py-3">在用评审</th>
                  <th className="px-4 py-3">完成 / 更新时间</th>
                  <th className="px-5 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {models.flatMap((m) =>
                  m.versions.map((v, idx) => {
                    const st = versionStatus(v);
                    return (
                      <tr key={v.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3">
                          {idx === 0 ? (
                            <>
                              <div className="font-medium text-slate-900">{m.name}</div>
                              <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                                {m.code}
                              </div>
                            </>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums font-medium text-slate-700">
                          v{v.version}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`font-medium ${st.tone}`}>{st.label}</span>
                          <span className="mx-1.5 text-slate-300">·</span>
                          <span className="text-slate-500">
                            {RUBRIC_SOURCE_LABELS[v.sourceType] ?? v.sourceType}
                          </span>
                        </td>
                        <td className="px-4 py-3 tabular-nums text-slate-600">
                          {v.usedByReviewCount}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-slate-500">
                          {formatDateTime(v.completedAt || v.updatedAt)}
                        </td>
                        <td className="px-5 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void openViewer(v.id)}
                            className="px-2.5 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            查看与试算
                          </button>
                        </td>
                      </tr>
                    );
                  }),
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {diffOpen && <VersionDiffModal options={versionOptions} onClose={() => setDiffOpen(false)} />}
    </div>
  );
}

export interface RubricModelRow {
  code: string;
  name: string;
  versions: Array<{
    id: string;
    version: number;
    completed: boolean;
    completedAt: string | null;
    ownerReviewId: string | null;
    sourceType: string;
    updatedAt: string;
    usedByReviewCount: number;
  }>;
}

function VersionDiffModal({
  options,
  onClose,
}: {
  options: Array<{ id: string; label: string }>;
  onClose: () => void;
}) {
  const [leftId, setLeftId] = useState(options[0]?.id ?? '');
  const [rightId, setRightId] = useState(options[1]?.id ?? options[0]?.id ?? '');
  const [details, setDetails] = useState<Record<string, any>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    for (const id of [leftId, rightId]) {
      if (!id || details[id]) continue;
      apiFetch<any>(`/rubrics/${id}`)
        .then((r) => setDetails((prev) => ({ ...prev, [id]: r })))
        .catch((err) => setError(errorMessage(err, '读取评分模型失败')));
    }
  }, [leftId, rightId]);

  const left = details[leftId];
  const right = details[rightId];

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">评分模型版本对比</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {error && <div className="text-red-600">{error}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {[[leftId, setLeftId] as const, [rightId, setRightId] as const].map(
              ([value, setter], idx) => (
                <select
                  key={idx}
                  value={value}
                  onChange={(e) => setter(e.target.value)}
                  className="rounded-md border border-slate-300 px-3 py-2 bg-white"
                >
                  {options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ),
            )}
          </div>

          {left && right && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[left, right].map((s, idx) => (
                <div
                  key={s.id + idx}
                  className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/50"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      {s.name} (v{s.version})
                    </span>
                    <span className="font-mono text-slate-500">{s.code}</span>
                  </div>
                  <div className="text-slate-600 tabular-nums">
                    {summarizeVerdictRule(s.schemaJson)}
                  </div>
                  <div className="space-y-2">
                    {(s.schemaJson?.dimensions ?? []).map((d: HybridRubricDimensionDTO) => (
                      <div
                        key={d.dimensionId}
                        className="bg-white border border-slate-200 rounded p-2.5"
                      >
                        <div className="font-medium text-slate-900 flex justify-between">
                          <span>{d.title}</span>
                          {d.maxScore !== undefined && (
                            <span className="font-mono">{d.maxScore}分</span>
                          )}
                        </div>
                        <ul className="mt-1.5 space-y-1 text-slate-600">
                          {d.items.map((it) => (
                            <li key={it.itemId} className="flex justify-between gap-2">
                              <span className="truncate">
                                {it.title}
                                {it.bonus ? ' [加分]' : ''}
                              </span>
                              <span className="tabular-nums shrink-0">{describeItemRule(it)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
