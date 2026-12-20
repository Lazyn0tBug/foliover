import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { listBatches, listReviewKinds } from '../../api/catalog.ts';
import { listProjects } from '../../api/projects.ts';
import { listReviews } from '../../api/reviews.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';
import { loadSelectableBaselines, type RubricBaselineOption } from '../../lib/rubric-options.ts';
import { REVIEW_STATUS_META } from '../../lib/labels.ts';
import { errorMessage } from '../../lib/errors.ts';
import type { KindOption, BatchOption, ProjectOption, ReviewRow } from './review-types.ts';
import { CreateReviewModal } from './CreateReviewModal.tsx';
import { type Feedback, FeedbackNotice } from '../../components/Notice.tsx';

/** 跨项目评审列表（业务管理员）。一个评审按研发阶段针对若干项目开展。 */
export function ReviewsView({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [kinds, setKinds] = useState<KindOption[]>([]);
  const [rubrics, setRubrics] = useState<RubricBaselineOption[]>([]);
  const [batches, setBatches] = useState<BatchOption[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [kindFilter, setKindFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [batchFilter, setBatchFilter] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [banner, setBanner] = useState<Feedback | null>(null);

  // 筛选连续切换时只认最后一次请求
  const list = useLatestQuery(
    async (signal) => {
      const data = await listReviews(
        { kindCode: kindFilter, status: statusFilter, batchId: batchFilter },
        { signal },
      );
      return data.reviews;
    },
    [kindFilter, statusFilter, batchFilter],
    { initial: [] as ReviewRow[], errorText: '加载评审失败' },
  );
  const { data: reviews, loading } = list;

  useEffect(() => {
    void Promise.all([
      listReviewKinds({ includeInactive: true }),
      loadSelectableBaselines(),
      listBatches(),
      listProjects(),
    ])
      .then(([k, r, b, p]) => {
        setKinds(k.kinds);
        setRubrics(r);
        setBatches(b.batches);
        setProjects(p);
      })
      .catch((err) => setBanner({ type: 'err', text: errorMessage(err, '加载基础数据失败') }));
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">评审</h1>
          <p className="text-xs text-slate-500 mt-1">
            一个评审针对某个研发阶段，可包含多个项目；评分模型（含再评规则）在评审中设置，可派生自往次评审。
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          新建评审
        </button>
      </div>

      <FeedbackNotice feedback={banner} />

      <div className="flex flex-wrap items-center gap-2">
        <select
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value)}
          className="rounded-md border border-slate-300 px-2 py-1.5 text-xs"
        >
          <option value="">全部种类</option>
          {kinds.map((k) => (
            <option key={k.kindCode} value={k.kindCode}>
              {k.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-md border border-slate-300 px-2 py-1.5 text-xs"
        >
          <option value="">全部状态</option>
          {Object.entries(REVIEW_STATUS_META).map(([code, meta]) => (
            <option key={code} value={code}>
              {meta.label}
            </option>
          ))}
        </select>
        <select
          value={batchFilter}
          onChange={(e) => setBatchFilter(e.target.value)}
          className="rounded-md border border-slate-300 px-2 py-1.5 text-xs"
        >
          <option value="">全部批次</option>
          {batches.map((b) => (
            <option key={b.id} value={b.id}>
              含「{b.name}」的项目
            </option>
          ))}
        </select>
      </div>

      <section className="card overflow-x-auto">
        {loading ? (
          <div className="p-8 flex flex-col items-center gap-2">
            <div className="skeleton w-16 h-4 rounded"></div>
            <div className="skeleton w-24 h-4 rounded"></div>
            <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
              正在加载评审...
            </div>
          </div>
        ) : list.error ? (
          <div className="p-8 text-center text-xs text-red-700">{list.error}</div>
        ) : reviews.length === 0 ? (
          <div className="p-8 flex flex-col items-center gap-2">
            <div className="skeleton w-16 h-4 rounded"></div>
            <div className="skeleton w-24 h-4 rounded"></div>
            <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
              没有符合条件的评审
            </div>
          </div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left font-medium px-4 py-2">编码</th>
                <th className="text-left font-medium px-3 py-2">评审名称</th>
                <th className="text-left font-medium px-3 py-2">种类 / 阶段</th>
                <th className="text-left font-medium px-3 py-2">状态</th>
                <th className="text-left font-medium px-3 py-2">项目进度</th>
              </tr>
            </thead>
            <tbody>
              {reviews.map((r) => {
                const meta = REVIEW_STATUS_META[r.status];
                return (
                  <tr
                    key={r.id}
                    onClick={() => onNavigate(`/reviews/${r.id}`)}
                    className="cursor-pointer hover:bg-slate-50"
                  >
                    <td className="px-4 py-2 font-mono text-slate-500">{r.reviewCode}</td>
                    <td className="px-3 py-2 text-slate-900 font-medium">{r.title}</td>
                    <td className="px-3 py-2 text-slate-600">
                      {r.kindName} · {r.stageName}
                    </td>
                    <td className={`px-3 py-2 ${meta?.tone ?? ''}`}>{meta?.label ?? r.status}</td>
                    <td className="px-3 py-2 text-slate-600 tabular-nums">
                      共 {r.itemCount} · 通过 {r.passedCount} · 未通过 {r.failedCount} · 进行中{' '}
                      {r.inProgressCount}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {showCreate && (
        <CreateReviewModal
          kinds={kinds}
          rubrics={rubrics}
          projects={projects}
          batches={batches}
          onClose={() => setShowCreate(false)}
          onCreated={(id) => {
            setShowCreate(false);
            onNavigate(`/reviews/${id}`);
          }}
        />
      )}
    </div>
  );
}
