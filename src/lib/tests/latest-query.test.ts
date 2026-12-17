import { describe, expect, test } from 'bun:test';
import { LatestRequest, isAbortError } from '../latest-query.ts';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function recorder() {
  const events: string[] = [];
  return {
    events,
    handlers: {
      onStart: () => events.push('start'),
      onData: (d: unknown) => events.push(`data:${String(d)}`),
      onError: (e: unknown) => events.push(`error:${e instanceof Error ? e.message : String(e)}`),
      onSettled: () => events.push('settled'),
    },
  };
}

describe('列表加载只认最后一次请求', () => {
  test('先发的请求晚到：结果被丢弃，也不提前结束加载中', async () => {
    const req = new LatestRequest();
    const { events, handlers } = recorder();
    const first = deferred<string>();
    const second = deferred<string>();
    const signals: AbortSignal[] = [];
    const p1 = req.run((s) => (signals.push(s), first.promise), handlers);
    const p2 = req.run((s) => (signals.push(s), second.promise), handlers);
    expect(signals[0]!.aborted).toBe(true);
    expect(signals[1]!.aborted).toBe(false);
    second.resolve('新');
    await p2;
    first.resolve('旧');
    await p1;
    expect(events).toEqual(['start', 'start', 'data:新', 'settled']);
  });

  test('被取消的请求抛出的 AbortError 不算出错；最新请求的错误照常回报', async () => {
    const req = new LatestRequest();
    const { events, handlers } = recorder();
    const p1 = req.run(
      (s) =>
        new Promise<string>((_, reject) => {
          s.addEventListener('abort', () =>
            reject(new DOMException('The operation was aborted.', 'AbortError')),
          );
        }),
      handlers,
    );
    const p2 = req.run(async () => {
      throw new Error('服务端出错');
    }, handlers);
    await Promise.all([p1, p2]);
    expect(events).toEqual(['start', 'start', 'error:服务端出错', 'settled']);
  });

  test('旧请求的普通错误晚到也被丢弃', async () => {
    const req = new LatestRequest();
    const { events, handlers } = recorder();
    const first = deferred<string>();
    const p1 = req.run(() => first.promise, handlers);
    const p2 = req.run(async () => 'ok', handlers);
    await p2;
    first.reject(new Error('旧的失败'));
    await p1;
    expect(events).toEqual(['start', 'start', 'data:ok', 'settled']);
  });

  test('cancel 之后迟到的结果一律不写回（页面已卸载）', async () => {
    const req = new LatestRequest();
    const { events, handlers } = recorder();
    const first = deferred<string>();
    let signal: AbortSignal | undefined;
    const p = req.run((s) => ((signal = s), first.promise), handlers);
    req.cancel();
    expect(signal!.aborted).toBe(true);
    first.resolve('迟到');
    await p;
    expect(events).toEqual(['start']);
  });

  test('isAbortError 只认取消', () => {
    expect(isAbortError(new DOMException('x', 'AbortError'))).toBe(true);
    expect(isAbortError(new Error('Failed to fetch'))).toBe(false);
    expect(isAbortError('AbortError')).toBe(false);
  });
});
