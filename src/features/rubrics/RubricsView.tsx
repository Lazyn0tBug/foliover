import { useEffect, useState } from 'react';
import { GitCompare } from 'lucide-react';
import {
  describeItemRule,
  type HybridRubricDimensionDTO,
} from '../../../packages/rubric-core/src/index.ts';
import { formatDateTime } from '../../lib/api.ts';
import {
  getRubricBaseline,
  listRubrics,
  type RubricBaselineDetail,
  type RubricModel,
} from '../../api/rubrics.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';
import { errorMessage } from '../../lib/errors.ts';
import { summarizeVerdictRule } from './workshop/rubric-draft.ts';
import { RubricWorkshop } from './workshop/RubricWorkshop.tsx';
import { Modal } from '../../components/Modal.tsx';
import { Notice } from '../../components/Notice.tsx';

/** 目录里的一行：一份基线（初始基线或某次评审的基线）。 */
type BaselineRow = {
  baselineId: string;
  label: string;
  status: { label: string; tone: string };
  review: string;
  time: string | null;
};

function baselineRows(m: RubricModel): BaselineRow[] {
  const rows: BaselineRow[] = [];
  if (m.initialBaseline) {
    const b = m.initialBaseline;
    rows.push({
      baselineId: b.baselineId,
      label: `初始基线 · 修订 ${b.revision}`,
      status: b.confirmed
        ? { label: '已确认', tone: 'text-emerald-700' }
        : { label: '未确认', tone: 'text-amber-700' },
      review: m.boundReview ? `${m.boundReview.reviewCode} ${m.boundReview.title}` : '',
      time: b.confirmedAt || b.updatedAt,
    });
  }
  for (const b of m.reviewBaselines) {
    rows.push({
      baselineId: b.baselineId,
      label: '评审基线',
      status: b.frozen
        ? { label: '已冻结', tone: 'text-emerald-700' }
        : { label: '临时基线', tone: 'text-amber-700' },
      review: `${b.reviewCode} ${b.title}`,
      time: b.frozenAt,
    });
  }
  return rows;
}

/**
 * 评分模型目录（只看）。每个评分模型列出初始基线与各次评审的基线；
 * 本版本里修改、导入与确认都在评审页里进行（模型页的编辑另行提供）。
 */
export function RubricsView() {
  const [filterKeyword, setFilterKeyword] = useState('');
  const [viewing, setViewing] = useState<RubricBaselineDetail | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 关键字回车或点「查询」才加载；连续查询只认最后一次
  const list = useLatestQuery(
    async (signal) => {
      const data = await listRubrics({ pageSize: 50, keyword: filterKeyword.trim() }, { signal });
      return data.items;
    },
    [],
    { initial: [] as RubricModelRow[], errorText: '加载评分模型目录失败' },
  );
  const { data: models, loading, reload: loadRubrics } = list;

  const openViewer = async (baselineId: string) => {
    try {
      setViewing(await getRubricBaseline(baselineId));
    } catch (err) {
      setError(errorMessage(err, '读取评分模型基线失败'));
    }
  };

  const baselineOptions = models.flatMap((m) =>
    baselineRows(m).map((r) => ({
      id: r.baselineId,
      label: `${m.name}（${m.code}）${r.label}${r.review ? ` · ${r.review}` : ''}`,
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
          每个评分模型有一份初始基线；评审选用某份基线时，内容复制为该评审的基线，开评后冻结，
          之后可被其他评审选用。修改、从 Excel 导入与确认目前在评审页里进行。
        </p>
      </div>

      {error && (
        <Notice
          action={
            <button
              type="button"
              onClick={() => setError(null)}
              className="text-red-600 hover:text-red-800 shrink-0"
            >
              关闭
            </button>
          }
        >
          {error}
        </Notice>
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
          disabled={baselineOptions.length < 2}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap ml-auto"
        >
          <GitCompare className="w-3.5 h-3.5" />
          基线对比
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
                  <th className="px-4 py-3">基线</th>
                  <th className="px-4 py-3">状态</th>
                  <th className="px-4 py-3">评审</th>
                  <th className="px-4 py-3">确认 / 冻结时间</th>
                  <th className="px-5 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {models.flatMap((m) =>
                  baselineRows(m).map((r, idx) => (
                    <tr key={r.baselineId} className="hover:bg-slate-50/70">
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
                      <td className="px-4 py-3 font-medium text-slate-700">{r.label}</td>
                      <td className="px-4 py-3">
                        <span className={`font-medium ${r.status.tone}`}>{r.status.label}</span>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{r.review || '—'}</td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-500">
                        {r.time ? formatDateTime(r.time) : '—'}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => void openViewer(r.baselineId)}
                          className="px-2.5 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          查看与试算
                        </button>
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {diffOpen && (
        <BaselineDiffModal options={baselineOptions} onClose={() => setDiffOpen(false)} />
      )}
    </div>
  );
}

type RubricModelRow = RubricModel;

function BaselineDiffModal({
  options,
  onClose,
}: {
  options: Array<{ id: string; label: string }>;
  onClose: () => void;
}) {
  const [leftId, setLeftId] = useState(options[0]?.id ?? '');
  const [rightId, setRightId] = useState(options[1]?.id ?? options[0]?.id ?? '');
  const [details, setDetails] = useState<Record<string, RubricBaselineDetail>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    for (const id of [leftId, rightId]) {
      if (!id || details[id]) continue;
      getRubricBaseline(id)
        .then((r) => setDetails((prev) => ({ ...prev, [id]: r })))
        .catch((err) => setError(errorMessage(err, '读取评分模型基线失败')));
    }
  }, [leftId, rightId]);

  const left = details[leftId];
  const right = details[rightId];

  return (
    <Modal title="评分模型基线对比" size="4xl" onClose={onClose}>
      <div className="space-y-4">
        {error && <Notice>{error}</Notice>}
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
                key={s.baselineId + idx}
                className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/50"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">
                    {s.name}（修订 {s.revision}）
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
    </Modal>
  );
}
