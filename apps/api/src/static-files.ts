// 生产模式下由 API 进程直接提供前端构建产物（dist/），并为前端路由做 SPA 回落。
// 路径解析交给 resolveInside：旧写法用 path.normalize + 字符串前缀判断，
// 在 Windows 上 `/assets/x.js` 会被解析成 `D:\assets\x.js`（落在 dist 之外），导致所有静态文件都回 403。
import fs from 'node:fs';
import { Readable } from 'node:stream';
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
  | { kind: 'not-found' }
  | { kind: 'no-build' };

/**
 * 看起来是在要一个静态资源文件（/assets/ 下，或带已知的资源扩展名）。
 * 这类请求找不到文件时回 404，不回落到 index.html：否则发版后旧页面请求旧的 js，
 * 会拿到 200 的 HTML，浏览器报一堆难懂的语法错误，而不是明确的 404。
 */
function looksLikeAsset(requestPath: string): boolean {
  if (requestPath.startsWith('/assets/')) return true;
  return path.extname(requestPath).toLowerCase() in MIME_TYPES;
}

/**
 * 缓存策略：/assets/ 下是 Vite 带内容哈希的文件，内容变了文件名就变，可以永久缓存；
 * index.html（以及回落到它的前端路由）每次都要向服务器确认，保证发版后马上拿到新的资源清单；
 * 其他文件（如 favicon）缓存一小时。
 */
export function cacheControlFor(distDir: string, filePath: string): string {
  const relative = path.relative(path.resolve(distDir), filePath);
  if (relative === 'index.html') return 'no-cache';
  if (relative.startsWith('assets/')) return 'public, max-age=31536000, immutable';
  return 'public, max-age=3600';
}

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
  if (!isFile(indexFile)) return { kind: 'no-build' };
  if (looksLikeAsset(requestPath)) return { kind: 'not-found' };
  return { kind: 'file', filePath: indexFile };
}

export function contentTypeOf(filePath: string): string {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Hono 处理函数：按 lookupStaticFile 的结果回文件、403 或 404。
 * 文件以流的方式发出（不整个读进内存），带 Content-Length 与 Cache-Control；HEAD 请求不发内容。
 */
export function serveDist(distDir: string) {
  return (c: Context) => {
    const found = lookupStaticFile(distDir, c.req.path);
    if (found.kind === 'forbidden') return c.text('Forbidden', 403);
    if (found.kind === 'not-found') return c.text('Not Found', 404);
    if (found.kind === 'no-build') {
      return c.text('Frontend build (dist/index.html) not found. Run bun run build first.', 404);
    }
    const { size } = fs.statSync(found.filePath);
    const headers = {
      'Content-Type': contentTypeOf(found.filePath),
      'Content-Length': String(size),
      'Cache-Control': cacheControlFor(distDir, found.filePath),
    };
    if (c.req.method === 'HEAD') return new Response(null, { status: 200, headers });
    // node:stream/web 的 ReadableStream 与 DOM/Bun 声明的 ReadableStream 是两套类型，运行时是同一个对象
    const body = Readable.toWeb(
      fs.createReadStream(found.filePath),
    ) as unknown as ReadableStream<Uint8Array>;
    return new Response(body, { status: 200, headers });
  };
}
