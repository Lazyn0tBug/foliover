import { useState } from 'react';
import { formatDateTime } from '../../../lib/api.ts';
import { startInitialBaselineCopilot, type RubricModel } from '../../../api/rubrics.ts';
import { BaselineWorkbench } from '../baseline/BaselineWorkbench.tsx';
import { TEMPORARY_BADGE_CLASS } from '../baseline/baseline.ts';
import { FeedbackNotice } from '../../../components/Notice.tsx';
import { useConfirm } from '../../../components/ConfirmDialog.tsx';
import { initialBaselineCopilotTarget, modelAccess } from './rubric-model.ts';
import { useRubricModel } from './useRubricModel.ts';
import { PageHeader } from '../../../components/ui/page-header.tsx';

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
  const [baselineExpanded, setBaselineExpanded] = useState(false);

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

  return (
    <div className="space-y-4">
      <PageHeader
        compact
        backLabel="返回目录"
        onBack={onBack}
        title={model.name}
        subtitle={model.code}
        actions={[
          {
            children: '删除评分模型',
            variant: 'destructive',
            onClick: () => void doDelete(),
            disabled: busy || access.deleteBlockedReason !== null,
          },
        ]}
      />

      <FeedbackNotice feedback={banner} />

      <div
        className="grid gap-4"
        style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))' }}
      >
        {/* 左栏：初始基线 */}
        <section className="card overflow-hidden">
          <div
            className="px-5 py-3 flex items-center gap-2"
            style={{
              borderColor: 'var(--color-border)',
              backgroundColor: 'var(--color-surface-alt)',
            }}
          >
            <h2 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              初始基线
            </h2>
            {detail && (
              <>
                <span className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
                  修订 {detail.revision}
                </span>
                <span
                  className="text-[11px] font-medium"
                  style={{
                    color: detail.confirmation.current
                      ? 'var(--color-success)'
                      : 'var(--color-warning)',
                  }}
                >
                  {detail.confirmation.current ? '已确认' : '未确认'}
                </span>
              </>
            )}
          </div>
          {detail ? (
            <div className="p-4">
              {baselineExpanded ? (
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
                  <p className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
                    {access.readOnlyReason ??
                      '初始基线可以随时修改与确认，可以多次确认；评审选用它时复制一份为评审的基线，之后这里的修改不影响已选用的评审。多人同时修改时，后保存的会被拒绝并提示重新载入。'}
                  </p>
                  {access.editable && access.deleteBlockedReason && (
                    <p className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
                      {access.deleteBlockedReason}。
                    </p>
                  )}
                </BaselineWorkbench>
              ) : (
                <button
                  type="button"
                  onClick={() => setBaselineExpanded(true)}
                  className="w-full py-3 rounded-lg border text-xs font-medium transition-colors"
                  style={{
                    borderColor: 'var(--color-border)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  查看与修改初始基线
                </button>
              )}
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

        {/* 右栏：评审基线 */}
        <section className="card overflow-hidden">
          <div
            className="px-5 py-3"
            style={{
              borderColor: 'var(--color-border)',
              backgroundColor: 'var(--color-surface-alt)',
            }}
          >
            <h2 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              评审基线
            </h2>
          </div>
          {model.reviewBaselines.length === 0 ? (
            <p className="px-5 py-4 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
              还没有评审选用这个评分模型。
            </p>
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
                    <td className="px-4 py-3.5" style={{ color: 'var(--color-text-secondary)' }}>
                      {b.reviewCode} {b.title}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={b.frozen ? '' : TEMPORARY_BADGE_CLASS}
                        style={b.frozen ? { color: 'var(--color-success)' } : undefined}
                      >
                        {b.frozen ? '已冻结' : '临时基线'}
                      </span>
                    </td>
                    <td
                      className="px-4 py-3.5 font-mono tabular-nums"
                      style={{ color: 'var(--color-text-tertiary)' }}
                    >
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
      </div>
      {confirmDialog}
    </div>
  );
}
