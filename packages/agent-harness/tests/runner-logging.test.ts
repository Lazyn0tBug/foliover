import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import type { ModelConfigRecord } from '../../domain/src/ports/repositories.ts';
import { onLogEvent, type LogRecord } from '../../infrastructure/src/logger.ts';
import type { AgentTaskSpec, RegisteredTool } from '../src/contracts.ts';
import { executeHarnessTask, type MockModelResponder } from '../src/runner.ts';

function model(id: string, priority: number): ModelConfigRecord {
  return {
    id,
    displayName: `模型 ${id}`,
    providerType: 'OPENAI_COMPATIBLE',
    priority,
    baseUrl: 'mock://local',
    apiKeyEncrypted: '',
    apiKeyMask: '',
    modelName: `model-${id}`,
    defaultParams: {},
    timeoutMs: 1000,
    isActive: true,
    createdAt: new Date().toISOString(),
  };
}

function fakeRepos(opts: { failTraceWrite?: boolean } = {}) {
  return {
    admin: { listModels: async () => [model('a', 1), model('b', 2)] },
    traces: {
      createRunTrace: async () => undefined,
      completeRunTrace: async () => {
        if (opts.failTraceWrite) throw new Error('trace table locked');
      },
    },
  } as any;
}

const noteTool: RegisteredTool<{ text?: string }> = {
  name: 'set_note',
  description: '写一条备注',
  permissionLevel: 'DRAFT_WRITE',
  parameters: z.object({ text: z.string().optional() }),
  execute: async (params, ctx) => {
    ctx.draftState.note = params.text ?? '(空)';
    return { ok: true };
  },
};

function spec(): AgentTaskSpec<unknown, { note: string }> {
  return {
    agentType: 'TEST_AGENT',
    maxSteps: 4,
    maxRepairRetries: 0,
    tools: [noteTool],
    assembleContext: async () => ({ systemPrompt: 'sys', messages: [], inputSnapshot: {} }),
    verifyOutput: async (raw) => {
      const note = (raw as { note?: string }).note;
      return note
        ? { valid: true, data: { note }, errors: [] }
        : { valid: false, errors: ['缺少备注'] };
    },
  };
}

async function run(responder: MockModelResponder, repos = fakeRepos()) {
  const records: LogRecord[] = [];
  const off = onLogEvent((r) => records.push(r));
  try {
    const result = await executeHarnessTask({
      repos,
      spec: spec(),
      input: {},
      ctx: { traceId: 'trace-agent-01', draftState: {} },
      mockResponder: responder,
    });
    return { result, records };
  } finally {
    off();
  }
}

describe('智能体执行日志', () => {
  test('主模型失败换备用模型记 warn model.fallback；完成记 info agent.run_completed', async () => {
    let calls = 0;
    const { result, records } = await run(async () => {
      calls += 1;
      if (calls === 1) throw new Error('upstream 503');
      if (calls === 2) {
        return {
          content: '',
          toolCalls: [{ id: 't1', name: 'set_note', argumentsJson: '{"text":"好"}' }],
        };
      }
      return { content: '完成', toolCalls: [] };
    });
    expect(result.status).toBe('SUCCEEDED');
    expect(result.fallbackUsed).toBe(true);

    const fallback = records.find((r) => r.event === 'model.fallback');
    expect(fallback?.level).toBe('warn');
    expect(fallback?.fields).toMatchObject({ fromModel: 'model-a', toModel: 'model-b' });
    expect((fallback!.fields.err as Error).message).toBe('upstream 503');

    const done = records.find((r) => r.event === 'agent.run_completed');
    expect(done?.level).toBe('info');
    expect(done?.fields).toMatchObject({
      status: 'SUCCEEDED',
      model: 'model-b',
      fallbackUsed: true,
    });
  });

  test('工具参数不是合法 JSON：不执行工具，把错误交还模型，并记 warn agent.tool_args_invalid', async () => {
    let calls = 0;
    const seen: string[] = [];
    const { result, records } = await run(async (messages) => {
      calls += 1;
      const last = messages[messages.length - 1];
      if (last?.role === 'tool') seen.push(last.content);
      if (calls === 1) {
        return {
          content: '',
          toolCalls: [{ id: 't1', name: 'set_note', argumentsJson: '{"text":' }],
        };
      }
      if (calls === 2) {
        return {
          content: '',
          toolCalls: [{ id: 't2', name: 'set_note', argumentsJson: '{"text":"重发"}' }],
        };
      }
      return { content: '完成', toolCalls: [] };
    });
    expect(result.status).toBe('SUCCEEDED');
    expect(result.output?.note).toBe('重发');
    expect(seen[0]).toContain('不是合法的 JSON');
    const invalid = records.find((r) => r.event === 'agent.tool_args_invalid');
    expect(invalid?.level).toBe('warn');
    expect(invalid?.fields.tool).toBe('set_note');
  });

  test('所有模型都失败记 error agent.run_failed；写执行记录失败不覆盖结果，另记 error', async () => {
    const { result, records } = await run(
      async () => {
        throw new Error('all down');
      },
      fakeRepos({ failTraceWrite: true }),
    );
    expect(result.status).toBe('FAILED');
    expect(result.errors).toEqual(['all down']);
    const failed = records.find((r) => r.event === 'agent.run_failed');
    expect(failed?.level).toBe('error');
    expect((failed!.fields.err as Error).message).toBe('all down');
    const traceWrite = records.find((r) => r.event === 'agent.trace_write_failed');
    expect(traceWrite?.level).toBe('error');
  });
});
