import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Ban, Info, Lock, Plus, Save, Trash2, X } from 'lucide-react';
import type { MaterialRef } from '../../../packages/domain/src/skeleton/types.ts';
import { apiFetch } from '../../lib/api.ts';
import { useUnsavedGuard } from '../../lib/unsaved.ts';
import {
  loadSelectableRubricVersions,
  rubricVersionLabel,
  type RubricVersionOption,
} from '../../lib/rubric-options.ts';
import { DispatchDesk } from './DispatchDesk.tsx';
import { ReviewRubricPanel } from './ReviewRubricPanel.tsx';
import {
  ACTIVITY_STATUS_META,
  EXECUTION_LIFECYCLE_META,
  REVIEW_STATUS_META,
} from '../../lib/labels.ts';
import { errorMessage } from '../../../packages/domain/src/common/errors.ts';

interface KindOption {
  kindCode: string;
  name: string;
  stageCode: string;
  allowLateJoin: boolean;
  isActive: boolean;
}

interface BatchOption {
  id: string;
  name: string;
}

interface ReviewRow {
  id: string;
  reviewCode: string;
  title: string;
  kindCode: string;
  kindName: string;
  stageName: string;
  status: string;
  itemCount: number;
  passedCount: number;
  failedCount: number;
  inProgressCount: number;
  createdAt: string;
}

interface ReviewDetail {
  review: ReviewRow & {
    rubricId: string | null;
    derivedFromReviewId: string | null;
    materials: MaterialRef[];
  };
  derivedFrom: { id: string; reviewCode: string; title: string } | null;
  kind: { kindCode: string; name: string; allowLateJoin: boolean };
  stageName: string | null;
  rubricMeta: {
    id: string;
    name: string;
    version: number;
    completed: boolean;
    owned: boolean;
    confirmed: boolean;
  } | null;
  items: Array<{
    activity: { id: string; title: string; status: string; materials?: MaterialRef[] };
    project: { id: string; projectCode: string; name: string; batchName: string | null };
    executionCount: number;
    started: boolean;
    assignees: Array<{ userId: string; displayName: string }>;
    needsDispatch: boolean;
    currentExecution: {
      id: string;
      depth: number;
      lifecycleStatus: string;
      outcome: string | null;
      finalScore: number | null;
    } | null;
  }>;
  dispatch: {
    params: { expertsPerProject: number; maxProjectsPerExpert: number | null } | null;
    taskCount: number;
    needsDispatchCount: number;
  };
}

function Banner({ banner }: { banner: { type: 'ok' | 'err'; text: string } | null }) {
  if (!banner) return null;
  return (
    <div
      className={`p-3 rounded-lg border text-xs ${
        banner.type === 'ok'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
          : 'border-red-200 bg-red-50 text-red-700'
      }`}
    >
      {banner.text}
    </div>
  );
}

