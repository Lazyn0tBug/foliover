// 伺服器端環境變數的唯一入口：用 zod 檢查並轉成正確型別。
// 每次呼叫都重新讀 process.env（測試會在執行中改環境變數），成本很低。
// 啟動時呼叫 assertEnv()，設定錯了就直接報出所有問題，而不是跑到一半才出錯。
import { z } from 'zod';

/** .env 裡寫成 `KEY=` 的空值視為沒設定。 */
const unset = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const text = () => z.preprocess(unset, z.string().trim().optional());

const flag = (name: string, fallback: boolean) =>
  z.preprocess(
    (v) => {
      const raw = unset(v);
      return typeof raw === 'string' ? raw.trim().toLowerCase() : raw;
    },
    z
      .enum(['true', 'false'], { error: `${name} 只能是 true 或 false` })
      .optional()
      .transform((v) => (v === undefined ? fallback : v === 'true')),
  );

const int = (name: string, fallback: number, min: number, max: number) =>
  z.preprocess(
    unset,
    z.coerce
      .number({ error: `${name} 必须是数字` })
      .int({ error: `${name} 必须是整数` })
      .min(min, { error: `${name} 不能小于 ${min}` })
      .max(max, { error: `${name} 不能大于 ${max}` })
      .default(fallback),
  );

export const EnvSchema = z.object({
  NODE_ENV: text(),
  PORT: int('PORT', 3000, 1, 65535),
  /**
   * 监听地址。默认 0.0.0.0（所有网卡，容器部署必需）；只允许本机访问时设为 127.0.0.1。
   * 与端口一样是随部署环境变化的值，所以走环境变量而不是写死在代码里。
   */
  SERVER_HOST: z.preprocess(
    unset,
    z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9.:_-]+$/, { error: 'SERVER_HOST 只能是主机名或 IP 地址' })
      .default('0.0.0.0'),
  ),

  DB_DRIVER: z.preprocess(
    (v) => {
      const raw = unset(v);
      return typeof raw === 'string' ? raw.trim().toLowerCase() : raw;
    },
    z
      .enum(['sqlite', 'postgres'], { error: 'DB_DRIVER 只能是 sqlite 或 postgres' })
      .default('sqlite'),
  ),
  DB_PATH: text(),
  DATABASE_URL: text(),
  PG_POOL_MAX: int('PG_POOL_MAX', 15, 1, 500),
  PG_AUTO_MIGRATE: flag('PG_AUTO_MIGRATE', false),

  APP_MASTER_KEY: text(),
  COOKIE_SECURE: flag('COOKIE_SECURE', false),
  /**
   * 前面有几层反向代理。0（默认）= 直连，不读 X-Forwarded-For，客户端 IP 取连接的对端地址；
   * N = 有 N 层代理，取 X-Forwarded-For 从右往左第 N 个地址（最左边的值可由客户端随意填写，不可信）。
   */
  TRUST_PROXY_HOPS: int('TRUST_PROXY_HOPS', 0, 0, 10),

  STORAGE_ROOT: text(),
  BACKUP_DIR: text(),
  LOG_DIR: text(),
  /** 日志文件名前缀；同一目录下有多个进程（如独立 worker）时各用各的前缀，避免同写一个文件。 */
  LOG_FILE_NAME: z.preprocess(
    unset,
    z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]+$/, { error: 'LOG_FILE_NAME 只能包含字母、数字、- 和 _' })
      .default('foliover'),
  ),
  LOG_RETAIN_DAYS: int('LOG_RETAIN_DAYS', 30, 1, 3650),
  /** 单个请求体的硬上限（MB），超过的请求在读取前就被拒绝；上传文件的上限不会超过它。 */
  MAX_REQUEST_BODY_MB: int('MAX_REQUEST_BODY_MB', 60, 2, 1024),
  /**
   * 一个连接上的请求最长可以多久不完成（秒），到点由 Bun 断开。Bun 自带默认只有 10 秒，
   * 大文件上传、模型调用这类请求会被中途切断；这里默认 120 秒。0 表示不限制，Bun 允许的最大值是 255。
   * 注意 Bun 按整个请求计时：响应在持续往外写数据也不会延长这个时间。
   */
  HTTP_IDLE_TIMEOUT_SECONDS: int('HTTP_IDLE_TIMEOUT_SECONDS', 120, 0, 255),
  /** 会话有效期（天），默认 7。 */
  SESSION_TTL_DAYS: int('SESSION_TTL_DAYS', 7, 1, 365),
  LOG_LEVEL: z.preprocess(
    unset,
    z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'], {
        error: 'LOG_LEVEL 只能是 fatal、error、warn、info、debug、trace 或 silent',
      })
      .default('info'),
  ),

  SERVE_STATIC: flag('SERVE_STATIC', false),
  EMBEDDED_WORKER: flag('EMBEDDED_WORKER', false),
  DAILY_MAINTENANCE_ENABLED: flag('DAILY_MAINTENANCE_ENABLED', true),
  MAINTENANCE_CRON_HOUR: int('MAINTENANCE_CRON_HOUR', 2, 0, 23),
});

export type AppEnv = z.output<typeof EnvSchema>;

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `- ${issue.path.join('.') || '(env)'}: ${issue.message}`)
    .join('\n');
}

/** 讀取並檢查目前的環境變數；設定有誤時丟出列出所有問題的錯誤。 */
export function readEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`环境变量配置有误（参考 .env.example）：\n${formatIssues(result.error)}`);
  }
  return result.data;
}

/** 啟動時呼叫一次，讓錯誤設定立刻失敗。 */
export function assertEnv(): AppEnv {
  return readEnv();
}

/** 启动子进程（如 pg_dump）用的环境变量：继承当前进程的全部变量，再覆盖上 extra。 */
export function childProcessEnv(
  extra: Record<string, string> = {},
): Record<string, string | undefined> {
  return { ...process.env, ...extra };
}
