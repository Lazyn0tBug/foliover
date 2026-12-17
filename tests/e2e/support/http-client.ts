/**
 * 端到端测试的接口客户端：带登录态（Cookie 或 Bearer）发请求，按统一信封解析返回。
 */

export interface ApiEnvelope<T = any> {
  code: string;
  message: string;
  data: T;
  traceId: string;
}

export class CookieHttpClient {
  private cookiePair = '';
  public lastSetCookie = '';
  public bearerToken = '';

  constructor(private readonly baseUrl: string) {}

  private originUrl(): string {
    return new URL(this.baseUrl).origin;
  }

  async requestRaw(
    apiPath: string,
    init: {
      method?: string;
      headers?: Record<string, string>;
      body?: any;
      authMode?: 'cookie' | 'bearer' | 'none';
      omitDefaultOrigin?: boolean;
    } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {
      ...init.headers,
    };
    const method = init.method ?? 'GET';
    const isMutating =
      method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
    if (isMutating && !init.omitDefaultOrigin && !headers.Origin && !headers.Referer) {
      headers.Origin = this.originUrl();
    }
    const mode = init.authMode ?? 'cookie';
    if (mode === 'cookie' && this.cookiePair) {
      headers.Cookie = this.cookiePair;
    } else if (mode === 'bearer' && this.bearerToken) {
      headers.Authorization = `Bearer ${this.bearerToken}`;
    }

    const res = await fetch(`${this.baseUrl}${apiPath}`, {
      method,
      headers,
      body: init.body,
    });

    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      this.lastSetCookie = setCookie;
      const firstPart = setCookie.split(';')[0]?.trim() ?? '';
      if (firstPart.startsWith('foliover_session=')) {
        const val = firstPart.slice('foliover_session='.length);
        this.cookiePair = val ? firstPart : '';
      }
    }
    return res;
  }

  async json<T = any>(
    apiPath: string,
    init: {
      method?: string;
      jsonBody?: unknown;
      headers?: Record<string, string>;
      authMode?: 'cookie' | 'bearer' | 'none';
      omitDefaultOrigin?: boolean;
    } = {},
  ): Promise<{ status: number; body: ApiEnvelope<T>; res: Response }> {
    const headers: Record<string, string> = { ...init.headers };
    let body: string | undefined;
    if (init.jsonBody !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(init.jsonBody);
    }
    const res = await this.requestRaw(apiPath, {
      method: init.method ?? (init.jsonBody !== undefined ? 'POST' : 'GET'),
      headers,
      body,
      authMode: init.authMode,
      omitDefaultOrigin: init.omitDefaultOrigin,
    });
    const parsed = (await res.json()) as ApiEnvelope<T>;
    return { status: res.status, body: parsed, res };
  }

  async login(
    username: string,
    password: string,
  ): Promise<{ status: number; body: ApiEnvelope<any>; res: Response }> {
    const r = await this.json('/api/v1/auth/login', {
      method: 'POST',
      jsonBody: { username, password },
      authMode: 'none',
    });
    if (r.status === 200 && r.body.data?.sessionToken) {
      this.bearerToken = r.body.data.sessionToken;
    }
    return r;
  }
}
