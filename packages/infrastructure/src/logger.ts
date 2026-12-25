// 结构化日志的唯一入口（DOC-04 §3 第 4 点）。写入 LOG_DIR 下按本地日期切分的文件：
//   <LOG_FILE_NAME>.YYYY-MM-DD.<序号>.log，跨过午夜自动换新文件，只保留最近 LOG_RETAIN_DAYS 天。
// 切分与清理交给 pino-roll（在独立线程里写盘，不阻塞请求）；旧写法在启动时就把日期定死，
// 服务连续运行多天也只写一个文件，且用的是 UTC 日期。
import fs from 'node:fs';
import path from 'pathe';
import pino from 'pino';
import { readEnv } from './env.ts';
import { ensureDir } from './paths.ts';
import { errorMessage } from '../../domain/src/common/errors.ts';

const env = readEnv();

const logDir = path.resolve(env.LOG_DIR ?? path.join(process.cwd(), 'data', 'logs'));

function warn(message: string): void {
  process.stderr.write(`[foliover] ${message}\n`);
}

function createRollingDestination(): pino.DestinationStream | undefined {
  // pino-roll 在独立线程里打开文件，出错时是异步抛出的，try/catch 接不住，未处理会让进程崩溃。
  // 所以先在主线程同步确认目录可写；不可写就退回标准输出并说明原因。
  try {
    ensureDir(logDir);
    fs.accessSync(logDir, fs.constants.W_OK);
  } catch (err) {
    warn(`无法写入日志目录 ${logDir}，日志改为输出到标准输出：${errorMessage(err)}`);
    return undefined;
  }

  const transport = pino.transport({
    target: 'pino-roll',
    options: {
      file: path.join(logDir, env.LOG_FILE_NAME),
      frequency: 'daily',
      dateFormat: 'yyyy-MM-dd',
      extension: '.log',
      mkdir: true,
      // count 是「当前文件之外」保留的个数；removeOtherLogFiles 让重启前留下的旧文件也参与清理
      limit: { count: Math.max(0, env.LOG_RETAIN_DAYS - 1), removeOtherLogFiles: true },
    },
  });
  // 运行中写盘失败（磁盘满、文件被删、权限变化）：提示但不让进程崩溃
  transport.on('error', (err: unknown) => {
    warn(`日志写入失败（${logDir}）：${errorMessage(err)}`);
  });
  return transport;
}

const destination = createRollingDestination();

/** 日志中一律遮蔽的字段名（不区分出现在顶层还是下一层）。 */
const SENSITIVE_KEYS = [
  'password',
  'newPassword',
  'oldPassword',
  'initPassword',
  'passwordHash',
  'apiKey',
  'api_key',
  'apiKeyEncrypted',
  'token',
  'sessionToken',
  'rawToken',
  'authorization',
  'cookie',
];

/** 日志的统一配置（级别、公共字段、时间格式、异常序列化、脱敏），测试也用它验证脱敏规则。 */
export const loggerOptions: pino.LoggerOptions = {
  level: env.LOG_LEVEL,
  base: { service: 'foliover', pid: process.pid },
  timestamp: pino.stdTimeFunctions.isoTime,
  // err 字段保留类型、消息、堆栈、cause 链，以及 DomainError 的 code / httpStatus / details
  serializers: { err: pino.stdSerializers.errWithCause },
  redact: {
    // 顶层与下一层（如 body.password、headers.authorization）的敏感字段一律遮蔽
    paths: SENSITIVE_KEYS.flatMap((k) => [k, `*.${k}`]),
    censor: '[REDACTED]',
  },
};

const rootLogger = pino(loggerOptions, destination);

// ---------------------------------------------------------------------------
// 事件式日志：每一条都有固定的 event 名称（小写、以点分层，如 http.request、auth.login_failed），
// 其余是结构化字段。业务代码只用这里的 log，不直接调用 pino，也不用 console。
// 约定的公共字段：service、role（api / worker）、traceId、userId、code（错误码）、err（异常对象）。
// ---------------------------------------------------------------------------

