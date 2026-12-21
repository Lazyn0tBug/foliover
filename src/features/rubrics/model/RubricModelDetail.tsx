import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { formatDateTime } from '../../../lib/api.ts';
import { startInitialBaselineCopilot, type RubricModel } from '../../../api/rubrics.ts';
import { RubricWorkshop } from '../workshop/RubricWorkshop.tsx';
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
  const { detail, busy, banner, save, remove } = useRubricModel(model.id, onChanged);
  const { confirm: ask, confirmDialog } = useConfirm();
  const access = modelAccess(model, canManage);
  const [baselineExpanded, setBaselineExpanded] = useState(true);
  const [reviewExpanded, setReviewExpanded] = useState<Set<string>>(() => new Set());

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

      {/* 模型摘要条 */}
      {detail && (
        <div
          className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 rounded-lg text-xs"
          style={{
            backgroundColor: 'var(--color-surface-alt)',
            border: '1px solid var(--color-border)',
          }}
        >
          <span style={{ color: 'var(--color-text-secondary)' }}>
            {detail.schemaJson.dimensions.length} 个维度
          </span>
          <span style={{ color: 'var(--color-text-tertiary)' }}>·</span>
          <span style={{ color: 'var(--color-text-secondary)' }}>
            {detail.schemaJson.dimensions.reduce((acc, d) => acc + d.items.length, 0)} 个评估项
          </span>
          <span style={{ color: 'var(--color-text-tertiary)' }}>·</span>
          <span style={{ color: 'var(--color-text-secondary)' }}>
            步长 {detail.schemaJson.scoreStep}
          </span>
        </div>
      )}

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
            <button
              type="button"
              onClick={() => setBaselineExpanded(!baselineExpanded)}
              className="ml-auto px-2 py-1 rounded text-[11px] font-medium transition-colors"
              style={{
                border: '1px solid var(--color-border)',
                color: 'var(--color-text-secondary)',
              }}
            >
              {baselineExpanded ? '收起' : '展开'}
            </button>
          </div>
          {detail ? (
            <div className="p-4">
              {baselineExpanded ? (
                <RubricWorkshop
                  initialRubric={detail}
                  editable={access.editable}
                  nameEditable
                  closeLabel="返回评分模型"
                  onClose={() => setBaselineExpanded(false)}
                  onSave={save}
                  copilot={
                    access.editable
                      ? {
                          targetId: initialBaselineCopilotTarget(model.id),
                          start: (body) => startInitialBaselineCopilot(model.id, body),
                        }
                      : undefined
                  }
                  readOnlyHint={access.readOnlyReason ?? undefined}
                  headerSlot={
                    access.editable ? (
                      <span className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
                        保存后回到评分模型页确认
                      </span>
                    ) : undefined
                  }
                />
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
                  展开初始基线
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
            className="px-5 py-3 flex items-center gap-2"
            style={{
              borderColor: 'var(--color-border)',
              backgroundColor: 'var(--color-surface-alt)',
            }}
          >
            <h2 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              评审基线
            </h2>
            {model.reviewBaselines.length > 0 && (
              <span className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
                {model.reviewBaselines.length} 个
              </span>
            )}
          </div>
          {model.reviewBaselines.length === 0 ? (
            <p className="px-5 py-4 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
              还没有评审选用这个评分模型。
            </p>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--color-border)' }}>
              {model.reviewBaselines.map((b) => {
                const expanded = reviewExpanded.has(b.baselineId);
                return (
                  <div key={b.baselineId}>
                    <button
                      type="button"
                      onClick={() =>
                        setReviewExpanded((prev) => {
                          const next = new Set(prev);
                          if (next.has(b.baselineId)) next.delete(b.baselineId);
                          else next.add(b.baselineId);
                          return next;
                        })
                      }
                      className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {expanded ? (
                          <ChevronDown
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: 'var(--color-text-secondary)' }}
                          />
                        ) : (
                          <ChevronRight
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: 'var(--color-text-secondary)' }}
                          />
                        )}
                        <span className="text-xs truncate" style={{ color: 'var(--color-text)' }}>
                          {b.reviewCode} {b.title}
                        </span>
                        <span
                          className={`text-[11px] ${b.frozen ? '' : TEMPORARY_BADGE_CLASS}`}
                          style={b.frozen ? { color: 'var(--color-success)' } : undefined}
                        >
                          {b.frozen ? '已冻结' : '临时基线'}
                        </span>
                      </div>
                      {expanded && (
                        <span
                          className="text-[11px] font-mono tabular-nums shrink-0"
                          style={{ color: 'var(--color-text-tertiary)' }}
                        >
                          {b.frozenAt ? formatDateTime(b.frozenAt) : '—'}
                        </span>
                      )}
                    </button>
                    {expanded && (
                      <div className="px-4 pb-3 flex justify-end">
                        <button
                          type="button"
                          onClick={() => onViewBaseline(b.baselineId)}
                          className="px-2.5 py-1 rounded text-xs font-medium transition-colors"
                          style={{
                            border: '1px solid var(--color-border)',
                            color: 'var(--color-text-secondary)',
                          }}
                        >
                          查看与试算
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
      {confirmDialog}
    </div>
  );
}