/** 按批次筛选、勾选项目。批次只是项目的一个属性，这里只是筛选。 */
function ProjectPicker({
  projects,
  batches,
  selected,
  locked,
  onChange,
}: {
  projects: any[];
  batches: BatchOption[];
  selected: Set<string>;
  locked: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const [batchName, setBatchName] = useState('');
  const shown = batchName ? projects.filter((p) => p.batchName === batchName) : projects;
  const toggle = (id: string) => {
    if (locked.has(id)) return;
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  };
  const selectShown = () => onChange(new Set([...selected, ...shown.map((p) => p.id)]));
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <select
          value={batchName}
          onChange={(e) => setBatchName(e.target.value)}
          className="rounded-md border border-slate-300 px-2 py-1 text-xs"
        >
          <option value="">全部批次</option>
          {batches.map((b) => (
            <option key={b.id} value={b.name}>
              {b.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={selectShown}
          className="px-2.5 py-1 rounded-md border border-slate-300 text-[11px] text-slate-700 hover:bg-slate-50"
        >
          全选当前列表
        </button>
        <span className="text-[11px] text-slate-500">已选 {selected.size} 个项目</span>
      </div>
      <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-md divide-y divide-slate-100">
        {shown.length === 0 ? (
          <div className="p-3 text-[11px] text-slate-400">没有符合条件的项目</div>
        ) : (
          shown.map((p) => (
            <label
              key={p.id}
              className={`flex items-center gap-2 px-3 py-1.5 text-xs ${
                locked.has(p.id) ? 'text-slate-400' : 'cursor-pointer hover:bg-slate-50'
              }`}
            >
              <input
                type="checkbox"
                checked={selected.has(p.id)}
                disabled={locked.has(p.id)}
                onChange={() => toggle(p.id)}
              />
              <span className="font-mono text-slate-500">{p.projectCode}</span>
              <span className="text-slate-800">{p.name}</span>
              {p.batchName && <span className="text-slate-400">· {p.batchName}</span>}
              {locked.has(p.id) && <Lock className="w-3 h-3" />}
            </label>
          ))
        )}
      </div>
    </div>
  );
}

function CreateReviewModal({
  kinds,
  rubrics,
  projects,
  batches,
  onClose,
  onCreated,
}: {
  kinds: KindOption[];
  rubrics: RubricVersionOption[];
  projects: any[];
  batches: BatchOption[];
  onClose: () => void;
  onCreated: (reviewId: string) => void;
}) {
  const activeKinds = kinds.filter((k) => k.isActive);
  const [title, setTitle] = useState('');
  const [kindCode, setKindCode] = useState(activeKinds[0]?.kindCode ?? '');
  // v7.4：评分模型须明确选择来源，不设默认
  const [source, setSource] = useState<'' | 'derive' | 'version' | 'later'>('');
  const [derivedId, setDerivedId] = useState('');
  const [rubricId, setRubricId] = useState('');
  const [pastReviews, setPastReviews] = useState<ReviewRow[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ reviews: ReviewRow[] }>('/reviews')
      .then((d) => setPastReviews((d.reviews ?? []).filter((r) => r.status !== 'PLANNING')))
      .catch(() => setPastReviews([]));
  }, []);

  // 可派生的往次评审：已开评（所用版本已完成），同种类在前，再按新建时间从新到旧
  const deriveOptions = useMemo(
    () =>
      [...pastReviews].sort(
        (a, b) =>
          Number(b.kindCode === kindCode) - Number(a.kindCode === kindCode) ||
          b.createdAt.localeCompare(a.createdAt),
      ),
    [pastReviews, kindCode],
  );

  const sourceReady =
    source === 'later' ||
    (source === 'derive' && !!derivedId) ||
    (source === 'version' && !!rubricId);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceReady) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<ReviewDetail>('/reviews', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          kindCode,
          ...(source === 'derive' ? { derivedFromReviewId: derivedId } : {}),
          ...(source === 'version' ? { rubricId } : {}),
          projectIds: [...selected],
        }),
      });
      onCreated(res.review.id);
    } catch (err) {
      setError(errorMessage(err, '新建评审失败'));
    } finally {
      setBusy(false);
    }
  };

  const radio = (value: typeof source, label: string) => (
    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
      <input
        type="radio"
        name="rubric-source"
        checked={source === value}
        onChange={() => setSource(value)}
      />
      {label}
    </label>
  );

  return (
    <div className="fixed inset-0 z-40 bg-slate-900/40 flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="bg-white rounded-xl shadow-xl w-full max-w-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">新建评审</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">评审名称</label>
            <input
              required
              maxLength={100}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="如 26 年第一批立项评审"
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">评审种类</label>
            <select
              required
              value={kindCode}
              onChange={(e) => setKindCode(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs"
            >
              {activeKinds.map((k) => (
                <option key={k.kindCode} value={k.kindCode}>
                  {k.name}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2 space-y-2">
            <div className="text-[11px] font-medium text-slate-600">
              评分模型（含再评规则；须选择一项，创建后可在评审里修改或从 Excel 导入）
            </div>
            <div className="flex flex-wrap gap-4">
              {radio('derive', '派生自往次评审')}
              {radio('version', '选用一个完成的版本')}
              {radio('later', '暂不选，稍后导入或选用')}
            </div>
            {source === 'derive' && (
              <select
                value={derivedId}
                onChange={(e) => setDerivedId(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs"
              >
                <option value="">请选择往次评审（只列已开评的，同种类在前）</option>
                {deriveOptions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.reviewCode} {r.title}（{r.kindName}）
                  </option>
                ))}
              </select>
            )}
            {source === 'derive' && deriveOptions.length === 0 && (
              <div className="text-[11px] text-amber-700">还没有已开评的评审可以派生。</div>
            )}
            {source === 'version' && (
              <select
                value={rubricId}
                onChange={(e) => setRubricId(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs"
              >
                <option value="">请选择一个完成的版本</option>
                {rubrics.map((r) => (
                  <option key={r.id} value={r.id}>
                    {rubricVersionLabel(r)}
                  </option>
                ))}
              </select>
            )}
            {source === 'later' && (
              <div className="text-[11px] text-slate-500">
                评审先不带评分模型；开评前须在评审里导入或选用并确认。
              </div>
            )}
          </div>
        </div>
        <div>
          <div className="text-[11px] font-medium text-slate-600 mb-1">参评项目（可稍后再加）</div>
          <ProjectPicker
            projects={projects}
            batches={batches}
            selected={selected}
            locked={new Set()}
            onChange={setSelected}
          />
        </div>
        {error && <div className="text-xs text-red-600">{error}</div>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={busy || !kindCode || !sourceReady}
            className="px-4 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {busy ? '创建中...' : '创建评审'}
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * 材料清单：线下材料也要登记在清单里；只有线上材料填链接。
 * 线上材料的存储与预览保留在设计中，暂不实现。
 */
function MaterialListEditor({
  materials,
  disabled,
  onChange,
}: {
  materials: MaterialRef[];
  disabled: boolean;
  onChange: (next: MaterialRef[]) => void;
}) {
  const patch = (idx: number, p: Partial<MaterialRef>) =>
    onChange(materials.map((m, i) => (i === idx ? { ...m, ...p } : m)));
  return (
    <div className="space-y-2">
      {materials.length === 0 && (
        <div className="text-[11px] text-slate-400">还没有登记通用材料</div>
      )}
      {materials.map((m, idx) => (
        <div key={m.id} className="flex flex-wrap items-center gap-2 text-xs">
          <input
            disabled={disabled}
            value={m.title}
            onChange={(e) => patch(idx, { title: e.target.value })}
            placeholder="材料名称"
            className="flex-1 min-w-40 rounded-md border border-slate-300 px-2 py-1"
          />
          <input
            disabled={disabled}
            value={m.versionTag ?? ''}
            onChange={(e) => patch(idx, { versionTag: e.target.value })}
            placeholder="版本"
            className="w-20 rounded-md border border-slate-300 px-2 py-1 font-mono"
          />
          <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
            <input
              type="checkbox"
              disabled={disabled}
              checked={m.isOnline}
              onChange={(e) => patch(idx, { isOnline: e.target.checked })}
            />
            线上
          </label>
          {m.isOnline ? (
            <input
              disabled={disabled}
              value={m.onlineUrl ?? ''}
              onChange={(e) => patch(idx, { onlineUrl: e.target.value })}
              placeholder="线上地址 https://..."
              className="flex-1 min-w-48 rounded-md border border-slate-300 px-2 py-1 font-mono"
            />
          ) : (
            <input
              disabled={disabled}
              value={m.description ?? ''}
              onChange={(e) => patch(idx, { description: e.target.value })}
              placeholder="线下获取方式（如会议现场分发）"
              className="flex-1 min-w-48 rounded-md border border-slate-300 px-2 py-1"
            />
          )}
          {!disabled && (
            <button
              type="button"
              onClick={() => onChange(materials.filter((_, i) => i !== idx))}
              className="p-1 text-slate-400 hover:text-red-600"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      ))}
      {!disabled && (
        <button
          type="button"
          onClick={() =>
            onChange([
              ...materials,
              { id: `mat_${Date.now()}`, title: '', versionTag: 'v1.0', isOnline: false },
            ])
          }
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 text-[11px] text-slate-700 hover:bg-slate-50"
        >
          <Plus className="w-3 h-3" /> 添加材料
        </button>
      )}
    </div>
  );
}

const cleanMaterials = (materials: MaterialRef[]): MaterialRef[] =>
  materials
    .filter((m) => m.title.trim())
    .map((m) => ({
      ...m,
      title: m.title.trim(),
      onlineUrl: m.isOnline ? m.onlineUrl?.trim() || undefined : undefined,
    }));

/** v6：跨项目评审列表（业务管理员）。一个评审按研发阶段针对若干项目开展。 */
export function ReviewsView({
  onNavigate,
}: {
  currentUser: any;
  onNavigate: (path: string) => void;
}) {
  const [reviews, setReviews] = useState<ReviewRow[]>([]);
  const [kinds, setKinds] = useState<KindOption[]>([]);
  const [rubrics, setRubrics] = useState<RubricVersionOption[]>([]);
  const [batches, setBatches] = useState<BatchOption[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [kindFilter, setKindFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [batchFilter, setBatchFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadList = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (kindFilter) qs.set('kindCode', kindFilter);
      if (statusFilter) qs.set('status', statusFilter);
      if (batchFilter) qs.set('batchId', batchFilter);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const data = await apiFetch<{ reviews: ReviewRow[] }>(`/reviews${suffix}`);
      setReviews(data.reviews ?? []);
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '加载评审失败') });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadList();
  }, [kindFilter, statusFilter, batchFilter]);

  useEffect(() => {
    void Promise.all([
      apiFetch<{ kinds: KindOption[] }>('/review-kinds?includeInactive=true'),
      loadSelectableRubricVersions(),
      apiFetch<{ batches: BatchOption[] }>('/batches'),
      apiFetch<any[]>('/projects'),
    ])
      .then(([k, r, b, p]) => {
        setKinds(k.kinds ?? []);
        setRubrics(r);
        setBatches(b.batches ?? []);
        setProjects(Array.isArray(p) ? p : []);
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

      <Banner banner={banner} />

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

      <section className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">正在加载评审...</div>
        ) : reviews.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">没有符合条件的评审</div>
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
            <tbody className="divide-y divide-slate-100">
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

/** 评审详情：评审项（每个项目一项）、加减项目、改名称与规则、关闭评审。 */
export function ReviewDetailView({
  reviewId,
  onNavigate,
}: {
  reviewId: string;
  currentUser: any;
  onNavigate: (path: string) => void;
}) {
  const [detail, setDetail] = useState<ReviewDetail | null>(null);
  const [batches, setBatches] = useState<BatchOption[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [title, setTitle] = useState('');
  const [materials, setMaterials] = useState<MaterialRef[]>([]);
  const [discarded, setDiscarded] = useState(false);
  const [editingProjects, setEditingProjects] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const apply = (d: ReviewDetail) => {
    setDetail(d);
    setTitle(d.review.title);
    setMaterials(d.review.materials ?? []);
    setSelected(new Set(d.items.map((i) => i.project.id)));
  };

  const load = async () => {
    try {
      apply(await apiFetch<ReviewDetail>(`/reviews/${reviewId}`));
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '加载评审失败') });
    }
  };

  useEffect(() => {
    void load();
    void Promise.all([
      apiFetch<{ batches: BatchOption[] }>('/batches'),
      apiFetch<any[]>('/projects'),
    ]).then(([b, p]) => {
      setBatches(b.batches ?? []);
      setProjects(Array.isArray(p) ? p : []);
    });
  }, [reviewId]);

  const startedProjects = useMemo(
    () => new Set((detail?.items ?? []).filter((i) => i.started).map((i) => i.project.id)),
    [detail],
  );

  // 评审信息（名称与通用材料）未保存的修改
  const infoDirty =
    !!detail &&
    !discarded &&
    (title !== detail.review.title ||
      JSON.stringify(cleanMaterials(materials)) !==
        JSON.stringify(cleanMaterials(detail.review.materials ?? [])));
  useUnsavedGuard(infoDirty);

  if (!detail) {
    return (
      <div className="space-y-4">
        <Banner banner={banner} />
        <div className="p-8 text-center text-xs text-slate-400">正在加载评审...</div>
      </div>
    );
  }

  const { review, kind } = detail;
  const closed = review.status === 'CLOSED';
  const planning = review.status === 'PLANNING';
  const canAddProjects = !closed && (planning || kind.allowLateJoin);
  const statusMeta = REVIEW_STATUS_META[review.status];

  const run = async (
    fn: () => Promise<ReviewDetail | void>,
    okText: string | (() => string),
    failText: string,
  ) => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fn();
      if (res) apply(res);
      else await load();
      setBanner({ type: 'ok', text: typeof okText === 'function' ? okText() : okText });
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, failText) });
    } finally {
      setBusy(false);
    }
  };

  const saveInfo = () =>
    run(
      () =>
        apiFetch<ReviewDetail>(`/reviews/${reviewId}`, {
          method: 'PATCH',
          body: JSON.stringify({ title: title.trim(), materials: cleanMaterials(materials) }),
        }),
      '评审信息已保存。',
      '保存评审失败',
    );

  const saveProjects = () => {
    let added = 0;
    return run(
      async () => {
        const res = await apiFetch<ReviewDetail & { added: number; removed: number }>(
          `/reviews/${reviewId}/projects`,
          { method: 'PUT', body: JSON.stringify({ projectIds: [...selected] }) },
        );
        setEditingProjects(false);
        added = res.added;
        return res;
      },
      () =>
        added > 0
          ? `参评项目已更新。新加入的 ${added} 个项目还没有专家，请在下方「任务与分派」生成预案并确认。`
          : '参评项目已更新。',
      '调整项目失败',
    );
  };

  /** v7.4：废弃未开评的评审，即删除评审及其评审项、任务与自己产生的未完成版本，只留审计。 */
  const discardReview = async () => {
    if (
      !window.confirm(
        `确认废弃评审「${review.title}」？评审、评审项、分派任务与本评审修改中的评分模型版本都会被删除，不能恢复。`,
      )
    ) {
      return;
    }
    const reason = window.prompt('请填写废弃原因（记入审计）')?.trim();
    if (!reason) return;
    setBusy(true);
    setBanner(null);
    try {
      await apiFetch(`/reviews/${reviewId}/discard`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      setDiscarded(true);
      setTimeout(() => onNavigate('/reviews'), 0);
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '废弃评审失败') });
      setBusy(false);
    }
  };

  const closeReview = () => {
    if (!window.confirm(`确认关闭评审「${review.title}」？关闭后不能再调整。`)) return;
    void run(
      () => apiFetch<ReviewDetail>(`/reviews/${reviewId}/close`, { method: 'POST' }),
      '评审已关闭。',
      '关闭评审失败',
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={() => onNavigate('/reviews')}
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回评审列表
          </button>
          <h1 className="text-xl font-semibold text-slate-900">{review.title}</h1>
          <p className="text-xs text-slate-500 mt-1">
            <span className="font-mono">{review.reviewCode}</span> · {kind.name} ·{' '}
            {detail.stageName ?? review.stageName} ·{' '}
            <span className={statusMeta?.tone}>{statusMeta?.label ?? review.status}</span>
            {detail.derivedFrom && (
              <>
                {' '}
                · 派生自{' '}
                <button
                  type="button"
                  onClick={() => onNavigate(`/reviews/${detail.derivedFrom!.id}`)}
                  className="text-blue-700 hover:underline"
                >
                  <span className="font-mono">{detail.derivedFrom.reviewCode}</span>{' '}
                  {detail.derivedFrom.title}
                </button>
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {planning && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void discardReview()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-red-200 text-xs text-red-700 hover:bg-red-50 disabled:opacity-60"
            >
              <Ban className="w-3.5 h-3.5" />
              废弃评审
            </button>
          )}
          {!closed && (
            <button
              type="button"
              disabled={busy}
              onClick={closeReview}
              className="px-4 py-2 rounded-lg border border-slate-300 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              关闭评审
            </button>
          )}
        </div>
      </div>

      <Banner banner={banner} />

      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">评审信息</h2>
        {!planning && !closed && (
          <div className="flex items-start gap-2 text-[11px] text-slate-600">
            <Info className="w-3.5 h-3.5 mt-0.5 text-blue-600 shrink-0" />
            评审已开评，评分模型（含再评规则）保持不变；名称与通用材料仍可修改。
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">评审名称</label>
            <input
              disabled={closed}
              maxLength={100}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>
        </div>
        <div>
          <div className="text-[11px] font-medium text-slate-600 mb-1">
            通用材料（各项目共用；线下材料也登记在此，线上预览暂不提供）
          </div>
          <MaterialListEditor materials={materials} disabled={closed} onChange={setMaterials} />
        </div>
        {!closed && (
          <button
            type="button"
            disabled={busy}
            onClick={saveInfo}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            保存
          </button>
        )}
      </section>

      <ReviewRubricPanel
        reviewId={reviewId}
        planning={planning}
        closed={closed}
        onChanged={() => void load()}
      />

      <section className="bg-white border border-slate-200 rounded-lg">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
          <h2 className="text-sm font-semibold text-slate-900">
            参评项目（{detail.items.length}）
          </h2>
          {!closed && !editingProjects && (
            <button
              type="button"
              onClick={() => setEditingProjects(true)}
              className="px-3 py-1 rounded-md border border-slate-300 text-[11px] text-slate-700 hover:bg-slate-50"
            >
              调整项目
            </button>
          )}
        </div>
        {editingProjects ? (
          <div className="p-4 space-y-3">
            <p className="text-[11px] text-slate-500">
              已开评的项目不能移出（带锁）。
              {canAddProjects ? '' : `评审已开评，「${kind.name}」不允许中途加入新项目。`}
            </p>
            <ProjectPicker
              projects={
                canAddProjects
                  ? projects
                  : projects.filter((p) => detail.items.some((i) => i.project.id === p.id))
              }
              batches={batches}
              selected={selected}
              locked={startedProjects}
              onChange={setSelected}
            />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={saveProjects}
                className="px-3.5 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
              >
                保存项目清单
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingProjects(false);
                  setSelected(new Set(detail.items.map((i) => i.project.id)));
                }}
                className="px-3.5 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700"
              >
                取消
              </button>
            </div>
          </div>
        ) : detail.items.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">还没有参评项目</div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left font-medium px-4 py-2">项目</th>
                <th className="text-left font-medium px-3 py-2">批次</th>
                <th className="text-left font-medium px-3 py-2">项目材料</th>
                <th className="text-left font-medium px-3 py-2">专家</th>
                <th className="text-left font-medium px-3 py-2">评审项状态</th>
                <th className="text-left font-medium px-3 py-2">当前执行</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {detail.items.map((i) => {
                const a = ACTIVITY_STATUS_META[i.activity.status];
                const e = i.currentExecution
                  ? EXECUTION_LIFECYCLE_META[i.currentExecution.lifecycleStatus]
                  : null;
                return (
                  <tr
                    key={i.activity.id}
                    onClick={() => onNavigate(`/activities/${i.activity.id}`)}
                    className="cursor-pointer hover:bg-slate-50"
                  >
                    <td className="px-4 py-2">
                      <span className="font-mono text-slate-500 mr-2">{i.project.projectCode}</span>
                      <span className="text-slate-900">{i.project.name}</span>
                    </td>
                    <td className="px-3 py-2 text-slate-600">{i.project.batchName ?? '—'}</td>
                    <td className="px-3 py-2 text-slate-600 tabular-nums">
                      {(i.activity.materials ?? []).length} 份
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {i.assignees.length > 0
                        ? i.assignees.map((x) => x.displayName).join('、')
                        : ''}
                      {i.needsDispatch && (
                        <span className="text-amber-700">
                          {i.assignees.length > 0 ? '（人数不足）' : '待分派'}
                        </span>
                      )}
                    </td>
                    <td className={`px-3 py-2 ${a?.tone ?? ''}`}>
                      {a?.label ?? i.activity.status}
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {i.currentExecution ? (
                        <span className={e?.tone}>
                          第 {i.currentExecution.depth} 次 · {e?.label}
                          {i.currentExecution.finalScore != null &&
                            ` · ${i.currentExecution.finalScore} 分`}
                        </span>
                      ) : (
                        '未开始'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <DispatchDesk
        reviewId={reviewId}
        closed={closed}
        savedParams={detail.dispatch.params}
        needsDispatchCount={detail.dispatch.needsDispatchCount}
        onChanged={() => void load()}
      />
    </div>
  );
}