export type LogFields = Record<string, unknown>;

export interface EventLogger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  fatal(event: string, fields?: LogFields): void;
  /** 派生一个固定带上若干字段的日志器（如每个请求带 traceId、userId）。 */
  child(bindings: LogFields): EventLogger;
}

/** 事件名：小写字母、数字、下划线，至少两段，以点分隔。 */
export const LOG_EVENT_NAME = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export interface LogRecord {
  level: LogLevel;
  event: string;
  fields: LogFields;
}

const listeners = new Set<(record: LogRecord) => void>();

/**
 * 在进程内订阅日志事件（测试断言「某处确实记了 warn」、诊断时临时观察用）。返回取消订阅的函数。
 * 收到的是调用时传入的原始字段（不含 child 绑定的字段，也未脱敏），不要把它再写到别处。
 */
export function onLogEvent(listener: (record: LogRecord) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 把一个 pino 日志器包装成事件式日志器（导出给测试用内存流验证输出格式）。 */
export function createEventLogger(base: pino.Logger): EventLogger {
  return wrap(base);
}

function wrap(base: pino.Logger): EventLogger {
  const emit =
    (level: LogLevel) =>
    (event: string, fields: LogFields = {}): void => {
      base[level]({ ...fields, event }, event);
      for (const listener of listeners) listener({ level, event, fields });
    };
  return {
    debug: emit('debug'),
    info: emit('info'),
    warn: emit('warn'),
    error: emit('error'),
    fatal: emit('fatal'),
    child: (bindings) => wrap(base.child(bindings)),
  };
}

export const log: EventLogger = wrap(rootLogger);

/** 标明本进程的角色（api / worker），此后所有日志都带上 role 字段。在入口文件最先调用。 */
export function setLogRole(role: 'api' | 'worker'): void {
  rootLogger.setBindings({ role });
}

/** 把缓冲中的日志写出去（退出进程前调用）；最多等待 timeoutMs。 */
export function flushLogs(timeoutMs = 1000): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    timer.unref?.();
    try {
      rootLogger.flush(() => {
        clearTimeout(timer);
        resolve();
      });
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

/**
 * 同一类问题反复出现时限流：同一个 key 在 windowMs 内只放行一次，并告诉调用方期间被压下了几次。
 * 用于每分钟都会重试的后台任务、坏数据等，避免日志被同一条错误刷满。
 */
export function createLogThrottle(windowMs: number): (key: string) => {
  emit: boolean;
  suppressed: number;
} {
  const state = new Map<string, { lastAt: number; suppressed: number }>();
  return (key) => {
    const now = Date.now();
    const s = state.get(key);
    if (!s || now - s.lastAt >= windowMs) {
      const suppressed = s?.suppressed ?? 0;
      state.set(key, { lastAt: now, suppressed: 0 });
      return { emit: true, suppressed };
    }
    s.suppressed += 1;
    return { emit: false, suppressed: s.suppressed };
  };
}

let processHandlersInstalled = false;

/**
 * 进程级兜底：未处理的 Promise 拒绝记 error；未捕获的异常记 fatal 后退出（状态已不可信）；
 * 运行时警告（如弃用提示）记 warn。api 与 worker 入口各调用一次。
 */
export function installProcessErrorHandlers(): void {
  if (processHandlersInstalled) return;
  processHandlersInstalled = true;
  process.on('unhandledRejection', (reason) => {
    log.error('process.unhandled_rejection', { err: reason });
  });
  process.on('uncaughtException', (err) => {
    log.fatal('process.uncaught_exception', { err });
    void flushLogs().finally(() => process.exit(1));
  });
  process.on('warning', (warning) => {
    log.warn('process.warning', { err: warning });
  });
}
