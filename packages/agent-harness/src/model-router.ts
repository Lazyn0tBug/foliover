import { DomainError } from '../../domain/src/common/errors.ts';
import type { ModelConfigRecord } from '../../domain/src/ports/models.ts';
import type { RepositoryContext } from '../../domain/src/ports/repository-context.ts';
import { decryptSecret } from '../../infrastructure/src/security.ts';
import type { CoreMessage, ResolvedModelEndpoint } from './contracts.ts';
import { errorMessage } from '../../domain/src/common/errors.ts';

function toEndpoint(row: ModelConfigRecord): ResolvedModelEndpoint {
  return {
    id: row.id,
    displayName: row.displayName,
    baseUrl: row.baseUrl.replace(/\/+$/, ''),
    apiKey: row.baseUrl.startsWith('mock://') ? 'mock-key' : decryptSecret(row.apiKeyEncrypted),
    modelName: row.modelName,
    defaultParams: row.defaultParams,
    timeoutMs: row.timeoutMs || 60000,
  };
}

/**
 * 本應用所有 AI 工作共用的模型清單：只取啟用中的模型，依優先順序排好
 * （第 1 個是主模型，其餘依序備用）。一個都沒有時丟出錯誤。
 */
export async function resolveModelChain(
  repos: Pick<RepositoryContext, 'models'>,
): Promise<ResolvedModelEndpoint[]> {
  const rows = await repos.models.listModels();
  const chain = rows.filter((row) => row.isActive).map(toEndpoint);
  if (chain.length === 0) {
    throw new DomainError(
      'MODEL_GATEWAY_ERROR',
      '尚未启用任何模型，请联系系统管理员在「模型」中添加并启用',
    );
  }
  return chain;
}

export async function hasActiveModel(repos: Pick<RepositoryContext, 'models'>): Promise<boolean> {
  const rows = await repos.models.listModels();
  return rows.some((row) => row.isActive);
}

export async function testModelEndpointConnectivity(params: {
  baseUrl: string;
  apiKey: string;
  modelName: string;
  timeoutMs?: number;
}): Promise<{ status: 'OK' | 'FAILED'; latencyMs: number; diagnosticMessage: string }> {
  const start = Date.now();
  if (params.baseUrl.startsWith('mock://')) {
    return {
      status: 'OK',
      latencyMs: Date.now() - start + 2,
      diagnosticMessage: '本地离线 Mock 模型适配器连通正常（支持 Tool Calling）',
    };
  }

  const base = params.baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  /** 模型调用超时默认值（毫秒）：未配置 timeoutMs 时使用。 */
  const MODEL_CALL_TIMEOUT_DEFAULT_MS = 15_000;
  /** 模型调用超时上限（毫秒）：即使配置了更长的 timeoutMs 也不会超过它。 */
  const MODEL_CALL_TIMEOUT_MAX_MS = 20_000;

  const timer = setTimeout(
    () => controller.abort(),
    Math.min(params.timeoutMs ?? MODEL_CALL_TIMEOUT_DEFAULT_MS, MODEL_CALL_TIMEOUT_MAX_MS),
  );

  try {
    const endpoint = `${base}/chat/completions`;
    const body = {
      model: params.modelName,
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 1,
      temperature: 0,
    };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        status: 'FAILED',
        latencyMs,
        diagnosticMessage: `HTTP ${res.status}: ${text.slice(0, 200) || res.statusText}`,
      };
    }

    return {
      status: 'OK',
      latencyMs,
      diagnosticMessage: `OpenAI 兼容接口连通成功（首包耗时 ${latencyMs} ms）`,
    };
  } catch (err) {
    return {
      status: 'FAILED',
      latencyMs: Date.now() - start,
      diagnosticMessage: errorMessage(err, '连接失败'),
    };
  } finally {
    clearTimeout(timer);
  }
}

/** 模型调用失败的种类：用来给出看得懂的说明，并记到模型的最近调用结果上。 */
export type ModelCallFailureKind =
  | 'TIMEOUT'
  | 'NETWORK'
  | 'AUTH'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'REJECTED'
  | 'BAD_RESPONSE';

