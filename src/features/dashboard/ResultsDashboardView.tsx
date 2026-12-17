import { useEffect, useState } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { ACTIVITY_STATUS_META, REVIEW_STATUS_META } from '../../lib/labels.ts';
import { AnalysisPanel } from './AnalysisPanel.tsx';
import { errorMessage } from '../../../packages/domain/src/common/errors.ts';

/**
 * v6 P4.5：结果看板（规则统计）。只读，以整体视图为主：按项目批次、研发阶段、评审查看评审项的
 * 结果分布、再评次数与打分进度（只含人数）。不监察、不排名专家，不展示按专家统计的打分。
 * P4.6：下方的 AI 分析按当前筛选范围生成。
 */

type Bucket = 'PASSED' | 'FAILED_RETRYABLE' | 'FAILED_FINAL' | 'IN_PROGRESS' | 'PENDING' | 'CLOSED';

const BUCKETS: Array<{ key: Bucket; label: string; bar: string }> = [
  { key: 'PASSED', label: '通过', bar: 'bg-emerald-500' },
  { key: 'FAILED_RETRYABLE', label: '未通过可再评', bar: 'bg-amber-400' },
  { key: 'FAILED_FINAL', label: '未通过不可再评', bar: 'bg-red-500' },
  { key: 'IN_PROGRESS', label: '进行中', bar: 'bg-blue-500' },
  { key: 'PENDING', label: '未开评', bar: 'bg-slate-300' },
  { key: 'CLOSED', label: '已关闭', bar: 'bg-slate-500' },
];

interface GroupStats {
  itemCount: number;
  projectCount: number;
  distribution: Record<Bucket, number>;
  retriedItemCount: number;
  retryCount: number;
  scoringItemCount: number;
  scoringAssigned: number;
  scoringSubmitted: number;
}

interface Overview {
  filters: { batchId: string | null; stageCode: string | null; reviewId: string | null };
  totals: GroupStats;
  byBatch: Array<GroupStats & { batchId: string | null; batchName: string }>;
  byStage: Array<GroupStats & { stageCode: string; stageName: string }>;
  byReview: Array<
    GroupStats & {
      reviewId: string;
      reviewCode: string | null;
      title: string;
      status: string | null;
      kindName: string | null;
      stageName: string | null;
    }
  >;
  items: Array<{
    activityId: string;
    projectId: string;
    projectCode: string;
    projectName: string;
    batchName: string | null;
    status: string;
    roundCount: number;
    scoringAssigned: number;
    scoringSubmitted: number;
  }> | null;
}

function DistributionBar({ stats }: { stats: GroupStats }) {
  if (stats.itemCount === 0) return <div className="h-2 rounded bg-slate-100" />;
  return (
    <div className="flex h-2 rounded overflow-hidden bg-slate-100" aria-hidden="true">
      {BUCKETS.map((b) =>
        stats.distribution[b.key] ? (
          <div
            key={b.key}
            className={b.bar}
            style={{ width: `${(stats.distribution[b.key] / stats.itemCount) * 100}%` }}
          />
        ) : null,
      )}
    </div>
  );
}

function DistributionText({ stats }: { stats: GroupStats }) {
  const parts = BUCKETS.filter((b) => stats.distribution[b.key] > 0).map(
    (b) => `${b.label} ${stats.distribution[b.key]}`,
  );
  return <span>{parts.length ? parts.join(' · ') : '暂无评审项'}</span>;
}

function progressText(stats: Pick<GroupStats, 'scoringAssigned' | 'scoringSubmitted'>) {
  return stats.scoringAssigned > 0
    ? `已提交 ${stats.scoringSubmitted}/${stats.scoringAssigned} 人`
    : '—';
}

