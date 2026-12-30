import { useEffect, useState } from 'react';
import { ArrowLeft, Info, ListTree, Save } from 'lucide-react';
import type { MaterialRef } from '../../../packages/domain/src/research/types.ts';
import * as reviews from '../../api/reviews.ts';
import { confirmReviewAll } from '../../api/confirmations.ts';
import { listReviewModels, type ReviewModel } from '../../api/templates.ts';
import { REVIEW_NATURE_LABELS, roundsSummary } from '../review-models/review-model-form.ts';
import { useUnsavedGuard } from '../../lib/unsaved.ts';
import { DispatchDesk } from '../tasks/DispatchDesk.tsx';
import { ReviewRubricPanel } from './ReviewRubricPanel.tsx';
import { ReviewSessionsPanel } from './sessions/ReviewSessionsPanel.tsx';
import {
  ACTIVITY_STATUS_META,
  EXECUTION_LIFECYCLE_META,
  REVIEW_STATUS_META,
} from '../../lib/labels.ts';
import { errorMessage } from '../../lib/errors.ts';
import type { ReviewDetail } from './review-types.ts';
import { MaterialListEditor, cleanMaterials } from './ReviewFormParts.tsx';
import { type Feedback, FeedbackNotice } from '../../components/Notice.tsx';
import { useConfirm } from '../../components/ConfirmDialog.tsx';
import { AdvisoryTag } from '../review-models/AdvisoryTag.tsx';

/**
 * 评审详情：所属的评审任务、评审项（每个项目一项）、改名称、评审模型与评分模型、分派、关闭评审。
 * 参加的项目在任务树上调整（移出、放回），评审随评审任务废弃。
 */
