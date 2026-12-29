import { useEffect, useState } from 'react';
import { ListTree } from 'lucide-react';
import { listProjectSets, listReviewKinds } from '../../api/catalog.ts';
import { listReviews } from '../../api/reviews.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';
import { REVIEW_STATUS_META } from '../../lib/labels.ts';
import { errorMessage } from '../../lib/errors.ts';
import type { KindOption, ProjectSetOption, ReviewRow } from './review-types.ts';
import { type Feedback, FeedbackNotice } from '../../components/Notice.tsx';
import { PageHeader } from '../../components/ui/page-header.tsx';
import { FilterBar } from '../../components/ui/filter-bar.tsx';
import { TablePagination } from '../../components/ui/table-pagination.tsx';

/**
 * 评审列表（业务管理员）。一个评审任务对应一个评审：在项目集的任务树上增加评审任务时评审同时建立，
 * 参加的项目在任务上调整。
 */
export function ReviewsView({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [kinds, setKinds] = useState<KindOption[]>([]);
  const [projectSets, setProjectSets] = useState<ProjectSetOption[]>([]);
  const [kindFilter, setKindFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [projectSetFilter, setProjectSetFilter] = useState('');
  const [banner, setBanner] = useState<Feedback | null>(null);

  // 筛选连续切换时只认最后一次请求
  const list = useLatestQuery(
    async (signal) => {
      const data = await listReviews(
        { kindCode: kindFilter, status: statusFilter, projectSetId: projectSetFilter },
        { signal },
      );
      return data.reviews;
    },
    [kindFilter, statusFilter, projectSetFilter],
    { initial: [] as ReviewRow[], errorText: '加载评审失败' },
  );
  const { data: reviews, loading } = list;

  useEffect(() => {
    void Promise.all([listReviewKinds({ includeInactive: true }), listProjectSets()])
      .then(([k, b]) => {
        setKinds(k.kinds);
        setProjectSets(b.projectSets);
      })
      .catch((err) => setBanner({ type: 'err', text: errorMessage(err, '加载基础数据失败') }));
  }, []);

  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;
  const pagedReviews = reviews.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="space-y-4">
      <PageHeader
        title="评审"
        description="一个评审任务对应一个评审：在项目集的任务树上增加评审任务，评审就同时建立；参加的项目在任务上调整，评分模型在评审中设置。"
      />

      <FeedbackNotice feedback={banner} />

      <FilterBar
        items={[
          {
            label: '种类',
            value: kindFilter,
            onChange: setKindFilter,
            options: kinds.map((k) => ({ value: k.kindCode, label: k.name })),
          },
          {
            label: '状态',
            value: statusFilter,
            onChange: setStatusFilter,
            options: Object.entries(REVIEW_STATUS_META).map(([code, meta]) => ({
              value: code,
              label: meta.label,
            })),
          },
          {
            label: '项目集',
            value: projectSetFilter,
            onChange: setProjectSetFilter,
            options: projectSets.map((b) => ({ value: b.id, label: b.name })),
          },
        ]}
        count={reviews.length > 0 ? `共 ${reviews.length} 条` : null}
      >
        {projectSetFilter && (
          <button
            type="button"
            onClick={() => onNavigate(`/project-sets/${projectSetFilter}/tasks`)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium text-white transition-colors"
            style={{ backgroundColor: 'var(--color-primary)' }}
          >
            <ListTree className="w-3.5 h-3.5" />
            打开任务树
          </button>
        )}
      </FilterBar>

      <section className="card">
        {loading ? (
          <div className="p-8 flex flex-col items-center gap-2">
            <div className="skeleton w-16 h-4 rounded"></div>
            <div className="skeleton w-24 h-4 rounded"></div>
            <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
              正在加载评审...
            </div>
          </div>
        ) : list.error ? (
          <div className="p-8 text-center text-xs" style={{ color: 'var(--destructive)' }}>
            {list.error}
          </div>
        ) : reviews.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-title">没有符合条件的评审</div>
          </div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-[var(--color-surface-alt)]">
              <tr>
                <th className="text-left font-medium px-4 py-2.5">编码</th>
                <th className="text-left font-medium px-4 py-2.5">评审名称</th>
                <th className="text-left font-medium px-4 py-2.5">种类 / 阶段</th>
                <th className="text-left font-medium px-4 py-2.5">状态</th>
                <th className="text-left font-medium px-4 py-2.5">项目进度</th>
              </tr>
            </thead>
            <tbody>
              {pagedReviews.map((r) => {
                const meta = REVIEW_STATUS_META[r.status];
                const progress =
                  r.itemCount > 0
                    ? Math.round(((r.passedCount + r.failedCount) / r.itemCount) * 100)
                    : 0;
                return (
                  <tr
                    key={r.id}
                    onClick={() => onNavigate(`/reviews/${r.id}`)}
                    className="cursor-pointer hover:bg-[var(--accent)]"
                  >
                    <td
                      className="px-4 py-3 font-mono"
                      style={{ color: 'var(--color-text-tertiary)' }}
                    >
                      {r.reviewCode}
                    </td>
                    <td className="px-4 py-3 font-medium" style={{ color: 'var(--color-text)' }}>
                      {r.title}
                    </td>
                    <td className="px-4 py-3" style={{ color: 'var(--color-text-secondary)' }}>
                      {r.kindName} · {r.stageName}
                    </td>
                    <td
                      className="px-4 py-3"
                      style={{ color: meta?.tone ?? 'var(--color-text-secondary)' }}
                    >
                      {meta?.label ?? r.status}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div
                          className="flex-1 h-1.5 rounded-full"
                          style={{ backgroundColor: 'var(--color-surface-alt)' }}
                        >
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${progress}%`,
                              backgroundColor: 'var(--color-primary)',
                            }}
                          />
                        </div>
                        <span
                          className="text-[0.75rem] tabular-nums font-mono"
                          style={{ color: 'var(--color-text-tertiary)' }}
                        >
                          {r.passedCount + r.failedCount}/{r.itemCount}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {reviews.length > PAGE_SIZE && (
          <TablePagination
            page={page}
            pageSize={PAGE_SIZE}
            total={reviews.length}
            onPageChange={setPage}
          />
        )}
      </section>
    </div>
  );
}
