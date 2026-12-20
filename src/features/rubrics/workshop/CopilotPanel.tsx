import { Bot, RotateCcw, Send } from 'lucide-react';
import type { RubricCopilot } from './useRubricCopilot.ts';

const PRESETS = [
  '将合格线设为 85 分且第 2 次封顶 85',
  '新增安全合规一票否决项',
  '新增客观项：完成率 100% 得 8 分，60% 得 5 分',
];

/** 工作台左栏：评分模型助手的对话、快捷指令与撤销。 */
export function CopilotPanel({
  copilot,
  isDraft,
  editable,
  available,
  readOnlyHint,
  onUndo,
}: {
  copilot: RubricCopilot;
  isDraft: boolean;
  editable: boolean;
  /** 有对话地址且处于可编辑草稿时才能发指令 */
  available: boolean;
  /** 只读时的说明；不给时用通用说明 */
  readOnlyHint?: string;
  onUndo: () => void;
}) {
  return (
    <section className="lg:col-span-4 card overflow-hidden flex flex-col">
      <div
        className="px-4 py-3 border-b flex items-center justify-between gap-2"
        style={{ borderColor: 'var(--color-border)', backgroundColor: 'var(--color-surface-alt)' }}
      >
        <div className="flex items-center gap-2">
          <Bot className="w-4 h-4" style={{ color: 'var(--color-primary)' }} />
          <span className="text-xs font-semibold text-slate-900">规则校准助手</span>
        </div>
        {copilot.canUndo && isDraft && (
          <button
            type="button"
            onClick={onUndo}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-300 bg-amber-50 text-[11px] font-medium text-amber-800 hover:bg-amber-100 whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3" />
            撤销上一步
          </button>
        )}
      </div>

      <div
        ref={copilot.scrollRef}
        className="p-4 space-y-3 max-h-[500px] overflow-y-auto bg-slate-50/40"
      >
        {copilot.messages.map((m, idx) => (
          <div
            key={idx}
            className={`rounded-lg p-3 text-xs leading-relaxed ${
              m.role === 'user'
                ? 'btn-primary ml-6'
                : 'bg-white border border-slate-200 text-slate-800 mr-2'
            }`}
          >
            <div className="whitespace-pre-wrap">{m.content}</div>
            {m.appliedTools && m.appliedTools.length > 0 && (
              <div className="mt-2 pt-2 border-t border-slate-100 text-[11px] font-mono text-slate-500">
                工具执行：{m.appliedTools.join(' -> ')}
              </div>
            )}
            {m.errors && m.errors.length > 0 && (
              <div className="mt-1.5 text-[11px] text-amber-800 bg-amber-50 px-2 py-1 rounded">
                校准提醒：{m.errors.join('；')}
              </div>
            )}
          </div>
        ))}

        {copilot.hasPending && isDraft && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-800">
            <span className="flex-1">上次的调整建议等待处理</span>
            <button
              type="button"
              onClick={copilot.applyPending}
              className="px-2 py-0.5 rounded bg-violet-600 text-white text-[11px] font-medium hover:bg-violet-700"
            >
              应用建议
            </button>
            <button
              type="button"
              onClick={copilot.dismissPending}
              className="px-2 py-0.5 rounded border border-violet-300 bg-white text-[11px] hover:bg-violet-100"
            >
              忽略
            </button>
          </div>
        )}

        {copilot.stageText && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-700">
            {copilot.stageText}
          </div>
        )}
      </div>

      <form onSubmit={copilot.send} className="p-3 border-t border-slate-200 bg-white space-y-2">
        {available ? (
          <>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => copilot.setInput(preset)}
                  className="text-[11px] px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                >
                  {preset}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                disabled={copilot.busy}
                value={copilot.input}
                onChange={(e) => copilot.setInput(e.target.value)}
                placeholder="输入修改指令，如：新增安全一票否决项..."
                className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-100"
              />
              <button
                type="submit"
                disabled={copilot.busy || !copilot.input.trim()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                发送
              </button>
            </div>
          </>
        ) : (
          <div className="text-xs text-slate-500 text-center py-1">
            {editable
              ? '保存后可以继续用 AI 调整。'
              : (readOnlyHint ?? '只读：这份基线不能在这里修改。')}
          </div>
        )}
      </form>
    </section>
  );
}
