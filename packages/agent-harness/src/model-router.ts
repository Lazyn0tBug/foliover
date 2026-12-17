import { DomainError } from '../../domain/src/common/errors.ts';
import type { ModelConfigRecord } from '../../domain/src/ports/repositories.ts';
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
  repos: Pick<RepositoryContext, 'admin'>,
): Promise<ResolvedModelEndpoint[]> {
  const rows = await repos.admin.listModels();
  const chain = rows.filter((row) => row.isActive).map(toEndpoint);
  if (chain.length === 0) {
    throw new DomainError(
      'MODEL_GATEWAY_ERROR',
      '尚未启用任何模型，请联系系统管理员在「模型」中添加并启用',
    );
  }
  return chain;
}

export async function hasActiveModel(repos: Pick<RepositoryContext, 'admin'>): Promise<boolean> {
  const rows = await repos.admin.listModels();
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
  const timer = setTimeout(() => controller.abort(), Math.min(params.timeoutMs ?? 15000, 20000));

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

  try {
    const res = await fetch(`${endpoint.baseUrl}/chat/completions`, {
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

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new DomainError(
        'MODEL_GATEWAY_ERROR',
        `模型网关返回 ${res.status}: ${errText.slice(0, 200)}`,
      );
    }

    const json = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{ id: string; function?: { name?: string; arguments?: string } }>;
        };
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    const msg = json.choices?.[0]?.message;
    const toolCalls = (msg?.tool_calls ?? []).map((tc, i) => ({
      id: tc.id || `call_${i}`,
      name: tc.function?.name ?? '',
      argumentsJson: tc.function?.arguments ?? '{}',
    }));

    return {
      content: msg?.content ?? '',
      toolCalls,
      promptTokens: json.usage?.prompt_tokens ?? 0,
      completionTokens: json.usage?.completion_tokens ?? 0,
    };
  } finally {
    clearTimeout(timer);
  }
}
