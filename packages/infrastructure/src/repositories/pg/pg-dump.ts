// pg_dump 的调用参数。口令不放进命令行：命令行参数对本机所有用户可见（ps、任务管理器），
// execFile 失败时 Node 还会把整条命令写进错误消息，进而进入日志。
// 这里从连接串里取出口令，改用 PGPASSWORD 环境变量传给 pg_dump，连接串本身去掉口令。

export interface PgDumpInvocation {
  args: string[];
  /** 需要额外设置的环境变量（只有连接串里带口令时才有 PGPASSWORD）。 */
  env: Record<string, string>;
}

export function pgDumpInvocation(databaseUrl: string, backupFilePath: string): PgDumpInvocation {
  let dbname = databaseUrl;
  const env: Record<string, string> = {};
  try {
    const url = new URL(databaseUrl);
    if (url.protocol === 'postgres:' || url.protocol === 'postgresql:') {
      if (url.password) {
        env.PGPASSWORD = decodeURIComponent(url.password);
        url.password = '';
      }
      dbname = url.toString();
    }
  } catch {
    // 不是 URL 形式（如 "host=… dbname=…" 键值对写法）：原样交给 pg_dump，由它自己解析
  }
  return { args: ['-Fc', '-f', backupFilePath, '--dbname', dbname], env };
}
