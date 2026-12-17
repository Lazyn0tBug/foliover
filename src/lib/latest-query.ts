import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DependencyList,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { errorMessage } from './errors.ts';

/**
 * 列表加载只认最后一次请求。
 *
 * 筛选条件连续变化（换下拉、回车搜索、操作后刷新）时会同时有多个请求在路上，后发的可能先回，
 * 先发的晚到就会把旧筛选的结果盖到新筛选上；先发的那次结束时还会把「加载中」提前关掉。
 * 这里每次发起新请求就取消上一次（AbortController，浏览器直接断开连接），
 * 并且只有最后一次请求的结果、错误与结束会写回页面。
 */

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException || err instanceof Error) &&
    (err as { name?: string }).name === 'AbortError'
  );
}

export interface LatestRequestHandlers<T> {
  onStart: () => void;
  onData: (data: T) => void;
  onError: (err: unknown) => void;
  onSettled: () => void;
}

/** 与 React 无关的核心：可单独测试。 */
export class LatestRequest {
  private controller: AbortController | null = null;
  private seq = 0;

  /** 发起一次请求，取消上一次；只有仍是最新的那次会调用回调。 */
  async run<T>(
    load: (signal: AbortSignal) => Promise<T>,
    handlers: LatestRequestHandlers<T>,
  ): Promise<void> {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const id = ++this.seq;
    const isCurrent = () => id === this.seq && !controller.signal.aborted;

    handlers.onStart();
    try {
      const data = await load(controller.signal);
      if (isCurrent()) handlers.onData(data);
    } catch (err) {
      // 被新请求或页面卸载取消的，不算出错
      if (isCurrent() && !isAbortError(err)) handlers.onError(err);
    } finally {
      if (isCurrent()) {
        handlers.onSettled();
        this.controller = null;
      }
    }
  }

  /** 取消进行中的请求（页面卸载时调用）；之后迟到的结果一律丢弃。 */
  cancel(): void {
    this.seq++;
    this.controller?.abort();
    this.controller = null;
  }
}

export interface LatestQuery<T> {
  data: T;
  /** 页面内局部修改（如勾选、标记已读）后直接改数据，不必重新加载 */
  setData: Dispatch<SetStateAction<T>>;
  loading: boolean;
  /** 已按 errorMessage 转成一句话（服务端故障与网络失败带追踪号）；成功或重新加载时清空 */
  error: string | null;
  /** 立即重新加载（回车搜索、刷新按钮、修改后刷新）；取消进行中的上一次 */
  reload: () => Promise<void>;
}

/**
 * 有筛选或搜索的列表用的加载 Hook：deps 变化时自动加载，reload() 手动加载，都只认最后一次。
 * load 每次渲染取最新的闭包，所以只在回车时才生效的关键字不必放进 deps。
 *
 * 用法：
 *   const list = useLatestQuery((signal) => apiFetch(`/projects?${qs()}`, { signal }),
 *     [statusFilter], { initial: [], errorText: '加载项目失败' });
 */
export function useLatestQuery<T>(
  load: (signal: AbortSignal) => Promise<T>,
  deps: DependencyList,
  options: { initial: T; errorText: string; onData?: (data: T) => void },
): LatestQuery<T> {
  const [data, setData] = useState<T>(options.initial);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(load);
  latest.current = load;
  const opts = useRef(options);
  opts.current = options;
  const requestRef = useRef<LatestRequest | null>(null);
  if (!requestRef.current) requestRef.current = new LatestRequest();
  const request = requestRef.current;

  const reload = useCallback(
    () =>
      request.run((signal) => latest.current(signal), {
        onStart: () => {
          setLoading(true);
          setError(null);
        },
        onData: (next) => {
          setData(next);
          opts.current.onData?.(next);
        },
        onError: (err) => setError(errorMessage(err, opts.current.errorText)),
        onSettled: () => setLoading(false),
      }),
    [request],
  );

  useEffect(() => {
    void reload();
  }, deps);

  useEffect(() => () => request.cancel(), [request]);

  return { data, setData, loading, error, reload };
}
