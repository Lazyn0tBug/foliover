import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createTestRepositoryContext } from '../../../packages/infrastructure/tests/support/test-repos.ts';
import { maybeEnqueueDailyMaintenance, runWorkerTick } from '../src/worker.ts';
import { removeTempDir } from '../../../packages/infrastructure/tests/support/temp-dir.ts';

describe('每日自动备份：钟点之后每天一次', () => {
  let tmpDir: string;
  let prevBackup: string | undefined;
  let prevCronHour: string | undefined;
  let repos: RepositoryContext;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-daily-backup-'));
    prevBackup = process.env.BACKUP_DIR;
    prevCronHour = process.env.MAINTENANCE_CRON_HOUR;

    process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
    process.env.MAINTENANCE_CRON_HOUR = '2';

    repos = await createTestRepositoryContext(path.join(tmpDir, 'daily-backup.sqlite'));
  });

  afterAll(async () => {
    await repos.maintenance.close();
    if (prevBackup === undefined) delete process.env.BACKUP_DIR;
    else process.env.BACKUP_DIR = prevBackup;
    if (prevCronHour === undefined) delete process.env.MAINTENANCE_CRON_HOUR;
    else process.env.MAINTENANCE_CRON_HOUR = prevCronHour;
    removeTempDir(tmpDir);
  });

  test('钟点之前不做；钟点之后做一次，同一天不重复；备份文件写进备份目录', async () => {
    const beforeHour = new Date(2026, 10, 27, 1, 30, 0);
    const earlyRes = await maybeEnqueueDailyMaintenance(repos, beforeHour);
    expect(earlyRes.backupEnqueued).toBe(false);
    expect(earlyRes.backupRan).toBe(false);

    const afterHour = new Date(2026, 10, 27, 2, 15, 0);
    const firstRun = await maybeEnqueueDailyMaintenance(repos, afterHour);
    expect(firstRun.backupEnqueued).toBe(true);
    expect(firstRun.backupRan).toBe(true);
    expect(firstRun.scheduledDate).toBe('2026-11-27');

    // Second tick same day must NOT duplicate backup
    const laterSameDay = new Date(2026, 10, 27, 11, 0, 0);
    const secondRun = await maybeEnqueueDailyMaintenance(repos, laterSameDay);
    expect(secondRun.backupEnqueued).toBe(false);
    expect(secondRun.backupRan).toBe(false);

    await runWorkerTick(repos);

    const backupDbDir = path.join(tmpDir, 'backups', 'db');
    expect(fs.existsSync(backupDbDir)).toBe(true);
    const backupFiles = fs
      .readdirSync(backupDbDir)
      .filter((f) => f.endsWith(repos.maintenance.backupFileExtension));
    expect(backupFiles.length).toBeGreaterThanOrEqual(1);
  });
});
