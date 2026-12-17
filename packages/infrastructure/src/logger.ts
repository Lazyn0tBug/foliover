// 结构化日志的唯一入口。写入 LOG_DIR 下按本地日期切分的文件：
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

export const logger = pino(
  {
    level: env.LOG_LEVEL,
    base: { service: 'foliover' },
    redact: {
      paths: [
        'password',
        'apiKey',
        'api_key',
        'token',
        'authorization',
        'req.headers.cookie',
        'req.headers.authorization',
      ],
      censor: '[REDACTED]',
    },
  },
  destination,
);
