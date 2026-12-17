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
    throw new ApiError(
      json?.code ?? 'HTTP_ERROR',
      json?.message ?? `请求失败 (${res.status})`,
      res.status,
      responseTraceId(res, json?.traceId, traceId),
      (json?.data as { details?: unknown } | null)?.details,
    );
  }
  return json.data;
}

export async function apiUpload<T>(path: string, formData: FormData): Promise<T> {
  return apiFetch<T>(path, {
    method: 'POST',
    body: formData,
  });
}

export async function apiSsePost(
  path: string,
  body: unknown,
  handlers: {
    onStage?: (data: { stage: string; detail?: string; traceId?: string }) => void;
    onDone?: (data: any) => void;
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
    const errJson = await res.json().catch(() => null);
    throw new ApiError(
      errJson?.code ?? 'SSE_ERROR',
      errJson?.message ?? '流式请求失败',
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
      const parsed = JSON.parse(dataStr);
      if (eventName === 'stage' || eventName === 'progress') handlers.onStage?.(parsed);
      else if (eventName === 'done') handlers.onDone?.(parsed);
      else if (eventName === 'error') {
        handlers.onError?.(parsed.message ?? '执行失败', parsed.traceId ?? traceId);
      }
    }
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
