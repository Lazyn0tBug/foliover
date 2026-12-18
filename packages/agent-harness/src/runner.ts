import crypto from 'node:crypto';
import { z } from 'zod';
import type { RepositoryContext } from '../../domain/src/ports/repository-context.ts';
import type {
  AgentTaskSpec,
  CoreMessage,
  HarnessContext,
  RegisteredTool,
  ResolvedModelEndpoint,
} from './contracts.ts';
import { invokeOpenAiCompatibleChat, ModelCallError, resolveModelChain } from './model-router.ts';
import { DomainError, errorMessage } from '../../domain/src/common/errors.ts';
import { log } from '../../infrastructure/src/logger.ts';

export type MockModelResponder = (
  messages: CoreMessage[],
  tools: RegisteredTool[],
  ctx: HarnessContext,
) => Promise<{
  content: string;
  toolCalls: Array<{ id: string; name: string; argumentsJson: string }>;
}>;

export interface HarnessRunResult<TOutput> {
  traceRecordId: string;
  status: 'SUCCEEDED' | 'DEGRADED' | 'FAILED';
  output?: TOutput;
  assistantMessage: string;
  errors: string[];
  fallbackUsed: boolean;
  stepsCount: number;
  appliedTools: string[];
  /** 最后实际使用的模型（换过备用模型时为备用模型）。 */
  modelName: string;
}