export function ReviewDetailView({
  reviewId,
  onNavigate,
}: {
  reviewId: string;
  onNavigate: (path: string) => void;
}) {
  const [detail, setDetail] = useState<ReviewDetail | null>(null);
  const [title, setTitle] = useState('');
  const [reviewModelId, setReviewModelId] = useState('');
  const [models, setModels] = useState<ReviewModel[]>([]);
  const [materials, setMaterials] = useState<MaterialRef[]>([]);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<Feedback | null>(null);
  const { confirm, confirmDialog } = useConfirm();

  const apply = (d: ReviewDetail) => {
    setDetail(d);
    setTitle(d.review.title);
    setReviewModelId(d.review.reviewModelId ?? '');
    setMaterials(d.review.materials ?? []);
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
  }, [reviewId]);
  useEffect(() => {
    listReviewModels({ includeInactive: true })
      .then((r) => setModels(r.reviewModels))
      .catch(() => setModels([]));
  }, []);

  // 评审信息（名称与通用材料）未保存的修改
  const infoDirty =
    !!detail &&
    (title !== detail.review.title ||
      reviewModelId !== (detail.review.reviewModelId ?? '') ||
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

  const { review, kind, task } = detail;
  const closed = review.status === 'CLOSED';
  const planning = review.status === 'PLANNING';
  const taskTreePath = task ? `/project-sets/${task.projectSetId}/tasks` : null;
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
          ...(reviewModelId !== (review.reviewModelId ?? '')
            ? { reviewModelId: reviewModelId || null }
            : {}),
          materials: cleanMaterials(materials),
        }),
      '评审信息已保存。',
      '保存评审失败',
    );

  const closeReview = async () => {
    const ok = await confirm({
      title: '关闭评审',
      message: `确认关闭评审「${review.title}」？关闭后不能再调整。`,
      confirmLabel: '关闭评审',
    });
    if (!ok) return;
    void run(() => reviews.closeReview(reviewId), '评审已关闭。', '关闭评审失败');
  };

  const confirmAll = async () => {
    const ok = await confirm({
      title: '一次确认全部结果',
      message: `把 ${detail.unconfirmedCount} 个项目最后一次已出分的结果都按评分结果确认？确认后项目人员收到通知、看到结论与意见。`,
      confirmLabel: '全部确认',
    });
    if (!ok) return;
    let count = 0;
    void run(
      async () => {
        count = (await confirmReviewAll(reviewId)).confirmedCount;
      },
      () => `已确认 ${count} 个项目的结果。`,
      '确认失败',
    );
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
            {task && taskTreePath && (
              <>
                {' '}
                · 评审任务{' '}
                <button
                  type="button"
                  onClick={() => onNavigate(taskTreePath)}
                  className="text-blue-700 hover:underline"
                >
                  {task.projectSetName ?? '项目集'} · {task.name}
                </button>
              </>
            )}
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
            评审已开评，评审模型（开评时已记下评审规则）与评分模型保持不变；名称与通用材料仍可修改。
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
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              评审模型（与评审任务同步，修改请到评审模型页）
            </label>
            <select
              disabled={closed || !planning}
              value={reviewModelId}
              onChange={(e) => setReviewModelId(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs bg-white disabled:bg-slate-50 disabled:text-slate-500"
            >
              <option value="">未选（开评前须选用）</option>
              {models
                .filter((m) => m.isActive || m.id === review.reviewModelId)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.isActive ? '' : '（已停用）'}
                  </option>
                ))}
            </select>
            {detail.reviewRule && (
              <div className="text-[11px] text-slate-500 mt-1">
                {REVIEW_NATURE_LABELS[detail.reviewRule.nature]}；{roundsSummary(detail.reviewRule)}
                {detail.reviewRule.frozen ? '（开评时已记下）' : ''}
              </div>
            )}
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
        reviewTitle={detail.review.title}
        kindCode={detail.review.kindCode}
        closed={closed}
        onChanged={() => void load()}
      />

      <section className="card">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
          <h2 className="text-sm font-semibold text-slate-900">
            参评项目（{detail.items.length}）
          </h2>
          {taskTreePath && !closed && (
            <button
              type="button"
              onClick={() => onNavigate(taskTreePath)}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-md border border-slate-300 text-[11px] text-slate-700 hover:bg-slate-50"
            >
              <ListTree className="w-3.5 h-3.5" />
              在任务树上调整
            </button>
          )}
        </div>
        {detail.unconfirmedCount > 0 && (
          <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <span>
              有 {detail.unconfirmedCount} 个项目的结果待确认，确认后项目人员才看到结论与意见。
              {detail.reviewRule?.confirmBasis === 'SIGNED_MATERIAL' &&
                '这个评审按签字材料确认，请到各项目的结果页选签字材料确认。'}
            </span>
            {detail.reviewRule?.confirmBasis === 'SCORE_RESULT' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void confirmAll()}
                className="px-3 py-1 rounded btn-primary font-medium disabled:opacity-60"
              >
                一次确认全部
              </button>
            )}
          </div>
        )}
        <p className="px-4 pt-3 text-[11px] text-slate-500">
          参加的项目就是评审任务里没有移出的项目。项目在任务树上移出、放回，项目集加入的新项目随之加入，开评后也照加，待分派后评审；已开评的项目不能移出。
        </p>
        {detail.items.length === 0 ? (
          <div className="empty-state p-6">
            <div className="empty-state-title">还没有参评项目</div>
          </div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left font-medium px-4 py-2">项目</th>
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
                      {detail.reviewRule?.nature === 'ADVISORY' && (
                        <AdvisoryTag className="ml-1.5" />
                      )}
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
                      {i.currentExecution?.lifecycleStatus === 'COMPLETED' &&
                        (i.currentExecution.confirmation ? (
                          <span className="ml-1.5 text-emerald-700">· 已确认</span>
                        ) : (
                          <button
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              onNavigate(`/executions/${i.currentExecution!.id}/result`);
                            }}
                            className="ml-1.5 text-amber-700 hover:underline"
                          >
                            · 待确认
                          </button>
                        ))}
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
        reviewMode={detail.reviewRule?.reviewMode ?? null}
        expertGroupId={detail.review.expertGroupId ?? null}
        savedParams={detail.dispatch.params}
        needsDispatchCount={detail.dispatch.needsDispatchCount}
        onChanged={() => void load()}
      />
      <ReviewSessionsPanel
        reviewId={reviewId}
        closed={closed}
        refreshKey={detail}
        onChanged={() => void load()}
      />
      {confirmDialog}
    </div>
  );
}
