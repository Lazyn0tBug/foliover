import { afterEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import type { AppEnv } from '../src/http/context.ts';
import { getClientIp } from '../src/http/trace.ts';

/** 只挂一个回显客户端 IP 的接口；第三个参数模拟 Bun.serve 传进来的伺服器对象。 */
const app = new Hono<AppEnv>().get('/ip', (c) => c.text(getClientIp(c) ?? 'null'));
const fakeServer = (address: string) => ({ requestIP: () => ({ address }) });

async function ipOf(headers: Record<string, string>, peer?: string): Promise<string> {
  const res = await app.request('http://localhost/ip', { headers }, peer ? fakeServer(peer) : {});
  return res.text();
}

afterEach(() => {
  delete process.env.TRUST_PROXY_HOPS;
});

describe('getClientIp：只在配置了代理层数时才读转发头', () => {
  test('默认（0 层）：忽略 X-Forwarded-For 与 X-Real-IP，用连接对端地址', async () => {
    const spoofed = { 'X-Forwarded-For': '1.2.3.4', 'X-Real-IP': '5.6.7.8' };
    expect(await ipOf(spoofed, '192.0.2.10')).toBe('192.0.2.10');
  });

  test('默认（0 层）且拿不到对端地址：返回空，不用请求头里的值', async () => {
    expect(await ipOf({ 'X-Forwarded-For': '1.2.3.4' })).toBe('null');
  });

  test('1 层代理：取最右边的地址，客户端自己填在左边的值不采用', async () => {
    process.env.TRUST_PROXY_HOPS = '1';
    const headers = { 'X-Forwarded-For': '1.2.3.4, 203.0.113.9' };
    expect(await ipOf(headers, '10.0.0.2')).toBe('203.0.113.9');
  });

  test('2 层代理：取从右往左第 2 个地址', async () => {
    process.env.TRUST_PROXY_HOPS = '2';
    const headers = { 'X-Forwarded-For': '1.2.3.4, 203.0.113.9, 10.0.0.5' };
    expect(await ipOf(headers, '10.0.0.2')).toBe('203.0.113.9');
  });

  test('链比配置的层数短：取最左边的地址', async () => {
    process.env.TRUST_PROXY_HOPS = '3';
    expect(await ipOf({ 'X-Forwarded-For': '203.0.113.9' }, '10.0.0.2')).toBe('203.0.113.9');
  });

  test('配置了代理但没有 X-Forwarded-For：依次退回 X-Real-IP、对端地址', async () => {
    process.env.TRUST_PROXY_HOPS = '1';
    expect(await ipOf({ 'X-Real-IP': '203.0.113.9' }, '10.0.0.2')).toBe('203.0.113.9');
    expect(await ipOf({}, '10.0.0.2')).toBe('10.0.0.2');
  });
});
