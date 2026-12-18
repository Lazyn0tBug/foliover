import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import { onLogEvent, type LogRecord } from '../../../packages/infrastructure/src/logger.ts';
import { BACKUP_RETRY_DELAY_MS, maybeEnqueueDailyMaintenance } from '../src/worker.ts';
import { removeTempDir } from '../../../packages/infrastructure/tests/support/temp-dir.ts';

describe('自动备份失败后的重试与日志', () => {
  let tmpDir: string;
  let prevBackup: string | undefined;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-backup-retry-'));
    prevBackup = process.env.BACKUP_DIR;
    process.env.BACKUP_DIR = tmpDir;
  });

  afterAll(() => {
    if (prevBackup === undefined) delete process.env.BACKUP_DIR;
    else process.env.BACKUP_DIR = prevBackup;
    removeTempDir(tmpDir);
  });

  test('失败记 error backup.failed，30 分钟内不再重试，之后再试', async () => {
    let attempts = 0;
    const repos = {
      systemConfig: { getConfigValue: async (_k: string, fallback: unknown) => fallback },
      maintenance: {
        backupFileExtension: '.sqlite',
        backupDatabaseSnapshot: async () => {
          attempts += 1;
          throw new Error('disk full');
        },
      },
    } as any;

    // 用很早的日期，避免影响其他测试里按真实时间跑的备份
    const first = new Date(2020, 0, 1, 3, 0, 0);
    const records: LogRecord[] = [];
    const off = onLogEvent((r) => records.push(r));
    try {
      const r1 = await maybeEnqueueDailyMaintenance(repos, first);
      expect(r1).toMatchObject({ backupEnqueued: true, backupRan: false });
      expect(attempts).toBe(1);

      const soon = new Date(first.getTime() + 60_000);
      const r2 = await maybeEnqueueDailyMaintenance(repos, soon);
      expect(r2.backupRan).toBe(false);
      expect(attempts).toBe(1);

      const later = new Date(first.getTime() + BACKUP_RETRY_DELAY_MS + 1);
      await maybeEnqueueDailyMaintenance(repos, later);
      expect(attempts).toBe(2);
    } finally {
      off();
    }
    const failed = records.filter((r) => r.event === 'backup.failed');
    expect(failed).toHaveLength(2);
    expect(failed[0].level).toBe('error');
    expect((failed[0].fields.err as Error).message).toBe('disk full');
    expect(typeof failed[0].fields.nextAttemptAt).toBe('string');
  });
});
