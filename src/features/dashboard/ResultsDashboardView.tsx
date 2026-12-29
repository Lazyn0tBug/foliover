import { useEffect, useState } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { listProjectSets, listStages } from '../../api/catalog.ts';
import { getDashboardOverview, type DashboardOverview } from '../../api/dashboard.ts';
import { listReviews } from '../../api/reviews.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';
import { ACTIVITY_STATUS_META, REVIEW_STATUS_META } from '../../lib/labels.ts';
import { AnalysisPanel } from './AnalysisPanel.tsx';
import { errorMessage } from '../../lib/errors.ts';
import { PageHeader } from '../../components/ui/page-header.tsx';
import { FilterBar } from '../../components/ui/filter-bar.tsx';
import { Card, CardContent } from '../../components/ui/card.tsx';
import { Notice } from '../../components/Notice.tsx';
import { AdvisoryTag } from '../review-models/AdvisoryTag.tsx';

/**
 * 结果看板（规则统计）。只读，以整体视图为主：按项目集、环节、评审查看评审项的
 * 结果分布、再评次数与打分进度（只含人数）。不监察、不排名专家，不展示按专家统计的打分。
 * 结果分布与再评只算决定性评审；建议性评审不决定结局，另列已评与通过的项数。
 * 下方的 AI 分析按当前筛选范围生成。
 */

type Bucket = 'PASSED' | 'FAILED_RETRYABLE' | 'FAILED_FINAL' | 'IN_PROGRESS' | 'PENDING' | 'CLOSED';

const BUCKETS: Array<{ key: Bucket; label: string; color: string }> = [
  { key: 'PASSED', label: '通过', color: 'var(--color-success)' },
  { key: 'FAILED_RETRYABLE', label: '未通过可再评', color: 'var(--color-warning)' },
  { key: 'FAILED_FINAL', label: '未通过不可再评', color: 'var(--color-danger)' },
  { key: 'IN_PROGRESS', label: '进行中', color: 'var(--color-primary)' },
  { key: 'PENDING', label: '未开评', color: 'var(--color-text-tertiary)' },
  { key: 'CLOSED', label: '已关闭', color: 'var(--color-text-secondary)' },
];

type Overview = DashboardOverview;
type GroupStats = Overview['totals'];

function progressText(stats: Pick<GroupStats, 'scoringAssigned' | 'scoringSubmitted'>) {
  return stats.scoringAssigned > 0
    ? `已提交 ${stats.scoringSubmitted}/${stats.scoringAssigned} 人`
    : '—';
}

/** 建议性评审的评审项：已评与通过的项数；没有时为空。 */
function advisoryText(stats: Pick<GroupStats, 'advisory'>): string | null {
  const a = stats.advisory;
  return a.itemCount > 0
    ? `建议性 ${a.itemCount} 项：已评 ${a.reviewedCount}，通过 ${a.passedCount}`
    : null;
}

