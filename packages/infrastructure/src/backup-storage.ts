/**
 * 数据库备份文件的存放位置与磁盘状态（实现 packages/domain/src/ports/services.ts 的 BackupStorage 端口）。
 * 备份目录固定为 `<BACKUP_DIR>/db`，文件名 `foliover_<UTC 时间戳><扩展名>`，按文件名排序即按时间排序。
 * 每次调用都重新读取 BACKUP_DIR，测试可以临时改环境变量。
 */
import fs from 'node:fs';
import path from 'pathe';
import type { BackupStorage } from '../../domain/src/ports/services.ts';
import { createLogThrottle, log } from './logger.ts';
import { ensureDir, listFilesNewestFirst, pruneOldFiles } from './paths.ts';
import { getBackupRoot, getStorageRoot } from './storage.ts';
import { fileSafeTimestamp } from './time.ts';

/** 读不到磁盘信息时沿用的剩余空间百分比（与原监控页的默认值一致）。 */
const FALLBACK_DISK_FREE_PCT = 85;

const storageWarnThrottle = createLogThrottle(60 * 60 * 1000);

function backupDir(): string {
  return path.join(getBackupRoot(), 'db');
}

function newBackupFilePath(extension: string): string {
  const dir = ensureDir(backupDir());
  return path.join(dir, `foliover_${fileSafeTimestamp()}${extension}`);
}

function pruneBackups(extension: string, keep: number): string[] {
  return pruneOldFiles(backupDir(), extension, keep);
}

function readStorageStatus(extension: string): {
  lastBackupAt: string | null;
  diskFreePct: number;
} {
  const dir = backupDir();
  const [latest] = listFilesNewestFirst(dir, extension);
  const lastBackupAt = latest ? fs.statSync(path.join(dir, latest)).mtime.toISOString() : null;

  let diskFreePct = FALLBACK_DISK_FREE_PCT;
  try {
    const statFs = fs.statfsSync(getStorageRoot());
    diskFreePct = Math.round((statFs.bavail / Math.max(1, statFs.blocks)) * 100);
  } catch (err) {
    // 读不到磁盘信息时沿用默认值，但要留下记录，免得监控页面的数字被误当成真实值
    // 监控页每次打开都会读一次，同一问题一小时只记一条
    const { emit, suppressed } = storageWarnThrottle('statfs');
    if (emit) {
      log.warn('storage.disk_stat_failed', {
        storageRoot: getStorageRoot(),
        fallbackFreePct: FALLBACK_DISK_FREE_PCT,
        suppressedSinceLast: suppressed,
        err,
      });
    }
    diskFreePct = FALLBACK_DISK_FREE_PCT;
  }
  return { lastBackupAt, diskFreePct };
}

export function createBackupStorage(): BackupStorage {
  return { newBackupFilePath, pruneBackups, readStorageStatus };
}
