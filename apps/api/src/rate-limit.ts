/**
 * 进程内的固定窗口限流：同一个键（如客户端 IP）在一个窗口内最多放行 max 次。
 * 只用于防止单个来源刷接口（如前端错误回报），不是安全边界；多进程部署时各进程各算各的。
 */
export interface RateLimiter {
  /** 记一次并返回是否放行。 */
  allow(key: string): boolean;
}

export function createRateLimiter(opts: {
  windowMs: number;
  max: number;
  /** 最多记住多少个键，超出时清空重来，防止被大量伪造的键撑大内存。 */
  maxKeys?: number;
  now?: () => number;
}): RateLimiter {
  const maxKeys = opts.maxKeys ?? 10_000;
  const now = opts.now ?? Date.now;
  const hits = new Map<string, { windowStart: number; count: number }>();

  return {
    allow(key) {
      const t = now();
      const entry = hits.get(key);
      if (!entry || t - entry.windowStart >= opts.windowMs) {
        if (!entry && hits.size >= maxKeys) hits.clear();
        hits.set(key, { windowStart: t, count: 1 });
        return true;
      }
      entry.count += 1;
      return entry.count <= opts.max;
    },
  };
}
