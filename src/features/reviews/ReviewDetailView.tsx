import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Ban, Info, Save } from 'lucide-react';
import type { MaterialRef } from '../../../packages/domain/src/research/types.ts';
import { listProjectSets } from '../../api/catalog.ts';
import { listProjects } from '../../api/projects.ts';
import * as reviews from '../../api/reviews.ts';
import { useUnsavedGuard } from '../../lib/unsaved.ts';
import { DispatchDesk } from '../tasks/DispatchDesk.tsx';
import { ReviewRubricPanel } from './ReviewRubricPanel.tsx';
import {
  ACTIVITY_STATUS_META,
  EXECUTION_LIFECYCLE_META,
  REVIEW_STATUS_META,
} from '../../lib/labels.ts';
import { errorMessage } from '../../lib/errors.ts';
import type { ProjectSetOption, ProjectOption, ReviewDetail } from './review-types.ts';
import { ProjectPicker, MaterialListEditor, cleanMaterials } from './ReviewFormParts.tsx';
import { type Feedback, FeedbackNotice } from '../../components/Notice.tsx';
import { useConfirm } from '../../components/ConfirmDialog.tsx';

/** 评审详情：评审项（每个项目一项）、加减项目、改名称与规则、关闭评审。 */
export function ReviewDetailView({
  reviewId,
  onNavigate,
}: {
  reviewId: string;
  onNavigate: (path: string) => void;
}) {
  const [detail, setDetail] = useState<ReviewDetail | null>(null);
  const [projectSets, setProjectSets] = useState<ProjectSetOption[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [title, setTitle] = useState('');
  const [materials, setMaterials] = useState<MaterialRef[]>([]);
  const [discarded, setDiscarded] = useState(false);
  const [editingProjects, setEditingProjects] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<Feedback | null>(null);
  const { confirm, confirmWithReason, confirmDialog } = useConfirm();

  const apply = (d: ReviewDetail) => {
    setDetail(d);
    setTitle(d.review.title);
    setMaterials(d.review.materials ?? []);
    setSelected(new Set(d.items.map((i) => i.activity.projectId)));
  };

  const load = async () => {
    try {
      apply(await reviews.getReview(reviewId));
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '加载评审失败') });
    }
  };

  useEffect(() => {
    void load();
    void Promise.all([listProjectSets(), listProjects()]).then(([b, p]) => {
      setProjectSets(b.projectSets);
      setProjects(p);
    });
  }, [reviewId]);

  const startedProjects = useMemo(
    () => new Set((detail?.items ?? []).filter((i) => i.started).map((i) => i.activity.projectId)),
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
        <FeedbackNotice feedback={banner} />
        <div className="p-8 flex flex-col items-center gap-2">
          <div className="skeleton w-16 h-4 rounded"></div>
          <div className="skeleton w-24 h-4 rounded"></div>
          <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
            正在加载评审...
          </div>
        </div>
      </div>
    );
  }

  const { review, kind } = detail;
  const closed = review.status === 'CLOSED';
  const planning = review.status === 'PLANNING';
  const canAddProjects = !closed && (planning || (kind?.allowLateJoin ?? false));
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
        reviews.updateReview(reviewId, {
          title: title.trim(),
          materials: cleanMaterials(materials),
        }),
      '评审信息已保存。',
      '保存评审失败',
    );

  const saveProjects = () => {
    let added = 0;
    return run(
      async () => {
        const res = await reviews.setReviewProjects(reviewId, { projectIds: [...selected] });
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

  /** 废弃未开评的评审，即删除评审及其评审项、任务与本评审的临时基线，只留审计。 */
  const discardReview = async () => {
    const reason = await confirmWithReason({
      title: '废弃评审',
      message: `确认废弃评审「${review.title}」？评审、评审项、分派任务与本评审的临时基线都会被删除，不能恢复。`,
      reasonLabel: '废弃原因（记入审计）',
      confirmLabel: '废弃',
      danger: true,
    });
    if (!reason) return;
    setBusy(true);
    setBanner(null);
    try {
      await reviews.discardReview(reviewId, { reason });
      setDiscarded(true);
      setTimeout(() => onNavigate('/reviews'), 0);
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '废弃评审失败') });
      setBusy(false);
    }
  };

  const closeReview = async () => {
    const ok = await confirm({
      title: '关闭评审',
      message: `确认关闭评审「${review.title}」？关闭后不能再调整。`,
      confirmLabel: '关闭评审',
    });
    if (!ok) return;
    void run(() => reviews.closeReview(reviewId), '评审已关闭。', '关闭评审失败');
  };

  return (
    <div className="space-y-4">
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
            <span className="font-mono">{review.reviewCode}</span> · {kind?.name ?? review.kindCode}{' '}
            · {detail.stageName ?? '—'} ·{' '}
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
              onClick={() => void closeReview()}
              className="px-4 py-2 rounded-lg border border-slate-300 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              关闭评审
            </button>
          )}
        </div>
      </div>

      <FeedbackNotice feedback={banner} />

      <section className="card p-4 space-y-3">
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
        kindCode={detail.review.kindCode}
        closed={closed}
        onChanged={() => void load()}
      />

      <section className="card">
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
              {canAddProjects
                ? ''
                : `评审已开评，「${kind?.name ?? review.kindCode}」不允许中途加入新项目。`}
            </p>
            <ProjectPicker
              projects={
                canAddProjects
                  ? projects
                  : projects.filter((p) => detail.items.some((i) => i.activity.projectId === p.id))
              }
              projectSets={projectSets}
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
                  setSelected(new Set(detail.items.map((i) => i.activity.projectId)));
                }}
                className="px-3.5 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700"
              >
                取消
              </button>
            </div>
          </div>
        ) : detail.items.length === 0 ? (
          <div className="empty-state p-6">
            <div className="empty-state-title">还没有参评项目</div>
          </div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left font-medium px-4 py-2">项目</th>
                <th className="text-left font-medium px-3 py-2">项目集</th>
                <th className="text-left font-medium px-3 py-2">项目材料</th>
                <th className="text-left font-medium px-3 py-2">专家</th>
                <th className="text-left font-medium px-3 py-2">评审项状态</th>
                <th className="text-left font-medium px-3 py-2">当前执行</th>
              </tr>
            </thead>
            <tbody>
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
                      <span className="font-mono text-slate-500 mr-2">
                        {i.project?.projectCode ?? '—'}
                      </span>
                      <span className="text-slate-900">{i.project?.name ?? '项目已不存在'}</span>
                    </td>
                    <td className="px-3 py-2 text-slate-600">{i.project?.projectSetName ?? '—'}</td>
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
      {confirmDialog}
    </div>
  );
}