export async function executeHarnessTask<TInput, TOutput>(params: {
  repos: Pick<RepositoryContext, 'models' | 'traces'>;
  spec: AgentTaskSpec<TInput, TOutput>;
  input: TInput;
  ctx: HarnessContext;
  mockResponder?: MockModelResponder;
}): Promise<HarnessRunResult<TOutput>> {
  const { repos, spec, input, ctx, mockResponder } = params;
  const startTime = Date.now();
  const traceRecordId = crypto.randomUUID();

  // Pillar 3: Physical permission gate (only READ_ONLY & DRAFT_WRITE permitted)
  for (const t of spec.tools) {
    if (t.permissionLevel !== 'READ_ONLY' && t.permissionLevel !== 'DRAFT_WRITE') {
      throw new Error(`工具 ${t.name} 声明了非法权限等级 ${String(t.permissionLevel)}`);
    }
  }

  spec.onStageProgress?.('ANALYZING', '正在选择模型与装配上下文');

  // 全應用共用一份模型清單：從主模型開始，失敗或逾時就依序換下一個。
  const modelChain = await resolveModelChain(repos);
  const runLog = log.child({
    component: 'agent',
    traceId: ctx.traceId,
    agentType: spec.agentType,
    traceRecordId,
  });
  let chainIndex = 0;
  let activeEndpoint: ResolvedModelEndpoint = modelChain[0]!;
  let fallbackUsed = false;
  // 本次执行里每个失败过的模型与原因，全部失败时一并告诉用户
  const failedAttempts: Array<{ displayName: string; reason: string }> = [];
  // 成功只在每个模型第一次成功时记一笔，避免每一步都写库
  const okRecorded = new Set<string>();
  const recordCallOutcome = async (
    endpoint: ResolvedModelEndpoint,
    outcome: { ok: true } | { ok: false; error: string },
  ): Promise<void> => {
    if (outcome.ok && okRecorded.has(endpoint.id)) return;
    try {
      await repos.models.recordModelCallOutcome(endpoint.id, outcome);
      if (outcome.ok) okRecorded.add(endpoint.id);
    } catch (err) {
      // 记不下调用结果不影响本次执行
      runLog.warn('model.health_write_failed', { modelId: endpoint.id, err });
    }
  };

  const assembled = await spec.assembleContext(input, ctx);
  const messages: CoreMessage[] = [
    { role: 'system', content: assembled.systemPrompt },
    ...assembled.messages,
  ];

  await repos.traces.createRunTrace({
    id: traceRecordId,
    traceId: ctx.traceId,
    agentType: spec.agentType,
    businessRefId: spec.businessRefId ?? null,
    triggeredBy: ctx.actorId ?? null,
    modelConfigId: activeEndpoint.id,
    modelName: activeEndpoint.modelName,
    skillPackageId: spec.skillPackageId ?? null,
    ontologyVersion: spec.ontologyVersion ?? null,
    inputSnapshot: assembled.inputSnapshot,
  });

  const toolMap = new Map(spec.tools.map((t) => [t.name, t]));
  const openAiToolDefs = spec.tools.map((t) => ({
    name: t.name,
    description: t.description,
    parametersJsonSchema: z.toJSONSchema(t.parameters) as Record<string, unknown>,
  }));

  const stepsLog: Array<Record<string, unknown>> = [];
  const appliedTools: string[] = [];
  let promptTokens = 0;
  let completionTokens = 0;
  let retryCount = 0;
  let lastAssistantMessage = '';
  let finalVerifiedOutput: TOutput | undefined;
  let finalErrors: string[] = [];
  let status: 'SUCCEEDED' | 'DEGRADED' | 'FAILED' = 'FAILED';
  let fatalError: unknown;
  // 写执行记录失败不能盖掉本次结果（finally 里抛错会吞掉返回值），只记日志
  const writeRunTrace = async (
    id: string,
    patch: Parameters<typeof repos.traces.completeRunTrace>[1],
  ): Promise<void> => {
    try {
      await repos.traces.completeRunTrace(id, patch);
    } catch (err) {
      runLog.error('agent.trace_write_failed', { err });
    }
  };

  try {
    for (let step = 0; step < spec.maxSteps; step++) {
      let modelResp;
      for (;;) {
        try {
          if (activeEndpoint.baseUrl.startsWith('mock://') && mockResponder) {
            const mockRes = await mockResponder(messages, spec.tools, ctx);
            modelResp = { ...mockRes, promptTokens: 180, completionTokens: 120 };
          } else {
            modelResp = await invokeOpenAiCompatibleChat(activeEndpoint, messages, openAiToolDefs);
          }
          await recordCallOutcome(activeEndpoint, { ok: true });
          break;
        } catch (err) {
          const reason = errorMessage(err, '调用失败');
          runLog.warn('model.call_failed', {
            step,
            modelId: activeEndpoint.id,
            model: activeEndpoint.modelName,
            kind: err instanceof ModelCallError ? err.kind : 'OTHER',
            upstreamStatus: err instanceof ModelCallError ? err.upstreamStatus : undefined,
            reason,
          });
          await recordCallOutcome(activeEndpoint, { ok: false, error: reason });
          failedAttempts.push({ displayName: activeEndpoint.displayName, reason });
          const next = modelChain[chainIndex + 1];
          if (!next) throw allModelsFailedError(failedAttempts);
          runLog.warn('model.fallback', {
            step,
            fromModelId: activeEndpoint.id,
            fromModel: activeEndpoint.modelName,
            toModelId: next.id,
            toModel: next.modelName,
            err,
          });
          chainIndex += 1;
          fallbackUsed = true;
          stepsLog.push({
            step,
            event: 'FALLBACK_SWITCH',
            fromModelId: activeEndpoint.id,
            toModelId: next.id,
            reason,
          });
          spec.onStageProgress?.(
            'ANALYZING',
            `模型 ${activeEndpoint.displayName} 不可用，改用 ${next.displayName}`,
          );
          activeEndpoint = next;
        }
      }

      promptTokens += modelResp.promptTokens;
      completionTokens += modelResp.completionTokens;
      if (modelResp.content) {
        lastAssistantMessage = modelResp.content;
      }

      if (modelResp.toolCalls.length > 0) {
        messages.push({
          role: 'assistant',
          content: modelResp.content || '',
          tool_calls: modelResp.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: tc.argumentsJson },
          })),
        });

        for (const tc of modelResp.toolCalls) {
          const tool = toolMap.get(tc.name);
          if (!tool) {
            const errMsg = `未知工具: ${tc.name}`;
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.name,
              content: JSON.stringify({ error: errMsg }),
            });
            stepsLog.push({ step, tool: tc.name, error: errMsg });
            continue;
          }

          // 参数不是合法 JSON 时不再当作 {} 去执行：把错误交还模型让它重发，并留下记录
          let parsedParams: unknown;
          try {
            parsedParams = JSON.parse(tc.argumentsJson);
          } catch (err) {
            const errMsg = `工具参数不是合法的 JSON：${errorMessage(err)}`;
            runLog.warn('agent.tool_args_invalid', {
              step,
              tool: tc.name,
              argumentsLength: tc.argumentsJson.length,
              err,
            });
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.name,
              content: JSON.stringify({ error: errMsg }),
            });
            stepsLog.push({ step, tool: tc.name, validationError: errMsg });
            continue;
          }

          const zodCheck = tool.parameters.safeParse(parsedParams);
          if (!zodCheck.success) {
            const errMsg = zodCheck.error.issues
              .map((i) => `${i.path.join('.')}: ${i.message}`)
              .join('; ');
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.name,
              content: JSON.stringify({ error: errMsg }),
            });
            stepsLog.push({ step, tool: tc.name, validationError: errMsg });
            continue;
          }

          const result = await tool.execute(zodCheck.data, ctx);
          appliedTools.push(tc.name);
          spec.onStageProgress?.('TOOL_EXECUTED', `已执行工具 ${tc.name}`);
          stepsLog.push({ step, tool: tc.name, params: zodCheck.data, resultSummary: 'ok' });
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.name,
            content: JSON.stringify(result),
          });
        }
        continue;
      }

      // No more tool calls: run Verify-and-Repair
      spec.onStageProgress?.('VERIFYING', '正在执行确定性规则校验');
      const verify = await spec.verifyOutput(ctx.draftState, ctx);
      if (verify.valid) {
        finalVerifiedOutput = verify.data;
        finalErrors = [];
        status = 'SUCCEEDED';
        break;
      }

      finalErrors = verify.errors;
      if (retryCount >= spec.maxRepairRetries) {
        status = 'DEGRADED';
        finalVerifiedOutput = ctx.draftState as TOutput;
        break;
      }

      retryCount++;
      stepsLog.push({ step, event: 'VERIFY_FAILED_REPAIR', errors: verify.errors });
      messages.push({
        role: 'user',
        content: `确定性校验未通过，请调用工具修复以下问题：\n${verify.errors.map((e, i) => `${i + 1}. ${e}`).join('\n')}`,
      });
    }

    if (status === 'FAILED' && finalErrors.length === 0) {
      const verify = await spec.verifyOutput(ctx.draftState, ctx);
      if (verify.valid) {
        status = 'SUCCEEDED';
        finalVerifiedOutput = verify.data;
      } else {
        status = 'DEGRADED';
        finalErrors = verify.errors;
        finalVerifiedOutput = ctx.draftState as TOutput;
      }
    }
  } catch (err) {
    status = 'FAILED';
    fatalError = err;
    finalErrors = [errorMessage(err, '智能体执行异常')];
    stepsLog.push({ event: 'FATAL_ERROR', message: finalErrors[0] });
  } finally {
    const latencyMs = Date.now() - startTime;
    const summary = {
      status,
      model: activeEndpoint.modelName,
      fallbackUsed,
      steps: stepsLog.length,
      retryCount,
      promptTokens,
      completionTokens,
      latencyMs,
    };
    if (status === 'FAILED') {
      runLog.error('agent.run_failed', { ...summary, errors: finalErrors, err: fatalError });
    } else if (status === 'DEGRADED') {
      runLog.warn('agent.run_degraded', { ...summary, errors: finalErrors });
    } else {
      runLog.info('agent.run_completed', summary);
    }
    await writeRunTrace(traceRecordId, {
      status,
      steps: stepsLog,
      outputPayload: {
        output: finalVerifiedOutput,
        errors: finalErrors,
        assistantMessage: lastAssistantMessage,
      },
      retryCount,
      promptTokens,
      completionTokens,
      latencyMs,
      modelConfigId: activeEndpoint.id,
      modelName: activeEndpoint.modelName,
    });
  }

  return {
    traceRecordId,
    status,
    output: finalVerifiedOutput,
    assistantMessage: lastAssistantMessage,
    errors: finalErrors,
    fallbackUsed,
    stepsCount: stepsLog.length,
    appliedTools,
    modelName: activeEndpoint.modelName,
  };
}

/**
 * 本次执行里能用的模型都失败了：把每个模型的失败原因合成一句给用户，
 * 例如「模型「主」超时（60 秒内没有响应）；「备用」鉴权失败（HTTP 401），请检查密钥」。
 * 已经换过的模型不在本次执行里重试（见 docs/05_ai_harness.md）。
 */
function allModelsFailedError(
  attempts: Array<{ displayName: string; reason: string }>,
): DomainError {
  const detail = attempts.map((a) => `「${a.displayName}」${a.reason}`).join('；');
  const head = attempts.length > 1 ? '启用的模型都调用失败' : '模型调用失败';
  return new DomainError(
    'MODEL_GATEWAY_ERROR',
    `${head}：${detail}。请稍后再试；如持续失败，请联系系统管理员在「模型」中检查`,
  );
}
