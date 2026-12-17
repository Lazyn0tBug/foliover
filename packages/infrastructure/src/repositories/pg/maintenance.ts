import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Sql } from 'postgres';
import { createLogThrottle, log } from '../../logger.ts';
import {
  parsePgDumpMajorVersion,
  parseServerMajorVersionNum,
} from '../../../../db/src/pg/converters.ts';
import type { DatabaseMaintenancePort } from '../../../../domain/src/ports/maintenance.ts';
import { pgDumpInvocation } from './pg-dump.ts';
import { childProcessEnv } from '../../env.ts';

const execFileAsync = promisify(execFile);
// 备份客户端检查在监控页每次打开时都会跑，同一问题一小时只记一条
const backupCheckThrottle = createLogThrottle(60 * 60 * 1000);

/** PostgreSQL 的连通延迟、备份（pg_dump）与连接池关闭。 */
export function createPgMaintenance(sql: Sql, databaseUrl: string): DatabaseMaintenancePort {
  const maintenance: DatabaseMaintenancePort = {
    driver: 'postgres',
    storageEngineLabel: 'PostgreSQL 17 · v5.3 Dual-Engine',
    backupFileExtension: '.dump',

    async pingDbLatency() {
      const start = Date.now();
      await sql`SELECT 1 AS ok`;
      return Date.now() - start;
    },

    async backupDatabaseSnapshot(backupFilePath) {
      const { args, env } = pgDumpInvocation(databaseUrl, backupFilePath);
      await execFileAsync('pg_dump', args, {
        timeout: 120_000,
        env: childProcessEnv(env),
      });
    },

    async isBackupClientAligned() {
      try {
        const [{ stdout }, verRows] = await Promise.all([
          execFileAsync('pg_dump', ['--version'], { timeout: 5_000 }),
          sql<{ server_version_num: string }[]>`SHOW server_version_num`,
        ]);
        const clientMajor = parsePgDumpMajorVersion(stdout);
        const serverMajor = parseServerMajorVersionNum(verRows[0]?.server_version_num ?? '');
        if (!clientMajor || !serverMajor || clientMajor !== serverMajor) {
          const { emit, suppressed } = backupCheckThrottle('mismatch');
          if (emit) {
            log.warn('backup.client_mismatch', {
              clientMajor: clientMajor ?? null,
              serverMajor: serverMajor ?? null,
              suppressedSinceLast: suppressed,
            });
          }
          return false;
        }
        return true;
      } catch (err) {
        // 多半是找不到 pg_dump（未安装或不在 PATH 中），自动备份会失败
        const { emit, suppressed } = backupCheckThrottle('unavailable');
        if (emit) log.warn('backup.client_unavailable', { suppressedSinceLast: suppressed, err });
        return false;
      }
    },

    async close() {
      await sql.end({ timeout: 5 });
    },
  };

  return maintenance;
}
