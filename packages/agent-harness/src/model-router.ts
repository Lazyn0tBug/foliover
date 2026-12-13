import { DomainError } from '../../domain/src/common/errors.ts';
import type { CapabilityType } from '../../domain/src/common/types.ts';
import type { V5RepositoryContext } from '../../domain/src/ports/v5-repositories.ts';
import { decryptSecret } from '../../infrastructure/src/security.ts';
import type { CoreMessage, ResolvedModelEndpoint } from './contracts.ts';

export async function resolveAgentEndpoints(
  repos: Pick<V5RepositoryContext, 'admin'>,
  agentType: string,
  requiredCapability: CapabilityType,
): Promise<{ primary?: ResolvedModelEndpoint; fallback?: ResolvedModelEndpoint }> {
  const route = await repos.admin.findAgentRoute(agentType);

  if (!route) {
    throw new DomainError('MODEL_GATEWAY_ERROR', `未找到智能体场景路由配置: ${agentType}`);
  }

  const loadEndpoint = async (
    id: string | null | undefined,
  ): Promise<ResolvedModelEndpoint | undefined> => {
    if (!id) return undefined;
    const row = await repos.admin.findModelById(id);
    if (!row || !row.isActive || row.capabilityType !== requiredCapability) {
      return undefined;
    }
    const apiKey = row.baseUrl.startsWith('mock://')
      ? 'mock-key'
      : decryptSecret(row.apiKeyEncrypted);
    return {
      id: row.id,
      displayName: row.displayName,
      capabilityType: row.capabilityType,
      baseUrl: row.baseUrl.replace(/\/+$/, ''),
      apiKey,
      modelName: row.modelName,
      defaultParams: row.defaultParams,
      timeoutMs: row.timeoutMs || 60000,
    };
  };

  const primary = await loadEndpoint(route.primaryModelId);
  const fallback = await loadEndpoint(route.fallbackModelId);
  if (!primary && !fallback) {
    throw new DomainError(
      'MODEL_GATEWAY_ERROR',
      `场景 ${agentType} 尚未配置可用的 ${requiredCapability} 模型端点，请联系系统管理员配置`,
    );
  }

  return { primary, fallback };
}

export async function hasActiveAgentEndpoint(
  repos: Pick<V5RepositoryContext, 'admin'>,
  agentType: string,
  requiredCapability: CapabilityType,
): Promise<boolean> {
  const route = await repos.admin.findAgentRoute(agentType);
  if (!route) return false;
  for (const id of [route.primaryModelId, route.fallbackModelId]) {
    if (!id) continue;
    const row = await repos.admin.findModelById(id);
    if (row && row.isActive && row.capabilityType === requiredCapability) {
      return true;
    }
  }
  return false;
}

export async function testModelEndpointConnectivity(params: {
  baseUrl: string;
  apiKey: string;
  modelName: string;
  capabilityType: CapabilityType;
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
    const endpoint =
      params.capabilityType === 'EMBEDDING' ? `${base}/embeddings` : `${base}/chat/completions`;
    const body =
      params.capabilityType === 'EMBEDDING'
        ? { model: params.modelName, input: 'ping' }
        : {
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
      diagnosticMessage: err instanceof Error ? err.message : '连接失败',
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
