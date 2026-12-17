import { lazy, type ComponentType } from 'react';

/**
 * 页面按需加载（路由级拆包）。
 *
 * 各页面打成单独的 JS 文件，进入该页时才下载。文件名带内容哈希，重新部署后旧文件即不存在（见 IO 补丁的
 * 静态资源缓存规则），已打开的旧页面再进入没加载过的页面会取不到文件。处理办法：认出这种加载失败，
 * 整页刷新一次拿到新版本；短时间内刷新过仍失败（网络断了或服务端确实没有该文件），就不再刷新，
 * 把错误交给页面的 ErrorBoundary 显示并回报，避免反复刷新。
 */

const RELOAD_KEY = 'foliover:chunk-reload-at';
/** 这段时间内已经为加载失败刷新过，就不再刷新 */
export const CHUNK_RELOAD_COOLDOWN_MS = 60_000;

const CHUNK_ERROR_PATTERNS = [
  /Failed to fetch dynamically imported module/i, // Chromium
  /error loading dynamically imported module/i, // Firefox
  /Importing a module script failed/i, // Safari
  /Unable to preload CSS/i, // Vite 预加载样式失败
  /Loading (?:CSS )?chunk .* failed/i,
];

/** 是否为页面代码文件加载失败（而不是页面代码本身出错） */
export function isChunkLoadError(err: unknown): boolean {
  const message =
    err instanceof Error ? err.message : typeof err === 'string' ? err : String(err ?? '');
  return CHUNK_ERROR_PATTERNS.some((p) => p.test(message));
}

interface ReloadStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** 决定这次加载失败要不要刷新；要刷新时记下时间。存储不可用时不刷新，免得无法判断而反复刷新。 */
export function claimChunkReload(store: ReloadStore | undefined, now: number): boolean {
  if (!store) return false;
  try {
    const last = Number(store.getItem(RELOAD_KEY) ?? 0);
    if (Number.isFinite(last) && now - last < CHUNK_RELOAD_COOLDOWN_MS) return false;
    store.setItem(RELOAD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

function sessionStore(): ReloadStore | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

/** 加载失败时刷新一次；返回是否已发起刷新 */
function reloadForChunkError(): boolean {
  if (!claimChunkReload(sessionStore(), Date.now())) return false;
  window.location.reload();
  return true;
}

export class PageLoadError extends Error {
  constructor(cause: unknown) {
    super('页面代码加载失败：可能是网络中断，或系统刚更新过版本。请刷新浏览器后再试。', { cause });
    this.name = 'PageLoadError';
  }
}

/**
 * 按需加载一个具名导出的页面组件：`lazyPage(() => import('./X.tsx'), 'XView')`。
 * 只拆到路由这一层；页面内部的组件仍随页面一起加载。
 */
export function lazyPage<M extends Record<string, unknown>, K extends keyof M & string>(
  load: () => Promise<M>,
  exportName: K,
): M[K] extends ComponentType<any> ? M[K] : never {
  return lazy(async () => {
    try {
      const mod = await load();
      return { default: mod[exportName] as ComponentType<any> };
    } catch (err) {
      if (isChunkLoadError(err)) {
        // 刷新期间保持加载中，不闪出错页
        if (reloadForChunkError()) return new Promise<never>(() => {});
        throw new PageLoadError(err);
      }
      throw err;
    }
  }) as never;
}

/**
 * Vite 预加载页面依赖（共享代码块、样式）失败时发出 vite:preloadError；
 * 同样刷新一次，并阻止它再抛错。只需在入口调用一次。
 */
export function installPreloadErrorReload(): void {
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadForChunkError()) event.preventDefault();
  });
}
