import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import {
  isMockModelUrl,
  MODEL_KEY_REENTER_MESSAGE,
  modelKeyMustBeReentered,
} from '../../domain/src/common/model-endpoint.ts';
import { toPublicModelDto } from './admin-shared.ts';
import type { UseCaseContext, ReqBody } from './context.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';

export async function listModels(ctx: UseCaseContext) {
  const { repos } = ctx;
  const rows = await repos.models.listModels();
  return rows.map(toPublicModelDto);
}

export async function createModel(ctx: UseCaseContext, input: { body: ReqBody<'createModel'> }) {
  const { repos, services, actor, traceId, clientIp } = ctx;
  const { displayName, baseUrl, apiKey, modelName, defaultParams, timeoutMs } = input.body;
  if (!displayName || !baseUrl || !apiKey || !modelName) {
    throw new DomainError('VALIDATION_ERROR', '显示名称、接口地址、API Key 与模型标识均不能为空');
  }
  const id = crypto.randomUUID();
  const enc = isMockModelUrl(String(baseUrl)) ? 'mock' : services.encryptSecret(String(apiKey));
  const mask = services.maskApiKey(String(apiKey));

  await repos.runInTx(async (tx) => {
    await tx.models.createModel({
      id,
      displayName: String(displayName).trim(),
      baseUrl: String(baseUrl).trim(),
      apiKeyEncrypted: enc,
      apiKeyMask: mask,
      modelName: String(modelName).trim(),
      defaultParams: defaultParams ?? { temperature: 0.1, max_tokens: 8192 },
      timeoutMs: Number(timeoutMs ?? 60000),
      createdBy: actor.id,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'MODEL_CONFIG_CHANGED',
      targetType: 'AI_MODEL_CONFIG',
      targetId: id,
      diffSnapshot: { displayName, baseUrl, modelName, apiKeyMask: mask },
      clientIp: clientIp,
    });
  });

  const created = await repos.models.findModelById(id);
  return toPublicModelDto(created!);
}

export async function updateModel(
  ctx: UseCaseContext,
  input: { modelId: string; body: ReqBody<'updateModel'> },
) {
  const { repos, services, actor, traceId, clientIp } = ctx;
  const modelId = String(input.modelId);
  const existing = await repos.models.findModelById(modelId);
  if (!existing) {
    throw new DomainError('NOT_FOUND', '未找到模型端点配置');
  }

  const { displayName, baseUrl, apiKey, modelName, defaultParams, timeoutMs, isActive } =
    input.body;
  const nextUrl = baseUrl ? String(baseUrl).trim() : existing.baseUrl;
  const newKey = providedApiKey(apiKey);
  // 换了地址就要重填密钥：已保存的密钥不能被带到新地址（见 model-endpoint.ts）。
  if (!newKey && modelKeyMustBeReentered(existing.baseUrl, nextUrl)) {
    throw new DomainError('VALIDATION_ERROR', MODEL_KEY_REENTER_MESSAGE);
  }
  // 内置离线模型不保存真实密钥；其余地址有新密钥就加密新密钥，否则沿用（此时地址没变）。
  const nextEnc = isMockModelUrl(nextUrl)
    ? 'mock'
    : newKey
      ? services.encryptSecret(newKey)
      : existing.apiKeyEncrypted;
  const nextMask = newKey ? services.maskApiKey(newKey) : existing.apiKeyMask;
  const nextModelName = modelName ?? existing.modelName;
  const nextTimeoutMs = timeoutMs ?? existing.timeoutMs;
  // 影响调用结果的配置改了，最近的失败记录就不再说明问题，清掉重新累计
  const resetCallHealth =
    nextUrl !== existing.baseUrl ||
    Boolean(newKey) ||
    nextModelName !== existing.modelName ||
    nextTimeoutMs !== existing.timeoutMs;

  await repos.runInTx(async (tx) => {
    await tx.models.updateModel(modelId, {
      displayName: displayName ?? existing.displayName,
      baseUrl: nextUrl,
      apiKeyEncrypted: nextEnc,
      apiKeyMask: nextMask,
      modelName: nextModelName,
      defaultParams: defaultParams ?? existing.defaultParams,
      timeoutMs: nextTimeoutMs,
      isActive: typeof isActive === 'boolean' ? isActive : existing.isActive,
      updatedBy: actor.id,
      resetCallHealth,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'MODEL_CONFIG_CHANGED',
      targetType: 'AI_MODEL_CONFIG',
      targetId: modelId,
      diffSnapshot: {
        displayName: displayName ?? existing.displayName,
        isActive: isActive ?? existing.isActive,
        baseUrl: nextUrl,
        modelName: modelName ?? existing.modelName,
        apiKeyChanged: Boolean(newKey),
        apiKeyMask: nextMask,
      },
      clientIp: clientIp,
    });
  });

  const updated = await repos.models.findModelById(modelId);
  return toPublicModelDto(updated!);
}

