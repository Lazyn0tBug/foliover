export interface ApiEnvelope<T> {
  code: string;
  message: string;
  data: T;
  traceId: string;
}

export class ApiError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  readonly traceId?: string;
  readonly details?: unknown;

  constructor(
    code: string,
    message: string,
    httpStatus: number,
    traceId?: string,
    details?: unknown,
  ) {
    super(message);
    this.code = code;
    this.httpStatus = httpStatus;
    this.traceId = traceId;
    this.details = details;
  }
}

/** 每次请求在前端生成的追踪号，经 X-Trace-Id 发给服务端；服务端沿用它写日志。 */
export function newTraceId(): string {
  return crypto.randomUUID();
}

/** 网络不通、服务未启动、被代理挡下等拿不到响应的情况。 */
function networkError(traceId: string): ApiError {
  return new ApiError('NETWORK_ERROR', '网络连接失败，请检查网络后重试', 0, traceId);
}

/** 服务端返回的追踪号优先（与日志一致），没有时用本次请求自己生成的。 */
function responseTraceId(res: Response, bodyTraceId: unknown, sent: string): string {
  if (typeof bodyTraceId === 'string' && bodyTraceId) return bodyTraceId;
  return res.headers.get('X-Trace-Id') ?? sent;
}

// In-memory session token fallback (used alongside HttpOnly cookie for strict iframe compatibility; never stored in localStorage)
let memorySessionToken: string | null = null;

export function setMemorySessionToken(token: string | null) {
  memorySessionToken = token;
}

export function getMemorySessionToken(): string | null {
  return memorySessionToken;
}

/**
 * 会话失效通知。
 *
 * 服务端对过期、被注销（他处退出、改密码、管理员重置或禁用）的会话一律回 401。
 * 以前每个页面各自把 401 当普通错误显示，用户停在原页面、看不出要重新登录。
 * 现在 apiFetch / apiDownload / apiSsePost 收到 401 时先通知订阅者（App 据此切回登录页），
 * 再照常抛 ApiError，调用方原有的错误处理不变。
 *
 * 登录与退出接口不算：登录的 401 是「账号或密码错误」，退出时会话本来就要结束。
 */
type SessionExpiredListener = (message: string) => void;
const sessionExpiredListeners = new Set<SessionExpiredListener>();
const SESSION_EXPIRY_EXEMPT_PATHS = new Set(['/auth/login', '/auth/logout']);

/** 订阅会话失效；返回取消订阅的函数。 */
export function onSessionExpired(listener: SessionExpiredListener): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

/** 收到响应后调用：是 401 且不是登录、退出接口时通知订阅者。导出供测试。 */
export function reportSessionExpiry(path: string, httpStatus: number, message: string): void {
  if (httpStatus !== 401) return;
  const bare = path.split('?')[0];
  if (SESSION_EXPIRY_EXEMPT_PATHS.has(bare)) return;
  for (const listener of sessionExpiredListeners) listener(message);
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers ?? {});
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memorySessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  }
  const traceId = newTraceId();
  headers.set('X-Trace-Id', traceId);

  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      ...init,
      headers,
      credentials: 'include',
    });
  } catch (err) {
    // 调用方主动取消的请求原样抛出，交给调用方判断
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw networkError(traceId);
  }

  // 204 无内容（如释放修改锁、废弃评审）
  if (res.status === 204) return undefined as T;
  const json = (await res.json().catch(() => null)) as ApiEnvelope<T> | null;
  if (!res.ok || !json) {
    const message = json?.message ?? `请求失败 (${res.status})`;
    reportSessionExpiry(path, res.status, message);
    throw new ApiError(
      json?.code ?? 'HTTP_ERROR',
      message,
      res.status,
      responseTraceId(res, json?.traceId, traceId),
      (json?.data as { details?: unknown } | null)?.details,
    );
  }
  return json.data;
}

/** 从 Content-Disposition 取文件名：优先 RFC 5987 的 filename*=UTF-8''…，其次 filename="…"。 */
export function fileNameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      // 编码不合法时退回下一种写法
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  return plain ? plain[1].trim() : fallback;
}

