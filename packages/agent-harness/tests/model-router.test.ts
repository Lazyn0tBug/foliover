import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { ResolvedModelEndpoint } from '../src/contracts.ts';
import { invokeOpenAiCompatibleChat, ModelCallError } from '../src/model-router.ts';

// 用本机的假模型服务逐种模拟失败，检查归类与给人看的说明。

let server: ReturnType<typeof Bun.serve>;
let base = '';

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const scenario = new URL(req.url).pathname.split('/')[1];
      switch (scenario) {
        case 'ok':
          return Response.json({
            choices: [{ message: { content: '好', tool_calls: [] } }],
            usage: { prompt_tokens: 3, completion_tokens: 1 },
          });
        case 'auth':
          return new Response('invalid api key sk-xxxx', { status: 401 });
        case 'missing':
          return new Response('no such model', { status: 404 });
        case 'limited':
          return new Response('quota', { status: 429 });
        case 'down':
          return new Response('<html>bad gateway</html>', { status: 502 });
        case 'rejected':
          return new Response('{"error":{"message":"context length exceeded"}}', { status: 400 });
        case 'garbage':
          return new Response('<html>not json</html>', { status: 200 });
        case 'empty':
          return Response.json({ choices: [] });
        case 'slow':
          await Bun.sleep(1500);
          return Response.json({ choices: [{ message: { content: '迟到' } }] });
        default:
          return new Response('unknown', { status: 500 });
      }
    },
  });
  base = `http://localhost:${server.port}`;
});

afterAll(() => {
  server.stop(true);
});

function endpoint(path: string, timeoutMs = 5000): ResolvedModelEndpoint {
  return {
    id: 'm1',
    displayName: '测试模型',
    baseUrl: `${base}/${path}`,
    apiKey: 'k',
    modelName: 'test-model',
    defaultParams: {},
    timeoutMs,
  };
}

async function failure(ep: ResolvedModelEndpoint): Promise<ModelCallError> {
  const err = await invokeOpenAiCompatibleChat(ep, [{ role: 'user', content: 'hi' }], []).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ModelCallError);
  return err as ModelCallError;
}

describe('模型调用失败的归类', () => {
  test('成功时照常返回内容与用量', async () => {
    const res = await invokeOpenAiCompatibleChat(
      endpoint('ok'),
      [{ role: 'user', content: 'hi' }],
      [],
    );
    expect(res).toMatchObject({ content: '好', promptTokens: 3, completionTokens: 1 });
  });

  test('401/403 是鉴权失败，不把返回内容（可能带密钥片段）放进说明', async () => {
    const err = await failure(endpoint('auth'));
    expect(err.kind).toBe('AUTH');
    expect(err.upstreamStatus).toBe(401);
    expect(err.message).toBe('鉴权失败（HTTP 401），请检查密钥');
    expect(err.code).toBe('MODEL_GATEWAY_ERROR');
  });

  test('404、429、5xx 各有说明', async () => {
    expect((await failure(endpoint('missing'))).message).toBe(
      '接口地址或模型标识不存在（HTTP 404）',
    );
    expect((await failure(endpoint('limited'))).kind).toBe('RATE_LIMITED');
    const down = await failure(endpoint('down'));
    expect(down.kind).toBe('SERVER_ERROR');
    expect(down.message).toBe('模型服务出错（HTTP 502）');
  });

  test('其他 4xx 是请求被拒绝，附上返回内容的开头', async () => {
    const err = await failure(endpoint('rejected'));
    expect(err.kind).toBe('REJECTED');
    expect(err.message).toBe(
      '请求被拒绝（HTTP 400）：{"error":{"message":"context length exceeded"}}',
    );
  });

  test('返回不是 JSON 或没有 choices 是返回内容异常', async () => {
    expect((await failure(endpoint('garbage'))).message).toBe('返回内容不是有效的 JSON');
    expect((await failure(endpoint('empty'))).message).toBe('返回内容缺少 choices[0].message');
  });

  test('超过超时时间是超时，说明里写秒数', async () => {
    const err = await failure(endpoint('slow', 1000));
    expect(err.kind).toBe('TIMEOUT');
    expect(err.message).toBe('超时（1 秒内没有响应）');
  });

  test('连不上是无法连接', async () => {
    const closed = Bun.serve({ port: 0, fetch: () => new Response('') });
    const port = closed.port;
    closed.stop(true);
    const err = await failure({ ...endpoint('ok'), baseUrl: `http://localhost:${port}` });
    expect(err.kind).toBe('NETWORK');
    expect(err.message.startsWith('无法连接（')).toBe(true);
  });
});
