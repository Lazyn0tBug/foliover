import { useEffect, useRef, useState } from 'react';
import type { HybridRubricSchemaDTO } from '../../../../packages/rubric-core/src/index.ts';
import { waitForJob } from '../../../api/jobs.ts';
import { type RubricCopilotResult, startRubricCopilot } from '../../../api/reviews.ts';
import { ApiError } from '../../../lib/api.ts';
import { errorMessage } from '../../../lib/errors.ts';

export interface CopilotChatMessage {
  role: 'user' | 'assistant';
  content: string;
  appliedTools?: string[];
  errors?: string[];
}

/** 工作台里可被 AI 修改、也可撤销回去的那部分内容。 */
export interface RubricSnapshot {
  name: string;
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
}

const GREETING: CopilotChatMessage = {
  role: 'assistant',
  content:
    '我是评分模型助手。可以用一句话调整及格线、通过项、客观项公式或增删评估项。客观项我会先选公式模型再写公式，公式不做自检，请在页面上逐项检查；我的修改只应用到页面，保存才写入。',
};

/**
 * 评分模型助手的对话状态：发送指令（发起长任务并轮询结果）、把建议应用到页面、撤销上一步。
 * 结果存在服务端，网络短暂中断时轮询自动重试；离开页面时停止轮询。
 * 助手的修改只改页面上的草稿，保存才写入；每次应用前把当前内容压入撤销栈。
 */
export function useRubricCopilot(params: {
  /** 评审编号；不给时助手不可用（只读或非草稿）。 */
  copilotReviewId?: string;
  current: RubricSnapshot;
  apply: (next: Partial<RubricSnapshot>) => void;
}) {
  const { copilotReviewId, current, apply } = params;
  const [undoStack, setUndoStack] = useState<RubricSnapshot[]>([]);
  const [messages, setMessages] = useState<CopilotChatMessage[]>([GREETING]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [stageText, setStageText] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // 离开页面时停止轮询（任务本身在服务端继续执行完）
  useEffect(() => () => abortRef.current?.abort(), []);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = input.trim();
    if (!prompt || busy || !copilotReviewId) return;
    setInput('');
    setBusy(true);
    setStageText('正在调度规则校准助手...');
    const history = messages.slice(-6).map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, { role: 'user', content: prompt }]);
    // 以发出指令时的内容为撤销点，与发给助手的内容一致。
    const before = current;

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const { job } = await startRubricCopilot(copilotReviewId, {
        message: prompt,
        historyMessages: history,
        currentSchemaJson: before.schemaJson,
        currentSopMarkdown: before.sopMarkdown,
      });
      const payload = await waitForJob<RubricCopilotResult>(job, {
        signal: controller.signal,
        onProgress: (p) => setStageText(p.detail || p.stage),
        onConnectionChange: (lost) => {
          if (lost) setStageText('连接中断，正在重试...');
        },
      });
      if (payload.schemaJson) {
        setUndoStack((prev) => [...prev, before]);
        apply({
          schemaJson: payload.schemaJson,
          ...(typeof payload.sopMarkdown === 'string' ? { sopMarkdown: payload.sopMarkdown } : {}),
        });
      }
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `${payload.assistantMessage || '已按指令调整。'}（尚未保存，检查后点保存）`,
          appliedTools: payload.appliedTools,
          errors: payload.errors,
        },
      ]);
    } catch (err) {
      if (controller.signal.aborted) return;
      const content =
        err instanceof ApiError && err.code === 'JOB_FAILED'
          ? `处理失败：${errorMessage(err, '任务执行失败')}`
          : errorMessage(err, '对话请求异常');
      setMessages((prev) => [...prev, { role: 'assistant', content }]);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
      setStageText(null);
      window.setTimeout(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
      }, 60);
    }
  };

  /** 撤销上一步 AI 修改；返回是否有可撤销的内容。 */
  const undo = (): boolean => {
    const prev = undoStack[undoStack.length - 1];
    if (!prev) return false;
    setUndoStack((s) => s.slice(0, -1));
    apply(prev);
    return true;
  };

  return {
    messages,
    input,
    setInput,
    busy,
    stageText,
    scrollRef,
    canUndo: undoStack.length > 0,
    send,
    undo,
  };
}

export type RubricCopilot = ReturnType<typeof useRubricCopilot>;
