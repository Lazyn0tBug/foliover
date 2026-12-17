// 生产模式下由 API 进程直接提供前端构建产物（dist/），并为前端路由做 SPA 回落。
// 路径解析交给 resolveInside：旧写法用 path.normalize + 字符串前缀判断，
// 在 Windows 上 `/assets/x.js` 会被解析成 `D:\assets\x.js`（落在 dist 之外），导致所有静态文件都回 403。
import fs from 'node:fs';
import path from 'pathe';
import type { Context } from 'hono';
import { resolveInside } from '../../../packages/infrastructure/src/paths.ts';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
};

export type StaticLookup =
  | { kind: 'file'; filePath: string }
  | { kind: 'forbidden' }
  | { kind: 'no-build' };

function isFile(p: string): boolean {
  return fs.existsSync(p) && fs.statSync(p).isFile();
}

/**
 * 把请求路径映射到 dist 里的文件。
 * - requestPath 是 Hono 已解码的路径（c.req.path），这里不再二次解码。
 * - 越出 dist 的路径（`..`、反斜杠、跨盘符）一律 forbidden。
 * - 找不到对应文件时回落到 index.html，交给前端路由处理；没有构建产物时回 no-build。
 */
export function lookupStaticFile(distDir: string, requestPath: string): StaticLookup {
  const indexFile = path.join(path.resolve(distDir), 'index.html');
  const wanted = requestPath === '/' ? 'index.html' : requestPath;
  const target = resolveInside(distDir, wanted);
  if (target === null) return { kind: 'forbidden' };
  if (isFile(target)) return { kind: 'file', filePath: target };
  if (isFile(indexFile)) return { kind: 'file', filePath: indexFile };
  return { kind: 'no-build' };
}

export function contentTypeOf(filePath: string): string {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

/** Hono 处理函数：按 lookupStaticFile 的结果回文件、403 或 404。 */
export function serveDist(distDir: string) {
  return (c: Context) => {
    const found = lookupStaticFile(distDir, c.req.path);
    if (found.kind === 'forbidden') return c.text('Forbidden', 403);
    if (found.kind === 'no-build') {
      return c.text('Frontend build (dist/index.html) not found. Run bun run build first.', 404);
    }
    return new Response(fs.readFileSync(found.filePath), {
      status: 200,
      headers: { 'Content-Type': contentTypeOf(found.filePath) },
    });
  };
}
