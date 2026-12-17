import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import { Hono } from 'hono';
import { contentTypeOf, lookupStaticFile, serveDist } from '../src/static-files.ts';

describe('生产模式静态文件服务', () => {
  let tmpDir: string;
  let distDir: string;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-static-'));
    distDir = path.join(tmpDir, 'dist');
    fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><title>app</title>');
    fs.writeFileSync(path.join(distDir, 'assets', 'index-abc.js'), 'console.log(1)');
    fs.writeFileSync(path.join(distDir, 'assets', '中文 名.css'), 'body{}');
    fs.writeFileSync(path.join(tmpDir, 'secret.txt'), 'top secret');
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('首页、静态资源与前端路由回落', () => {
    expect(lookupStaticFile(distDir, '/')).toEqual({
      kind: 'file',
      filePath: path.join(distDir, 'index.html'),
    });
    expect(lookupStaticFile(distDir, '/assets/index-abc.js')).toEqual({
      kind: 'file',
      filePath: path.join(distDir, 'assets', 'index-abc.js'),
    });
    expect(lookupStaticFile(distDir, '/reviews/123')).toEqual({
      kind: 'file',
      filePath: path.join(distDir, 'index.html'),
    });
    // 目录本身也回落到首页
    expect(lookupStaticFile(distDir, '/assets')).toEqual({
      kind: 'file',
      filePath: path.join(distDir, 'index.html'),
    });
  });

  test('越出 dist 的路径返回 forbidden', () => {
    expect(lookupStaticFile(distDir, '/../secret.txt')).toEqual({ kind: 'forbidden' });
    expect(lookupStaticFile(distDir, '/assets/..\\..\\secret.txt')).toEqual({ kind: 'forbidden' });
  });

  test('没有构建产物时返回 no-build', () => {
    expect(lookupStaticFile(path.join(tmpDir, 'no-dist'), '/')).toEqual({ kind: 'no-build' });
  });

  test('经 Hono 请求：URL 编码的文件名可读取，编码过的 .. 不能越界', async () => {
    const app = new Hono();
    app.get('*', serveDist(distDir));
    const css = await app.request('http://localhost/assets/%E4%B8%AD%E6%96%87%20%E5%90%8D.css');
    expect(css.status).toBe(200);
    expect(css.headers.get('Content-Type')).toBe('text/css; charset=utf-8');
    expect(await css.text()).toBe('body{}');

    for (const evil of [
      '/%2e%2e/secret.txt',
      '/assets/%2e%2e/%2e%2e/secret.txt',
      '/assets/..%5c..%5csecret.txt',
    ]) {
      const res = await app.request(`http://localhost${evil}`);
      expect(await res.text()).not.toBe('top secret');
    }
  });

  test('Content-Type 按扩展名（不区分大小写）', () => {
    expect(contentTypeOf('/x/APP.JS')).toBe('application/javascript; charset=utf-8');
    expect(contentTypeOf('/x/file.unknown')).toBe('application/octet-stream');
  });
});
