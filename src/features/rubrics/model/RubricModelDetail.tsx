import { ArrowLeft, Trash2 } from 'lucide-react';
import { formatDateTime } from '../../../lib/api.ts';
import { startInitialBaselineCopilot, type RubricModel } from '../../../api/rubrics.ts';
import { BaselineWorkbench } from '../baseline/BaselineWorkbench.tsx';
import { TEMPORARY_BADGE_CLASS } from '../baseline/baseline.ts';
import { FeedbackNotice } from '../../../components/Notice.tsx';
import { useConfirm } from '../../../components/ConfirmDialog.tsx';
import { initialBaselineCopilotTarget, modelAccess } from './rubric-model.ts';
import { useRubricModel } from './useRubricModel.ts';

/**
 * 评分模型页里的一个评分模型：初始基线（查看、修改、AI 调整、逐项检查后确认，可多次确认）、
 * 删除，以及各次评审的基线（只看）。绑定在评审上时初始基线只读，并注明是哪个评审。
 *
 * 基线的显示、编辑台与确认用共用组件 BaselineWorkbench（与评审里的评分模型面板相同）。
 */
export function RubricModelDetail({
  model,
  canManage,
  onBack,
  onChanged,
  onDeleted,
  onViewBaseline,
}: {
  /** 目录里的这一项（绑定的评审与各评审基线取自这里） */
  model: RubricModel;
  canManage: boolean;
  onBack: () => void;
  /** 内容或确认变化后刷新目录 */
  onChanged: () => void;
  onDeleted: () => void;
  /** 查看某次评审的基线 */
  onViewBaseline: (baselineId: string) => void;
}) {
  const { detail, busy, banner, load, save, confirm, remove } = useRubricModel(model.id, onChanged);
  const { confirm: ask, confirmDialog } = useConfirm();
  const access = modelAccess(model, canManage);

  const doDelete = async () => {
    if (
      !(await ask({
        title: '删除评分模型',
        message: `删除「${model.name}」及其初始基线，删除后无法恢复。确认删除？`,
        confirmLabel: '删除',
        danger: true,
      }))
    ) {
      return;
    }
    if (await remove()) onDeleted();
  };

  const deleteButton = canManage ? (
    <button
      type="button"
      disabled={busy || access.deleteBlockedReason !== null}
      title={access.deleteBlockedReason ?? undefined}
      onClick={() => void doDelete()}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-red-200 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50 ml-auto"
    >
      <Trash2 className="w-3.5 h-3.5" />
      删除评分模型
    </button>
  ) : null;

  return (
    <div className="space-y-5">
      <div className="card px-5 py-4 flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          返回目录
        </button>
        <span className="text-slate-300">|</span>
        <div className="min-w-0">
          <h1 className="text-base font-semibold text-slate-900 truncate">{model.name}</h1>
          <div className="font-mono text-[11px] text-slate-500 mt-0.5">{model.code}</div>
        </div>
        {deleteButton}
      </div>

      <FeedbackNotice feedback={banner} />

      <section className="card overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center gap-2">
          <h2 className="text-sm font-semibold text-slate-900">初始基线</h2>
          {detail && (
            <>
              <span className="text-[11px] text-slate-500">修订 {detail.revision}</span>
              <span
                className={`text-[11px] font-medium ${
                  detail.confirmation.current ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {detail.confirmation.current ? '已确认' : '未确认'}
              </span>
            </>
          )}
        </div>
        {detail ? (
          <div className="p-4">
            <BaselineWorkbench
              baseline={detail}
              editable={access.editable}
              nameEditable
              busy={busy}
              save={save}
              confirm={confirm}
              copilot={{
                targetId: initialBaselineCopilotTarget(model.id),
                start: (body) => startInitialBaselineCopilot(model.id, body),
              }}
              closeLabel="返回评分模型"
              saveHint="保存后回到评分模型页确认"
              readOnlyHint={access.readOnlyReason ?? undefined}
              onWorkshopClosed={() => {
                void load();
                onChanged();
              }}
            >
              <p className="text-[11px] text-slate-500">
                {access.readOnlyReason ??
                  '初始基线可以随时修改与确认，可以多次确认；评审选用它时复制一份为评审的基线，之后这里的修改不影响已选用的评审。多人同时修改时，后保存的会被拒绝并提示重新载入。'}
              </p>
              {access.editable && access.deleteBlockedReason && (
                <p className="text-[11px] text-slate-500">{access.deleteBlockedReason}。</p>
              )}
            </BaselineWorkbench>
          </div>
        ) : (
          <div className="p-8 flex flex-col items-center gap-2">
            <div className="skeleton w-16 h-4 rounded"></div>
            <div className="skeleton w-24 h-4 rounded"></div>
            <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
              正在读取初始基线...
            </div>
          </div>
        )}
      </section>

      <section className="card overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50">
          <h2 className="text-sm font-semibold text-slate-900">评审基线</h2>
        </div>
        {model.reviewBaselines.length === 0 ? (
          <p className="px-5 py-4 text-xs text-slate-500">还没有评审选用这个评分模型。</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr>
                <th className="px-4 py-3.5 font-medium">评审</th>
                <th className="px-4 py-3.5 font-medium">状态</th>
                <th className="px-4 py-3.5 font-medium">冻结时间</th>
                <th className="px-4 py-3.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {model.reviewBaselines.map((b) => (
                <tr key={b.baselineId}>
                  <td className="py-2 pr-4 text-slate-700">
                    {b.reviewCode} {b.title}
                  </td>
                  <td className="px-4 py-3.5">
                    <span className={b.frozen ? 'text-emerald-700' : TEMPORARY_BADGE_CLASS}>
                      {b.frozen ? '已冻结' : '临时基线'}
                    </span>
                  </td>
                  <td className="py-2 pr-4 font-mono tabular-nums text-slate-500">
                    {b.frozenAt ? formatDateTime(b.frozenAt) : '—'}
                  </td>
                  <td className="px-4 py-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => onViewBaseline(b.baselineId)}
                      className="px-2.5 py-1 rounded btn-secondary"
                    >
                      查看与试算
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {confirmDialog}
    </div>
  );
}
