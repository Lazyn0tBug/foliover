import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, RefreshCw, Sparkles } from 'lucide-react';
import { listAchievements, listCapabilities } from '../../api/capabilities.ts';
import { listProjectSets, listStages } from '../../api/catalog.ts';
import { getDashboardOverview, type DashboardOverview } from '../../api/dashboard.ts';
import { listReviews } from '../../api/reviews.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';
import { ACTIVITY_STATUS_META, REVIEW_STATUS_META } from '../../lib/labels.ts';
import { AnalysisPanel } from './AnalysisPanel.tsx';
import {
  BUCKETS,
  DecisionGroupTable,
  advisoryText,
  passRateText,
  progressText,
} from './DecisionGroupTable.tsx';
import { errorMessage } from '../../lib/errors.ts';
import { BusinessAuditFeedPanel } from '../../components/BusinessAuditFeedPanel.tsx';
import { FilterBar } from '../../components/ui/filter-bar.tsx';
import { Notice } from '../../components/Notice.tsx';
import { StatusBadge } from '../../components/StatusBadge.tsx';
import { AdvisoryTag } from '../review-models/AdvisoryTag.tsx';

/**
 * 研发决策支持中心（DOC-10 §5.5）：
 * 顶部紧凑可展开风险条 + 核心质量指标 + 项目集质量对比 + 环节完成质量 + 结构化三栏 AI 决策简报 + 节制的能力资产摘要。
 */
