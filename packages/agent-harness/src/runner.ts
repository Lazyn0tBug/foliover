import crypto from 'node:crypto';
import { z } from 'zod';
import type { V5RepositoryContext } from '../../domain/src/ports/v5-repositories.ts';
import type {
  AgentTaskSpec,
  CoreMessage,
  HarnessContext,
  RegisteredTool,
  ResolvedModelEndpoint,
} from './contracts.ts';
import { invokeOpenAiCompatibleChat, resolveAgentEndpoints } from './model-router.ts';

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
}

export async function executeHarnessTask<TInput, TOutput>(params: {
  repos: Pick<V5RepositoryContext, 'admin' | 'traces'>;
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

  spec.onStageProgress?.('ANALYZING', '正在解析模型路由与装配上下文');

  const { primary, fallback } = await resolveAgentEndpoints(
    repos,
    spec.agentType,
    spec.requiredCapability,
  );
  let activeEndpoint: ResolvedModelEndpoint = (primary ?? fallback)!;
  let fallbackUsed = !primary && Boolean(fallback);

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

  try {
    for (let step = 0; step < spec.maxSteps; step++) {
      let modelResp;
      try {
        if (activeEndpoint.baseUrl.startsWith('mock://') && mockResponder) {
          const mockRes = await mockResponder(messages, spec.tools, ctx);
          modelResp = {
            ...mockRes,
            promptTokens: 180,
            completionTokens: 120,
          };
        } else {
          modelResp = await invokeOpenAiCompatibleChat(activeEndpoint, messages, openAiToolDefs);
        }
      } catch (err) {
        if (!fallbackUsed && fallback && fallback.id !== activeEndpoint.id) {
          fallbackUsed = true;
          activeEndpoint = fallback;
          spec.onStageProgress?.(
            'ANALYZING',
            `主用模型不可达，自动切换备用模型 ${fallback.displayName}`,
          );
          stepsLog.push({ step, event: 'FALLBACK_SWITCH', toModelId: fallback.id });
          if (activeEndpoint.baseUrl.startsWith('mock://') && mockResponder) {
            const mockRes = await mockResponder(messages, spec.tools, ctx);
            modelResp = { ...mockRes, promptTokens: 180, completionTokens: 120 };
          } else {
            modelResp = await invokeOpenAiCompatibleChat(activeEndpoint, messages, openAiToolDefs);
          }
        } else {
          throw err;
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

          let parsedParams: unknown;
          try {
            parsedParams = JSON.parse(tc.argumentsJson);
          } catch {
            parsedParams = {};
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
    finalErrors = [err instanceof Error ? err.message : '智能体执行异常'];
    stepsLog.push({ event: 'FATAL_ERROR', message: finalErrors[0] });
  } finally {
    const latencyMs = Date.now() - startTime;
    await repos.traces.completeRunTrace(traceRecordId, {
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
  };
}