function GroupTable<T extends GroupStats>({
  title,
  rows,
  nameOf,
  onPick,
}: {
  title: string;
  rows: T[];
  nameOf: (row: T) => string;
  onPick?: (row: T) => void;
}) {
  return (
    <section className="bg-white border border-slate-200 rounded-xl">
      <h2 className="px-4 py-3 border-b border-slate-100 text-sm font-semibold text-slate-800">
        {title}
      </h2>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-xs text-slate-500">没有符合条件的评审项。</p>
      ) : (
        <table className="w-full text-xs">
          <thead className="text-slate-500">
            <tr className="text-left">
              <th className="px-4 py-2 font-medium">名称</th>
              <th className="px-4 py-2 font-medium w-1/3">结果分布</th>
              <th className="px-4 py-2 font-medium">评审项 / 项目</th>
              <th className="px-4 py-2 font-medium">再评</th>
              <th className="px-4 py-2 font-medium">打分进度</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={nameOf(row)} className="border-t border-slate-100 align-top">
                <td className="px-4 py-2.5">
                  {onPick ? (
                    <button
                      type="button"
                      onClick={() => onPick(row)}
                      className="text-blue-700 hover:underline text-left"
                    >
                      {nameOf(row)}
                    </button>
                  ) : (
                    nameOf(row)
                  )}
                </td>
                <td className="px-4 py-2.5 space-y-1">
                  <DistributionBar stats={row} />
                  <div className="text-slate-500">
                    <DistributionText stats={row} />
                  </div>
                </td>
                <td className="px-4 py-2.5 tabular-nums">
                  {row.itemCount} / {row.projectCount}
                </td>
                <td className="px-4 py-2.5 tabular-nums">
                  {row.retryCount > 0 ? `${row.retriedItemCount} 项共 ${row.retryCount} 次` : '—'}
                </td>
                <td className="px-4 py-2.5 tabular-nums">{progressText(row)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function ResultsDashboardView({ onNavigate }: { onNavigate: (route: string) => void }) {
  const [batchId, setBatchId] = useState('');
  const [stageCode, setStageCode] = useState('');
  const [reviewId, setReviewId] = useState('');
  const [batches, setBatches] = useState<Array<{ id: string; name: string }>>([]);
  const [stages, setStages] = useState<Array<{ stageCode: string; name: string }>>([]);
  const [reviews, setReviews] = useState<Array<{ id: string; reviewCode: string; title: string }>>(
    [],
  );
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const [b, s, r] = await Promise.all([
          apiFetch<{ batches: Array<{ id: string; name: string }> }>('/batches'),
          apiFetch<{ stages: Array<{ stageCode: string; name: string }> }>(
            '/stages?includeInactive=true',
          ),
          apiFetch<{ reviews: Array<{ id: string; reviewCode: string; title: string }> }>(
            '/reviews',
          ),
        ]);
        setBatches(b.batches);
        setStages(s.stages);
        setReviews(r.reviews);
      } catch (err) {
        setError(errorMessage(err, '加载筛选项失败'));
      }
    })();
  }, []);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (batchId) params.set('batchId', batchId);
      if (stageCode) params.set('stageCode', stageCode);
      if (reviewId) params.set('reviewId', reviewId);
      const qs = params.toString();
      setData(await apiFetch<Overview>(`/dashboard/overview${qs ? `?${qs}` : ''}`));
    } catch (err) {
      setError(errorMessage(err, '加载看板失败'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [batchId, stageCode, reviewId]);

  const totals = data?.totals;
  const select =
    'px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-xs text-slate-700 min-w-40';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-xs text-slate-500">
          <span className="block">项目批次</span>
          <select className={select} value={batchId} onChange={(e) => setBatchId(e.target.value)}>
            <option value="">全部批次</option>
            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs text-slate-500">
          <span className="block">研发阶段</span>
          <select
            className={select}
            value={stageCode}
            onChange={(e) => setStageCode(e.target.value)}
          >
            <option value="">全部阶段</option>
            {stages.map((s) => (
              <option key={s.stageCode} value={s.stageCode}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs text-slate-500">
          <span className="block">评审</span>
          <select className={select} value={reviewId} onChange={(e) => setReviewId(e.target.value)}>
            <option value="">全部评审</option>
            {reviews.map((r) => (
              <option key={r.id} value={r.id}>
                {r.reviewCode} {r.title}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          刷新
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
          {error}
        </div>
      )}

      {totals && (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">评审项 / 项目</div>
            <div className="text-2xl font-semibold tabular-nums text-slate-900">
              {totals.itemCount} / {totals.projectCount}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">通过</div>
            <div className="text-2xl font-semibold tabular-nums text-emerald-700">
              {totals.distribution.PASSED}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">再评</div>
            <div className="text-2xl font-semibold tabular-nums text-amber-700">
              {totals.retryCount}
            </div>
            <div className="text-[11px] text-slate-500">
              涉及 {totals.retriedItemCount} 个评审项
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">正在打分</div>
            <div className="text-2xl font-semibold tabular-nums text-blue-700">
              {totals.scoringItemCount}
            </div>
            <div className="text-[11px] text-slate-500">{progressText(totals)}</div>
          </div>
          <div className="col-span-2 lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 space-y-2">
            <DistributionBar stats={totals} />
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              {BUCKETS.map((b) => (
                <span key={b.key} className="inline-flex items-center gap-1.5">
                  <span className={`inline-block w-2.5 h-2.5 rounded-sm ${b.bar}`} />
                  {b.label} {totals.distribution[b.key]}
                </span>
              ))}
            </div>
          </div>
        </section>
      )}

      {data && (
        <AnalysisPanel
          scope={{
            type: 'OVERVIEW',
            batchId: batchId || undefined,
            stageCode: stageCode || undefined,
            reviewId: reviewId || undefined,
          }}
        />
      )}

      {data && data.items && (
        <section className="bg-white border border-slate-200 rounded-xl">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-800">本次评审各评审项进度</h2>
            <button
              type="button"
              onClick={() => setReviewId('')}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> 回到全部评审
            </button>
          </div>
          <table className="w-full text-xs">
            <thead className="text-slate-500">
              <tr className="text-left">
                <th className="px-4 py-2 font-medium">项目</th>
                <th className="px-4 py-2 font-medium">批次</th>
                <th className="px-4 py-2 font-medium">状态</th>
                <th className="px-4 py-2 font-medium">轮次</th>
                <th className="px-4 py-2 font-medium">打分进度</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => {
                const meta = ACTIVITY_STATUS_META[item.status];
                return (
                  <tr key={item.activityId} className="border-t border-slate-100">
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => onNavigate(`/dashboard/projects/${item.projectId}`)}
                        className="text-blue-700 hover:underline text-left"
                      >
                        <span className="font-mono">{item.projectCode}</span> {item.projectName}
                      </button>
                    </td>
                    <td className="px-4 py-2.5">{item.batchName ?? '未分批'}</td>
                    <td className={`px-4 py-2.5 ${meta?.tone ?? ''}`}>
                      {meta?.label ?? item.status}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {item.roundCount > 0 ? `第 ${item.roundCount} 轮` : '—'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">{progressText(item)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      {data && (
        <>
          <GroupTable
            title="按评审"
            rows={data.byReview}
            nameOf={(r) =>
              `${r.reviewCode ?? ''} ${r.title}${
                r.status ? `（${REVIEW_STATUS_META[r.status]?.label ?? r.status}）` : ''
              }`
            }
            onPick={(r) => setReviewId(r.reviewId)}
          />
          <GroupTable
            title="按项目批次"
            rows={data.byBatch}
            nameOf={(r) => r.batchName}
            onPick={(r) => {
              if (r.batchId) setBatchId(r.batchId);
            }}
          />
          <GroupTable
            title="按研发阶段"
            rows={data.byStage}
            nameOf={(r) => r.stageName}
            onPick={(r) => setStageCode(r.stageCode)}
          />
        </>
      )}
    </div>
  );
}
