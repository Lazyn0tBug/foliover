/**
 * 开发端口与监听地址的唯一事实来源：Vite 前端服务器与 Bun API 的默认值都取自这里。
 *
 * 改默认值只改这一处；一致性检查第 28 条会钉住 vite.config.ts、scripts/dev.ts、
 * apps/api/src/index.ts、.env.example 与文档里的取值，防止同一个数字或地址散落多处后各自漂移。
 *
 * 部署端口（PORT）不在这里——它由 packages/infrastructure/src/env.ts 兜底，
 * 由第 27 条钉住 compose / Dockerfile / env.ts / .env.example 四层同源。
 */

/** 开发时 Vite 前端服务器的默认端口。 */
export const DEFAULT_WEB_PORT = 3000;

/** 开发时 Bun API 的默认端口；Vite 把 /api 代理到这里。 */
export const DEFAULT_API_PORT = 3001;

/**
 * 开发时 Vite 前端服务器监听的地址。默认监听所有网卡（局域网内可访问）；
 * 只允许本机访问时用 WEB_HOST=127.0.0.1 收窄。
 */
export const DEFAULT_WEB_HOST = '0.0.0.0';

/**
 * 开发时 Vite 代理 /api 时访问的 API 地址。默认同机回环；
 * API 跑在 Docker / WSL / 另一台机器上时用 API_HOST 指向它。
 */
export const DEFAULT_API_HOST = '127.0.0.1';