/**
 * 一次模型调用失败。message 是给人看的归类说明（不含模型名，由调用方加上），
 * 原始返回只截取一小段放进 detail，不把整段响应写进日志或界面。
 */
export class ModelCallError extends DomainError {
  readonly kind: ModelCallFailureKind;
  readonly upstreamStatus?: number;

  constructor(kind: ModelCallFailureKind, message: string, upstreamStatus?: number) {
    super('MODEL_GATEWAY_ERROR', message);
    this.name = 'ModelCallError';
    this.kind = kind;
    this.upstreamStatus = upstreamStatus;
  }
}

/** 按 HTTP 状态归类模型网关的错误返回。 */
export function classifyModelHttpError(status: number, bodyText: string): ModelCallError {
  const snippet = bodyText.replace(/\s+/g, ' ').trim().slice(0, 120);
  const withSnippet = (text: string) => (snippet ? `${text}：${snippet}` : text);
  if (status === 401 || status === 403) {
    return new ModelCallError('AUTH', `鉴权失败（HTTP ${status}），请检查密钥`, status);
  }
  if (status === 404) {
    return new ModelCallError('NOT_FOUND', `接口地址或模型标识不存在（HTTP ${status}）`, status);
  }
  if (status === 429) {
    return new ModelCallError('RATE_LIMITED', `被限流或额度已用尽（HTTP ${status}）`, status);
  }
  if (status >= 500) {
    return new ModelCallError('SERVER_ERROR', `模型服务出错（HTTP ${status}）`, status);
  }
  return new ModelCallError('REJECTED', withSnippet(`请求被拒绝（HTTP ${status}）`), status);
}

export interface ChatCompletionResponse {
  content: string;
  toolCalls: Array<{
    id: string;
    name: string;
    argumentsJson: string;
  }>;
  promptTokens: number;
  completionTokens: number;
}

export async function invokeOpenAiCompatibleChat(
  endpoint: ResolvedModelEndpoint,
  messages: CoreMessage[],
  tools: Array<{
    name: string;
    description: string;
    parametersJsonSchema: Record<string, unknown>;
  }>,
): Promise<ChatCompletionResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), endpoint.timeoutMs);
  // 超时会中断 fetch 或读响应体，两处抛出的都是中断错误；按 signal 判断，统一说成超时
  const timeoutError = () =>
    new ModelCallError('TIMEOUT', `超时（${Math.round(endpoint.timeoutMs / 1000)} 秒内没有响应）`);

  try {
    let res: Response;
    try {
      res = await fetch(`${endpoint.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${endpoint.apiKey}`,
        },
        body: JSON.stringify({
          model: endpoint.modelName,
          messages,
          tools: tools.map((t) => ({
            type: 'function',
            function: {
              name: t.name,
              description: t.description,
              parameters: t.parametersJsonSchema,
            },
          })),
          tool_choice: 'auto',
          temperature: endpoint.defaultParams.temperature ?? 0.1,
          max_tokens: endpoint.defaultParams.max_tokens ?? 8192,
        }),
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted) throw timeoutError();
      throw new ModelCallError('NETWORK', `无法连接（${errorMessage(err, '网络错误')}）`);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw classifyModelHttpError(res.status, errText);
    }

    let json: {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{ id: string; function?: { name?: string; arguments?: string } }>;
        };
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    try {
      json = (await res.json()) as typeof json;
    } catch {
      if (controller.signal.aborted) throw timeoutError();
      throw new ModelCallError('BAD_RESPONSE', '返回内容不是有效的 JSON');
    }

    const msg = json.choices?.[0]?.message;
    if (!msg) {
      throw new ModelCallError('BAD_RESPONSE', '返回内容缺少 choices[0].message');
    }
    const toolCalls = (msg.tool_calls ?? []).map((tc, i) => ({
      id: tc.id || `call_${i}`,
      name: tc.function?.name ?? '',
      argumentsJson: tc.function?.arguments ?? '{}',
    }));

    return {
      content: msg.content ?? '',
      toolCalls,
      promptTokens: json.usage?.prompt_tokens ?? 0,
      completionTokens: json.usage?.completion_tokens ?? 0,
    };
  } finally {
    clearTimeout(timer);
  }
}
