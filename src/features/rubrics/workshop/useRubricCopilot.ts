import { useEffect, useRef, useState } from 'react';
import type { HybridRubricSchemaDTO } from '../../../../packages/rubric-core/src/index.ts';
import { findJobToResume, markJobSeen, waitForJob, type StartedJob } from '../../../api/jobs.ts';
import type { RubricCopilotResult } from '../../../api/reviews.ts';
import type { Body } from '../../../api/http.ts';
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
 * 助手作用的对象：评审里是评审编号（调整评审基线），评分模型页是 RUBRIC:<评分模型编号>（调整初始基线）。
 * targetId 用来找回自己上次的指令（与服务端长任务的对象一致），start 发起一次对话。
 */
export interface CopilotTarget {
  targetId: string;
  start: (body: Body<'rubricCopilotChat'>) => Promise<StartedJob>;
}

/**
 * 评分模型助手的对话状态：发送指令（发起长任务并轮询结果）、把建议应用到页面、撤销上一步。
 * 结果存在服务端，网络短暂中断时轮询自动重试；离开页面时停止轮询。
 * 助手的修改只改页面上的草稿，保存才写入；每次应用前把当前内容压入撤销栈。
 *
 * 发出指令后离开或刷新页面：重新打开工作台时找回上次的指令。还在处理的接着等；
 * 处理完的结果不自动应用（它基于发出指令时的内容，页面可能已经变了），作为待应用的建议显示，
 * 由用户点「应用建议」或「忽略」。
 */
export function useRubricCopilot(params: {
  /** 助手作用的对象；不给时助手不可用（只读或非草稿）。 */
  copilot?: CopilotTarget;
  current: RubricSnapshot;
  apply: (next: Partial<RubricSnapshot>) => void;
}) {
  const { copilot: target, current, apply } = params;
  const targetId = target?.targetId;
  const [undoStack, setUndoStack] = useState<RubricSnapshot[]>([]);
  const [messages, setMessages] = useState<CopilotChatMessage[]>([GREETING]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [stageText, setStageText] = useState<string | null>(null);
  /** 离开期间处理完的建议，等用户决定应用或忽略。 */
  const [pending, setPending] = useState<RubricCopilotResult | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // 离开页面时停止轮询（任务本身在服务端继续执行完）
  useEffect(() => () => abortRef.current?.abort(), []);

  // 打开工作台时找回自己在这份基线上次的指令
  useEffect(() => {
    if (!targetId) return;
    const controller = new AbortController();
    abortRef.current = controller;
    void (async () => {
      try {
        const job = await findJobToResume('RUBRIC_COPILOT', targetId, {
          signal: controller.signal,
        });
        if (!job) return;
        setBusy(true);
        setStageText(
          job.status === 'RUNNING'
            ? '上次的指令还在处理，正在等待结果...'
            : '正在取回上次的结果...',
        );
        try {
          const payload = await waitForJob<RubricCopilotResult>(job, {
            signal: controller.signal,
            onProgress: (p) => setStageText(p.detail || p.stage),
            onConnectionChange: (lost) => {
              if (lost) setStageText('连接中断，正在重试...');
            },
          });
          markJobSeen(job.id);
          if (payload.schemaJson) setPending(payload);
          setMessages((prev) => [
            ...prev,
            {
              role: 'assistant',
              content: payload.schemaJson
                ? `上次的指令已处理完：${payload.assistantMessage || '已生成调整建议。'}\n这份建议基于发出指令时的内容，页面可能已经变了，所以没有自动应用；点「应用建议」会替换页面上的评分模型（可撤销），也可以忽略。`
                : `上次的指令已处理完：${payload.assistantMessage || '没有需要调整的内容。'}`,
              appliedTools: payload.appliedTools,
              errors: payload.errors,
            },
          ]);
        } catch (err) {
          if (controller.signal.aborted) return;
          markJobSeen(job.id);
          setMessages((prev) => [
            ...prev,
            {
              role: 'assistant',
              content: `上次的指令处理失败：${errorMessage(err, '任务执行失败')}`,
            },
          ]);
        } finally {
          if (abortRef.current === controller) {
            abortRef.current = null;
            setBusy(false);
            setStageText(null);
          }
        }
      } catch {
        // 找不回上次的指令不影响使用；下次打开再试
      }
    })();
    return () => controller.abort();
  }, [targetId]);

  /** 把离开期间处理完的建议应用到页面（压入撤销栈，可撤销）。 */
  const applyPending = () => {
    if (!pending?.schemaJson) return;
    setUndoStack((prev) => [...prev, current]);
    apply({
      schemaJson: pending.schemaJson,
      ...(typeof pending.sopMarkdown === 'string' ? { sopMarkdown: pending.sopMarkdown } : {}),
    });
    setPending(null);
    setMessages((prev) => [
      ...prev,
      { role: 'assistant', content: '已应用上次的建议（尚未保存，检查后点保存）。' },
    ]);
  };

  const dismissPending = () => setPending(null);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = input.trim();
    if (!prompt || busy || !target) return;
    setInput('');
    setBusy(true);
    // 新指令以页面当前内容为准，离开期间的旧建议不再保留
    setPending(null);
    setStageText('正在调度规则校准助手...');
    const history = messages.slice(-6).map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, { role: 'user', content: prompt }]);
    // 以发出指令时的内容为撤销点，与发给助手的内容一致。
    const before = current;

    const controller = new AbortController();
    abortRef.current = controller;
    let jobId: string | null = null;
    try {
      const { job } = await target.start({
        message: prompt,
        historyMessages: history,
        currentSchemaJson: before.schemaJson,
        currentSopMarkdown: before.sopMarkdown,
      });
      jobId = job.id;
      const payload = await waitForJob<RubricCopilotResult>(job, {
        signal: controller.signal,
        onProgress: (p) => setStageText(p.detail || p.stage),
        onConnectionChange: (lost) => {
          if (lost) setStageText('连接中断，正在重试...');
        },
      });
      // 结果在这里当场应用，重新打开工作台时不再补提示
      markJobSeen(job.id);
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
      if (jobId) markJobSeen(jobId);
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
    /** 有离开期间处理完、等待应用的建议 */
    hasPending: pending !== null,
    applyPending,
    dismissPending,
    send,
    undo,
  };
}

export type RubricCopilot = ReturnType<typeof useRubricCopilot>;