export function ResultsDashboardView({ onNavigate }: { onNavigate: (route: string) => void }) {
  const [projectSetId, setProjectSetId] = useState('');
  const [stageCode, setStageCode] = useState('');
  const [reviewId, setReviewId] = useState('');
  const [riskExpanded, setRiskExpanded] = useState(false);
  const [projectSets, setProjectSets] = useState<Array<{ id: string; name: string }>>([]);
  const [stages, setStages] = useState<Array<{ stageCode: string; name: string }>>([]);
  const [reviews, setReviews] = useState<Array<{ id: string; reviewCode: string; title: string }>>(
    [],
  );
  const [assetCounts, setAssetCounts] = useState<{ caps: number; achs: number } | null>(null);
  const [filterError, setFilterError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [b, s, r] = await Promise.all([listProjectSets(), listStages(), listReviews()]);
        if (!active) return;
        setProjectSets(b.projectSets);
        setStages(s.stages);
        setReviews(r.reviews);
      } catch (err) {
        if (active) setFilterError(errorMessage(err, '加载筛选项失败'));
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      listCapabilities(projectSetId ? { projectSetId } : undefined).catch(() => null),
      listAchievements(projectSetId ? { projectSetId } : undefined).catch(() => null),
    ]).then(([caps, achs]) => {
      if (!active || (!caps && !achs)) return;
      setAssetCounts({
        caps: caps?.capabilities.length ?? 0,
        achs: achs?.achievements.length ?? 0,
      });
    });
    return () => {
      active = false;
    };
  }, [projectSetId]);

  const overview = useLatestQuery<DashboardOverview | null>(
    (signal) => getDashboardOverview({ projectSetId, stageCode, reviewId }, { signal }),
    [projectSetId, stageCode, reviewId],
    { initial: null, errorText: '加载决策中心失败' },
  );
  const { data, loading, reload: load } = overview;
  const error = overview.error ?? filterError;
  const totals = data?.totals;

  const riskyReviews = useMemo(() => {
    if (!data) return [];
    return data.byReview.filter(
      (r) =>
        r.distribution.FAILED_FINAL > 0 || r.distribution.FAILED_RETRYABLE > 0 || r.retryCount > 0,
    );
  }, [data]);

  const riskCount =
    (totals?.distribution.FAILED_FINAL ?? 0) + (totals?.distribution.FAILED_RETRYABLE ?? 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-slate-900">研发决策支持中心</h1>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 hover:bg-slate-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          刷新
        </button>
      </div>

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
      />

      {error && <Notice>{error}</Notice>}

      {data && (riskCount > 0 || riskyReviews.length > 0) && (
        <section className="bg-amber-50/70 border border-amber-200/90 rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setRiskExpanded((v) => !v)}
            className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left text-xs"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span className="font-semibold text-amber-900">质量与风险提醒</span>
              <span className="text-amber-800 truncate">
                {totals?.distribution.FAILED_FINAL
                  ? `次数用尽 ${totals.distribution.FAILED_FINAL} 项`
                  : ''}
                {totals?.distribution.FAILED_FINAL && totals?.distribution.FAILED_RETRYABLE
                  ? ' · '
                  : ''}
                {totals?.distribution.FAILED_RETRYABLE
                  ? `待复评 ${totals.distribution.FAILED_RETRYABLE} 项`
                  : ''}
                {totals?.retryCount ? ` · 累计再评 ${totals.retryCount} 次` : ''}
              </span>
            </div>
            <span className="text-amber-700 font-medium shrink-0">
              {riskExpanded ? '收起' : `查看 ${riskyReviews.length} 项`}
            </span>
          </button>
          {riskExpanded && riskyReviews.length > 0 && (
            <div className="border-t border-amber-200/70 bg-white divide-y divide-slate-100">
              {riskyReviews.map((r) => (
                <div
                  key={r.reviewId}
                  className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => setReviewId(r.reviewId)}
                      className="font-medium text-slate-900 hover:text-blue-700 text-left"
                    >
                      {r.reviewCode} {r.title}
                    </button>
                    <span className="ml-2 text-slate-500">
                      通过率 {passRateText(r)}
                      {r.distribution.FAILED_FINAL > 0
                        ? ` · 次数用尽 ${r.distribution.FAILED_FINAL}`
                        : ''}
                      {r.distribution.FAILED_RETRYABLE > 0
                        ? ` · 待复评 ${r.distribution.FAILED_RETRYABLE}`
                        : ''}
                    </span>
                  </div>
                  <StatusBadge tone={r.distribution.FAILED_FINAL > 0 ? 'danger' : 'warn'}>
                    {r.distribution.FAILED_FINAL > 0 ? '高风险' : '需复评'}
                  </StatusBadge>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {totals && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <div className="text-xs text-slate-500">整体通过率</div>
              <div className="text-2xl font-bold tabular-nums text-emerald-700 mt-1">
                {passRateText(totals)}
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                已通过 {totals.distribution.PASSED} / {totals.itemCount} 项
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">覆盖项目与评审项</div>
              <div className="text-2xl font-bold tabular-nums text-slate-900 mt-1">
                {totals.projectCount}
                <span className="text-xs font-normal text-slate-400 ml-1">
                  项目 · {totals.itemCount} 项
                </span>
              </div>
              {advisoryText(totals) && (
                <div className="text-[11px] text-slate-400 mt-0.5">另有{advisoryText(totals)}</div>
              )}
            </div>
            <div>
              <div className="text-xs text-slate-500">再评频次</div>
              <div className="text-2xl font-bold tabular-nums text-amber-600 mt-1">
                {totals.retryCount}
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                涉及 {totals.retriedItemCount} 个评审项
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">评审中</div>
              <div className="text-2xl font-bold tabular-nums text-blue-600 mt-1">
                {totals.scoringItemCount}
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                打分提交 {progressText(totals)}
              </div>
            </div>
          </div>

          <div className="space-y-1.5 pt-1 border-t border-slate-100">
            <div className="flex h-2 rounded-full overflow-hidden bg-slate-100">
              {totals.itemCount > 0 &&
                BUCKETS.map((b) =>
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
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
              {BUCKETS.map((b) => (
                <span key={b.key} className="inline-flex items-center gap-1.5 tabular-nums">
                  <span
                    className="inline-block w-2 h-2 rounded-sm"
                    style={{ backgroundColor: b.color }}
                  />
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
            projectSetId: projectSetId || undefined,
            stageCode: stageCode || undefined,
            reviewId: reviewId || undefined,
          }}
        />
      )}

      {data && data.items && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">本次评审各项目进度</h2>
            <button
              type="button"
              onClick={() => setReviewId('')}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> 全部评审
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50/80 text-slate-500">
                <tr className="text-left">
                  <th className="px-5 py-2 font-medium">项目</th>
                  <th className="px-4 py-2 font-medium">项目集</th>
                  <th className="px-4 py-2 font-medium">状态</th>
                  <th className="px-4 py-2 font-medium">轮次</th>
                  <th className="px-4 py-2 font-medium">打分进度</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map((item) => {
                  const meta = ACTIVITY_STATUS_META[item.status];
                  return (
                    <tr key={item.activityId} className="hover:bg-slate-50/60">
                      <td className="px-5 py-2.5">
                        <button
                          type="button"
                          onClick={() => onNavigate(`/dashboard/projects/${item.projectId}`)}
                          className="text-blue-700 hover:underline text-left font-medium"
                        >
                          <span className="font-mono text-slate-400 mr-1.5">
                            {item.projectCode}
                          </span>
                          {item.projectName}
                        </button>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {item.projectSetName ?? '未分批'}
                      </td>
                      <td className={`px-4 py-2.5 ${meta?.tone ?? ''}`}>
                        {meta?.label ?? item.status}
                        {item.advisory && <AdvisoryTag className="ml-1.5" />}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-slate-600">
                        {item.roundCount > 0 ? `第 ${item.roundCount} 轮` : '—'}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-slate-600">
                        {progressText(item)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {data && (
        <div className="space-y-4">
          <DecisionGroupTable
            title="项目集质量对比"
            rows={data.byProjectSet}
            nameOf={(r) => r.projectSetName}
            onPick={(r) => {
              if (r.projectSetId) setProjectSetId(r.projectSetId);
            }}
          />
          <DecisionGroupTable
            title="各环节完成质量"
            rows={data.byStage}
            nameOf={(r) => r.stageName}
            onPick={(r) => setStageCode(r.stageCode)}
          />
          <DecisionGroupTable
            title="按评审明细"
            rows={data.byReview}
            nameOf={(r) =>
              `${r.reviewCode ?? ''} ${r.title}${
                r.status ? `（${REVIEW_STATUS_META[r.status]?.label ?? r.status}）` : ''
              }`
            }
            onPick={(r) => setReviewId(r.reviewId)}
            defaultCollapsed
          />
        </div>
      )}

      {assetCounts && (
        <section className="bg-white border border-teal-200/80 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-slate-700">
            <Sparkles className="w-4 h-4 text-teal-600 shrink-0" />
            <span>
              能力与资产沉淀：已入库能力{' '}
              <strong className="font-mono text-slate-900">{assetCounts.caps}</strong> 项 · 成果{' '}
              <strong className="font-mono text-slate-900">{assetCounts.achs}</strong> 项
            </span>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('/capabilities')}
              className="text-teal-700 hover:underline font-medium"
            >
              能力目录
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/achievements')}
              className="text-teal-700 hover:underline font-medium"
            >
              成果目录
            </button>
          </div>
        </section>
      )}
      <BusinessAuditFeedPanel
        scope={projectSetId ? 'project_set' : 'global'}
        projectSetId={projectSetId || undefined}
        title={projectSetId ? '本项目集业务进展日志' : '全局业务进展日志'}
        onNavigate={onNavigate}
      />
    </div>
  );
}