/**
 * 下载文件（如评审结果导出）：用 fetch 带上会话（Cookie 与内存中的 Bearer 令牌），
 * 拿到文件后交给浏览器保存。出错时抛 ApiError，调用方能在页面上提示，
 * 而不是像 <a href> 那样把浏览器带到一页 JSON 错误上；iframe 内 Cookie 受限时也能下载。
 */
export async function apiDownload(path: string, fallbackName: string): Promise<void> {
  const headers = new Headers();
  if (memorySessionToken) headers.set('Authorization', `Bearer ${memorySessionToken}`);
  const traceId = newTraceId();
  headers.set('X-Trace-Id', traceId);

  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { headers, credentials: 'include' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw networkError(traceId);
  }
  if (!res.ok) {
    const json = (await res.json().catch(() => null)) as ApiEnvelope<unknown> | null;
    const message = json?.message ?? `下载失败 (${res.status})`;
    reportSessionExpiry(path, res.status, message);
    throw new ApiError(
      json?.code ?? 'HTTP_ERROR',
      message,
      res.status,
      responseTraceId(res, json?.traceId, traceId),
    );
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileNameFromDisposition(res.headers.get('Content-Disposition'), fallbackName);
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    // 稍后释放，给浏览器开始保存留出时间
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

export async function apiUpload<T>(path: string, formData: FormData): Promise<T> {
  return apiFetch<T>(path, {
    method: 'POST',
    body: formData,
  });
}

/** 流式请求（Server-Sent Events）：progress / stage 事件报进度，done 事件带结果（类型由调用处给出）。 */
export async function apiSsePost<TDone>(
  path: string,
  body: unknown,
  handlers: {
    onStage?: (data: { stage: string; detail?: string; traceId?: string }) => void;
    onDone?: (data: TDone) => void;
    /** 流中途出错：message 是服务端给的提示，traceId 用于对日志（界面上用 withTraceId 附在提示后）。 */
    onError?: (message: string, traceId?: string) => void;
  },
): Promise<void> {
  const traceId = newTraceId();
  const headers = new Headers({ 'Content-Type': 'application/json', 'X-Trace-Id': traceId });
  if (memorySessionToken) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  }

  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      credentials: 'include',
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw networkError(traceId);
  }

  if (!res.ok || !res.body) {
    const errJson = (await res.json().catch(() => null)) as ApiEnvelope<unknown> | null;
    const message = errJson?.message ?? '流式请求失败';
    reportSessionExpiry(path, res.status, message);
    throw new ApiError(
      errJson?.code ?? 'SSE_ERROR',
      message,
      res.status,
      responseTraceId(res, errJson?.traceId, traceId),
    );
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() ?? '';

    for (const chunk of chunks) {
      const lines = chunk.split('\n');
      let eventName = 'message';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;
      const parsed: unknown = JSON.parse(dataStr);
      if (eventName === 'stage' || eventName === 'progress') {
        handlers.onStage?.(parsed as { stage: string; detail?: string; traceId?: string });
      } else if (eventName === 'done') handlers.onDone?.(parsed as TDone);
      else if (eventName === 'error') {
        const e = parsed as { message?: string; traceId?: string };
        handlers.onError?.(e.message ?? '执行失败', e.traceId ?? traceId);
      }
    }
  }
}

/**
 * 解析服务端返回的时间。服务端统一回 ISO 8601 UTC；为兼容旧数据，不带时区的
 * `YYYY-MM-DD HH:MM:SS`（SQLite 写法，实际是 UTC）也按 UTC 解析，而不是按浏览器本地时区。
 * 解析不了时返回 null。
 */
export function parseServerTime(value?: string | null): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  const noZone = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(trimmed);
  const d = new Date(noZone ? `${trimmed.replace(' ', 'T')}Z` : trimmed);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 本地时区的「年-月-日 时:分」；空值显示「—」，解析不了原样显示。 */
export function formatDateTime(iso?: string | null, options?: { seconds?: boolean }): string {
  if (!iso) return '—';
  const d = parseServerTime(iso);
  if (!d) return iso;
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    ...(options?.seconds ? { second: '2-digit' } : {}),
    hour12: false,
  });
}

/** 本地时区的日期（年-月-日）。不要用 `iso.slice(0, 10)`：那是 UTC 日期，东京 0~9 点会差一天。 */
export function formatDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = parseServerTime(iso);
  if (!d) return iso;
  return d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
}
