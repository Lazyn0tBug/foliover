import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import { Hono } from 'hono';
import {
  cacheControlFor,
  contentTypeOf,
  lookupStaticFile,
  serveDist,
} from '../src/static-files.ts';
import { removeTempDir } from '../../../packages/infrastructure/tests/support/temp-dir.ts';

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
    removeTempDir(tmpDir);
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

  test('缺失的静态资源回 404，不回落到首页', () => {
    expect(lookupStaticFile(distDir, '/assets/index-old.js')).toEqual({ kind: 'not-found' });
    expect(lookupStaticFile(distDir, '/favicon.ico')).toEqual({ kind: 'not-found' });
    // 不带资源扩展名的前端路由照常回落
    expect(lookupStaticFile(distDir, '/projects/abc/manage').kind).toBe('file');
  });

  test('缓存策略：哈希资源永久缓存，首页每次确认，其他一小时', () => {
    expect(cacheControlFor(distDir, path.join(distDir, 'assets', 'index-abc.js'))).toBe(
      'public, max-age=31536000, immutable',
    );
    expect(cacheControlFor(distDir, path.join(distDir, 'index.html'))).toBe('no-cache');
    expect(cacheControlFor(distDir, path.join(distDir, 'robots.txt'))).toBe('public, max-age=3600');
  });

  test('经 Hono 请求：流式返回，带长度与缓存头；HEAD 不带内容；前端路由回首页且不缓存', async () => {
    const app = new Hono();
    app.get('*', serveDist(distDir));
    const js = await app.request('http://localhost/assets/index-abc.js');
    expect(js.status).toBe(200);
    expect(js.headers.get('Content-Length')).toBe(String('console.log(1)'.length));
    expect(js.headers.get('Cache-Control')).toContain('immutable');
    expect(await js.text()).toBe('console.log(1)');

    const head = await app.request('http://localhost/assets/index-abc.js', { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('Content-Length')).toBe(String('console.log(1)'.length));
    expect(await head.text()).toBe('');

    const spa = await app.request('http://localhost/reviews/123');
    expect(spa.headers.get('Cache-Control')).toBe('no-cache');
    expect(await spa.text()).toContain('<title>app</title>');

    expect((await app.request('http://localhost/assets/gone.js')).status).toBe(404);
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
