import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { formatDateTime } from '../../../lib/api.ts';
import { startInitialBaselineCopilot, type RubricModel } from '../../../api/rubrics.ts';
import { BaselineWorkbench } from '../baseline/BaselineWorkbench.tsx';
import { TEMPORARY_BADGE_CLASS } from '../baseline/baseline.ts';
import { FeedbackNotice, type Feedback } from '../../../components/Notice.tsx';
import { SaveAsRubricButton } from '../baseline/SaveAsRubricButton.tsx';
import { useConfirm } from '../../../components/ConfirmDialog.tsx';
import { initialBaselineCopilotTarget, modelAccess } from './rubric-model.ts';
import { useRubricModel } from './useRubricModel.ts';
import { PageHeader } from '../../../components/ui/page-header.tsx';

/**
 * 评分模型详情页：紧凑摘要 + 初始基线（点"查看与修改"打开编辑器浮层）+ 评审基线（折叠列表）。
 * 视口永远知道有多少项（摘要条），默认显示摘要，展开看全部。
 */
export function RubricModelDetail({
  model,
  canManage,
  onBack,
  onChanged,
  onDeleted,
  onViewBaseline,
}: {
  model: RubricModel;
  canManage: boolean;
  onBack: () => void;
  onChanged: () => void;
  onDeleted: () => void;
  onViewBaseline: (baselineId: string) => void;
}) {
  const { detail, busy, banner, load, save, confirm, remove } = useRubricModel(model.id, onChanged);
  const { confirm: ask, confirmDialog } = useConfirm();
  const access = modelAccess(model, canManage);
  const [reviewExpanded, setReviewExpanded] = useState<Set<string>>(() => new Set());
  const [saved, setSaved] = useState<Feedback | null>(null);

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
      <FeedbackNotice feedback={saved} />

      {/* 模型摘要条：视口永远知道有多少项 */}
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

      {/* 主内容区：初始基线（左）+ 评审基线（右） */}
      <div
        className="grid gap-4"
        style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))' }}
      >
        {/* 左栏：初始基线——紧凑，编辑器用浮层 */}
        <section className="card overflow-hidden">
          {detail ? (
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
            <div className="p-8 flex flex-col items-center gap-2">
              <div className="skeleton w-16 h-4 rounded"></div>
              <div className="skeleton w-24 h-4 rounded"></div>
              <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
                正在读取初始基线...
              </div>
            </div>
          )}
        </section>

        {/* 右栏：评审基线——折叠列表 */}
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
                      <div className="px-4 pb-3 flex justify-end gap-2">
                        {canManage && b.frozen && (
                          <SaveAsRubricButton
                            baselineId={b.baselineId}
                            reviewTitle={b.title ?? b.reviewCode ?? '评审基线'}
                            onDone={(feedback) => {
                              setSaved(feedback);
                              if (feedback.type === 'ok') onChanged();
                            }}
                          />
                        )}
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