function GroupTable<T extends GroupStats>({
  title,
  rows,
  nameOf,
  onPick,
  defaultCollapsed = false,
}: {
  title: string;
  rows: T[];
  nameOf: (row: T) => string;
  onPick?: (row: T) => void;
  defaultCollapsed?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => setCollapsed(!collapsed)}
        className="w-full px-4 py-3 flex items-center justify-between border-b text-left"
        style={{ borderColor: 'var(--color-border)', backgroundColor: 'var(--color-surface-alt)' }}
      >
        <h2 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
          {title}
        </h2>
        <span className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
          {collapsed ? '展开' : '收起'}
        </span>
      </button>
      {!collapsed && (
        <>
          {rows.length === 0 ? (
            <p className="px-4 py-6 text-xs text-slate-500">没有符合条件的评审项。</p>
          ) : (
            <table className="w-full text-xs">
              <thead className="text-slate-500">
                <tr className="text-left">
                  <th className="px-4 py-2 font-medium">名称</th>
                  <th className="px-4 py-2 font-medium w-1/3">结果分布</th>
                  <th className="px-4 py-2 font-medium">决定性评审项 / 项目</th>
                  <th className="px-4 py-2 font-medium">再评</th>
                  <th className="px-4 py-2 font-medium">打分进度</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const parts = BUCKETS.filter((b) => row.distribution[b.key] > 0).map(
                    (b) => `${b.label} ${row.distribution[b.key]}`,
                  );
                  return (
                    <tr
                      key={nameOf(row)}
                      className="border-t align-top"
                      style={{ borderColor: 'var(--color-border)' }}
                    >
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
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-3">
                          <div
                            className="flex-1 h-1.5 rounded-full"
                            style={{ backgroundColor: 'var(--color-surface-alt)' }}
                          >
                            {row.itemCount > 0 &&
                              BUCKETS.map((b) =>
                                row.distribution[b.key] ? (
                                  <div
                                    key={b.key}
                                    style={{
                                      width: `${(row.distribution[b.key] / row.itemCount) * 100}%`,
                                      backgroundColor: b.color,
                                    }}
                                    className="h-full"
                                  />
                                ) : null,
                              )}
                          </div>
                          <span
                            className="text-[0.75rem] whitespace-nowrap"
                            style={{ color: 'var(--color-text-tertiary)' }}
                          >
                            {parts.length ? parts.join(' · ') : row.itemCount ? '暂无' : '—'}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">
                        {row.itemCount} / {row.projectCount}
                        {advisoryText(row) && (
                          <div className="text-[0.75rem] text-slate-500">{advisoryText(row)}</div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">
                        {row.retryCount > 0
                          ? `${row.retriedItemCount} 项共 ${row.retryCount} 次`
                          : '—'}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">{progressText(row)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}

export function ResultsDashboardView({ onNavigate }: { onNavigate: (route: string) => void }) {
  const [projectSetId, setProjectSetId] = useState('');
  const [stageCode, setStageCode] = useState('');
  const [reviewId, setReviewId] = useState('');
  const [projectSets, setProjectSets] = useState<Array<{ id: string; name: string }>>([]);
  const [stages, setStages] = useState<Array<{ stageCode: string; name: string }>>([]);
  const [reviews, setReviews] = useState<Array<{ id: string; reviewCode: string; title: string }>>(
    [],
  );
  const [filterError, setFilterError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [b, s, r] = await Promise.all([listProjectSets(), listStages(), listReviews()]);
        setProjectSets(b.projectSets);
        setStages(s.stages);
        setReviews(r.reviews);
      } catch (err) {
        setFilterError(errorMessage(err, '加载筛选项失败'));
      }
    })();
  }, []);

  // 三个筛选连续切换时只认最后一次请求，旧筛选的结果不会盖到新筛选上
  const overview = useLatestQuery<Overview | null>(
    (signal) => {
      return getDashboardOverview({ projectSetId, stageCode, reviewId }, { signal });
    },
    [projectSetId, stageCode, reviewId],
    { initial: null, errorText: '加载看板失败' },
  );
  const { data, loading, reload: load } = overview;
  const error = overview.error ?? filterError;

  const totals = data?.totals;
  return (
    <div className="space-y-4">
      <PageHeader
        title="结果看板"
        description="按项目集、环节、评审筛选查看评审结果分布与再评次数"
      />

      <FilterBar
        items={[
          {
            label: '项目集',
            value: projectSetId,
            onChange: setProjectSetId,
            options: projectSets.map((b) => ({ value: b.id, label: b.name })),
          },
          {
            label: '环节',
            value: stageCode,
            onChange: setStageCode,
            options: stages.map((s) => ({ value: s.stageCode, label: s.name })),
          },
          {
            label: '评审',
            value: reviewId,
            onChange: setReviewId,
            options: reviews.map((r) => ({ value: r.id, label: `${r.reviewCode} ${r.title}` })),
          },
        ]}
        count={null}
      >
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs transition-colors"
          style={{ borderColor: 'var(--color-border)', color: 'var(--color-text-secondary)' }}
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
            style={{ color: 'var(--color-text-secondary)' }}
          />
          刷新
        </button>
      </FilterBar>

      {error && <Notice>{error}</Notice>}

      {totals && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <Card>
            <CardContent className="pt-5">
              <div className="text-[0.75rem]" style={{ color: 'var(--color-text-tertiary)' }}>
                决定性评审项 / 项目
              </div>
              <div
                className="text-2xl font-bold tabular-nums mt-1"
                style={{ color: 'var(--color-text)' }}
              >
                {totals.itemCount} / {totals.projectCount}
              </div>
              {advisoryText(totals) && (
                <div
                  className="text-[0.75rem] mt-0.5"
                  style={{ color: 'var(--color-text-tertiary)' }}
                >
                  另有{advisoryText(totals)}
                </div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5">
              <div className="text-[0.75rem]" style={{ color: 'var(--color-text-tertiary)' }}>
                通过
              </div>
              <div
                className="text-2xl font-bold tabular-nums mt-1"
                style={{ color: 'var(--color-success)' }}
              >
                {totals.distribution.PASSED}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5">
              <div className="text-[0.75rem]" style={{ color: 'var(--color-text-tertiary)' }}>
                再评
              </div>
              <div
                className="text-2xl font-bold tabular-nums mt-1"
                style={{ color: 'var(--color-warning)' }}
              >
                {totals.retryCount}
              </div>
              <div
                className="text-[0.75rem] mt-0.5"
                style={{ color: 'var(--color-text-tertiary)' }}
              >
                涉及 {totals.retriedItemCount} 个评审项
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5">
              <div className="text-[0.75rem]" style={{ color: 'var(--color-text-tertiary)' }}>
                正在打分
              </div>
              <div
                className="text-2xl font-bold tabular-nums mt-1"
                style={{ color: 'var(--color-primary)' }}
              >
                {totals.scoringItemCount}
              </div>
              <div
                className="text-[0.75rem] mt-0.5"
                style={{ color: 'var(--color-text-tertiary)' }}
              >
                {progressText(totals)}
              </div>
            </CardContent>
          </Card>
          <Card className="col-span-2 lg:col-span-1">
            <CardContent className="pt-5">
              <div className="text-[0.75rem] mb-2" style={{ color: 'var(--color-text-tertiary)' }}>
                结果分布
              </div>
              <div
                className="flex h-2 rounded-full overflow-hidden"
                style={{ backgroundColor: 'var(--color-surface-alt)' }}
              >
                {BUCKETS.map((b) =>
                  totals.distribution[b.key] ? (
                    <div
                      key={b.key}
                      style={{
                        width: `${(totals.distribution[b.key] / totals.itemCount) * 100}%`,
                        backgroundColor: b.color,
                      }}
                      className="h-full"
                    />
                  ) : null,
                )}
              </div>
              <div
                className="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-[0.75rem]"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {BUCKETS.map((b) => (
                  <span key={b.key} className="inline-flex items-center gap-1">
                    <span
                      className="inline-block w-2 h-2 rounded-sm"
                      style={{ backgroundColor: b.color }}
                    />
                    {b.label} {totals.distribution[b.key]}
                  </span>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {data && (
        <AnalysisPanel
          scope={{
            type: 'OVERVIEW',
            projectSetId: projectSetId || undefined,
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
                <th className="px-4 py-2 font-medium">项目集</th>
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
                    <td className="px-4 py-2.5">{item.projectSetName ?? '未分批'}</td>
                    <td className={`px-4 py-2.5 ${meta?.tone ?? ''}`}>
                      {meta?.label ?? item.status}
                      {item.advisory && <AdvisoryTag className="ml-1.5" />}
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
            defaultCollapsed
          />
          <GroupTable
            title="按项目集"
            rows={data.byProjectSet}
            nameOf={(r) => r.projectSetName}
            onPick={(r) => {
              if (r.projectSetId) setProjectSetId(r.projectSetId);
            }}
            defaultCollapsed
          />
          <GroupTable
            title="按环节"
            rows={data.byStage}
            nameOf={(r) => r.stageName}
            onPick={(r) => setStageCode(r.stageCode)}
            defaultCollapsed
          />
        </>
      )}
    </div>
  );
}
