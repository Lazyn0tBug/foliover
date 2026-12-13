import type { ModelConfigRecord } from '../../domain/src/ports/repositories.ts';

export function toPublicModelDto(m: ModelConfigRecord) {
  return {
    id: m.id,
    displayName: m.displayName,
    providerType: m.providerType,
    priority: m.priority,
    baseUrl: m.baseUrl,
    apiKeyMask: m.apiKeyMask,
    modelName: m.modelName,
    defaultParams: m.defaultParams,
    timeoutMs: m.timeoutMs,
    isActive: m.isActive,
    lastTestedAt: m.lastTestedAt ?? null,
    lastTestStatus: m.lastTestStatus ?? null,
    lastTestLatencyMs: m.lastTestLatencyMs ?? null,
    createdAt: m.createdAt,
  };
}

export function maskScoresRecursively(obj: unknown): any {
  if (Array.isArray(obj)) return obj.map(maskScoresRecursively);
  if (!obj || typeof obj !== 'object') return obj;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (/score|avg|final|pass|comment|verdict|metric/i.test(k)) {
      out[k] = '[MASKED_FOR_SYS_ADMIN]';
    } else {
      out[k] = maskScoresRecursively(v);
    }
  }
  return out;
}