export async function testModel(
  ctx: UseCaseContext,
  input: { modelId: string; body: ReqBody<'testModel'> },
) {
  const { repos, services } = ctx;
  const modelId = String(input.modelId);
  const existing = await repos.models.findModelById(modelId);
  if (!existing) {
    throw new DomainError('NOT_FOUND', '未找到模型端点');
  }

  const body = input.body;
  const baseUrl = body.baseUrl ? String(body.baseUrl).trim() : existing.baseUrl;
  const newKey = providedApiKey(body.apiKey);
  // 与修改相同：测试别的地址必须同时给出密钥，否则就是把已保存的密钥发给那个地址。
  if (!newKey && modelKeyMustBeReentered(existing.baseUrl, baseUrl)) {
    throw new DomainError('VALIDATION_ERROR', MODEL_KEY_REENTER_MESSAGE);
  }
  const apiKey = isMockModelUrl(baseUrl)
    ? 'mock'
    : (newKey ?? services.decryptSecret(existing.apiKeyEncrypted));
  const modelName = body.modelName ? String(body.modelName).trim() : existing.modelName;

  const probe = await services.testModelEndpointConnectivity({
    baseUrl,
    apiKey,
    modelName,
    timeoutMs: existing.timeoutMs,
  });

  // 只有测的就是已保存的配置时，结果才记到这个模型上；试填的地址、密钥或模型标识测通了，
  // 不代表已保存的配置能用。
  const testedSavedConfig =
    !newKey && baseUrl === existing.baseUrl && modelName === existing.modelName;
  if (testedSavedConfig) {
    await repos.models.recordModelTestResult(modelId, probe.status, probe.latencyMs);
  }

  return probe;
}

export async function deleteModel(ctx: UseCaseContext, input: { modelId: string }) {
  const { repos, actor, traceId, clientIp } = ctx;
  const modelId = String(input.modelId);
  const existing = await repos.models.findModelById(modelId);
  if (!existing) {
    throw new DomainError('NOT_FOUND', '未找到模型端点');
  }
  await repos.runInTx(async (tx) => {
    await tx.models.deleteModel(modelId);
    const rest = await tx.models.listModels();
    await tx.models.reorderModels(
      rest.map((m) => m.id),
      actor.id,
    );
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'MODEL_CONFIG_CHANGED',
      targetType: 'AI_MODEL_CONFIG',
      targetId: modelId,
      diffSnapshot: {
        deleted: true,
        displayName: existing.displayName,
        modelName: existing.modelName,
      },
      clientIp: clientIp,
    });
  });
  return { id: modelId, deleted: true };
}

export async function reorderModels(
  ctx: UseCaseContext,
  input: { body: ReqBody<'reorderModels'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const { orderedIds } = input.body;
  const existing = await repos.models.listModels();
  const known = new Set(existing.map((m) => m.id));
  if (orderedIds.length !== existing.length || orderedIds.some((id) => !known.has(id))) {
    throw new DomainError('VALIDATION_ERROR', '排序需要包含全部模型，且不能有未知的模型');
  }
  await repos.runInTx(async (tx) => {
    await tx.models.reorderModels(orderedIds, actor.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'MODEL_CONFIG_CHANGED',
      targetType: 'AI_MODEL_CONFIG',
      targetId: orderedIds[0]!,
      diffSnapshot: { orderedIds },
      clientIp: clientIp,
    });
  });
  const rows = await repos.models.listModels();
  return rows.map(toPublicModelDto);
}

/** 请求里给了非空白的 API Key 时返回它，否则返回 null（空串与只有空白都算没给）。 */
function providedApiKey(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}
