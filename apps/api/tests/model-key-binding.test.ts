/**
 * 模型密钥与接口地址绑定：已保存的 API Key 只发给保存它时的地址。
 * 用一个本地假模型服务记录收到的请求，确认换地址而不重填密钥时既不测试也不保存，
 * 密钥原文不会出现在别的地址、审计记录或接口响应里。
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';

interface CapturedRequest {
  path: string;
  authorization: string | null;
}

const ORIGINAL_KEY = 'sk-original-secret-1111';
const NEW_KEY = 'sk-replacement-key-2222';

describe('model API key stays bound to its endpoint address', () => {
  let api: ApiHarness;
  let server: ReturnType<typeof Bun.serve>;
  const captured: CapturedRequest[] = [];
  let origin = '';

  beforeAll(async () => {
    api = await createApiHarness('model-key-binding');
    // 假的 OpenAI 兼容服务：/saved 下一律成功，/other 下一律 500（用来区分测试结果记到了哪里）
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(req) {
        const path = new URL(req.url).pathname;
        captured.push({ path, authorization: req.headers.get('authorization') });
        return path.startsWith('/saved/')
          ? Response.json({ choices: [] })
          : new Response('boom', { status: 500 });
      },
    });
    origin = `http://127.0.0.1:${server.port}`;
  });

  afterAll(() => {
    server.stop(true);
    api.close();
  });

  test('changing the address requires a new key; the saved key never leaves for another address', async () => {
    const admin = await api.login('admin');
    const savedUrl = `${origin}/saved/v1`;
    const otherUrl = `${origin}/other/v1`;

    const created = await api.call<any>(admin, 'POST', '/admin/models', {
      displayName: 'Bound Key Endpoint',
      baseUrl: savedUrl,
      apiKey: ORIGINAL_KEY,
      modelName: 'bound-model',
    });
    expect(created.status).toBe(200);
    const modelId = created.json.data.id as string;
    const modelRow = async () =>
      ((await api.call<any[]>(admin, 'GET', '/admin/models')).json.data ?? []).find(
        (m) => m.id === modelId,
      );

    // 1. 测已保存的配置：密钥发往原地址，结果记到模型上
    const probeSaved = await api.call<any>(admin, 'POST', `/admin/models/${modelId}/test`, {});
    expect(probeSaved.status).toBe(200);
    expect(probeSaved.json.data.status).toBe('OK');
    expect(captured.at(-1)).toEqual({
      path: '/saved/v1/chat/completions',
      authorization: `Bearer ${ORIGINAL_KEY}`,
    });
    expect((await modelRow()).lastTestStatus).toBe('OK');

    // 2. 测别的地址却不给密钥：拒绝，且没有任何请求发出
    const before = captured.length;
    const probeOtherNoKey = await api.call(admin, 'POST', `/admin/models/${modelId}/test`, {
      baseUrl: otherUrl,
    });
    expect(probeOtherNoKey.status).toBe(400);
    expect(probeOtherNoKey.json.message).toContain('重新填写 API Key');
    expect(captured.length).toBe(before);

    // 空白密钥等于没给
    const probeOtherBlankKey = await api.call(admin, 'POST', `/admin/models/${modelId}/test`, {
      baseUrl: otherUrl,
      apiKey: '   ',
    });
    expect(probeOtherBlankKey.status).toBe(400);
    expect(captured.length).toBe(before);

    // 3. 测别的地址并给了新密钥：发的是新密钥；试填的结果不记到已保存的模型上
    const probeOtherWithKey = await api.call<any>(admin, 'POST', `/admin/models/${modelId}/test`, {
      baseUrl: otherUrl,
      apiKey: NEW_KEY,
    });
    expect(probeOtherWithKey.status).toBe(200);
    expect(probeOtherWithKey.json.data.status).toBe('FAILED');
    expect(captured.at(-1)).toEqual({
      path: '/other/v1/chat/completions',
      authorization: `Bearer ${NEW_KEY}`,
    });
    expect((await modelRow()).lastTestStatus).toBe('OK');

    // 4. 修改：换地址不给密钥被拒，地址不变
    const patchNoKey = await api.call(admin, 'PATCH', `/admin/models/${modelId}`, {
      baseUrl: otherUrl,
    });
    expect(patchNoKey.status).toBe(400);
    expect((await modelRow()).baseUrl).toBe(savedUrl);

    // 只差结尾斜杠或前后空白算同一个地址，可以不重填
    const patchSameAddress = await api.call(admin, 'PATCH', `/admin/models/${modelId}`, {
      baseUrl: ` ${savedUrl}/ `,
      displayName: 'Bound Key Endpoint (renamed)',
    });
    expect(patchSameAddress.status).toBe(200);

    // 5. 改成内置离线模型不需要密钥；再改回真实地址必须给密钥（以前会存下字符串 mock）
    const toMock = await api.call(admin, 'PATCH', `/admin/models/${modelId}`, {
      baseUrl: 'mock://offline',
    });
    expect(toMock.status).toBe(200);
    const backNoKey = await api.call(admin, 'PATCH', `/admin/models/${modelId}`, {
      baseUrl: savedUrl,
    });
    expect(backNoKey.status).toBe(400);
    const backWithKey = await api.call(admin, 'PATCH', `/admin/models/${modelId}`, {
      baseUrl: savedUrl,
      apiKey: NEW_KEY,
    });
    expect(backWithKey.status).toBe(200);

    const probeAfter = await api.call<any>(admin, 'POST', `/admin/models/${modelId}/test`, {});
    expect(probeAfter.json.data.status).toBe('OK');
    expect(captured.at(-1)).toEqual({
      path: '/saved/v1/chat/completions',
      authorization: `Bearer ${NEW_KEY}`,
    });

    // 6. 原密钥只到过原地址；审计记下了改密钥，但没有密钥原文
    expect(
      captured.filter((r) => r.authorization === `Bearer ${ORIGINAL_KEY}`).map((r) => r.path),
    ).toEqual(['/saved/v1/chat/completions']);
    const audits = await api.call<any>(
      admin,
      'GET',
      `/admin/audit-logs?action=MODEL_CONFIG_CHANGED&targetId=${modelId}&pageSize=50`,
    );
    expect(audits.status).toBe(200);
    const snapshots = JSON.stringify((audits.json.data.items as any[]).map((a) => a.diffSnapshot));
    expect(snapshots).toContain('"apiKeyChanged":true');
    expect(snapshots).not.toContain(ORIGINAL_KEY);
    expect(snapshots).not.toContain(NEW_KEY);
  });
});
