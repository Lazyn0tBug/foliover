import { describe, expect, test } from 'bun:test';
import {
  AI_TRACE_PURGE_CONFIG_KEY,
  BACKUPS_TO_KEEP,
  LAST_AUTO_BACKUP_CONFIG_KEY,
  isAiTracePurgeDue,
  isDailyBackupDue,
  performBackup,
  runDailyBackup,
  type MaintenanceContext,
} from '../src/maintenance.ts';

// 维护用例只经仓储与 BackupStorage 端口做事；这里用假的仓储与端口验证流程与记录。
// 调度（重试间隔、错误日志限流）在 apps/worker，由 apps/api/tests 的 worker 测试覆盖。

const DAY_MS = 24 * 60 * 60 * 1000;
const schedule = { enabled: true, cronHour: 2 };

function fakeContext(config: Record<string, string> = {}) {
  const calls = {
    snapshotPaths: [] as string[],
    pruned: [] as Array<{ ext: string; keep: number }>,
    configWrites: [] as Array<{ key: string; value: unknown }>,
    audits: [] as Array<Record<string, unknown>>,
    logs: [] as string[],
    order: [] as string[],
  };
  const systemConfig = {
    getConfigValue: async (key: string, fallback: unknown) => config[key] ?? fallback,
    upsertConfig: async (key: string, value: unknown) => {
      calls.order.push('config');
      calls.configWrites.push({ key, value });
    },
  };
  const audit = {
    recordAuditLog: async (entry: Record<string, unknown>) => {
      calls.order.push('audit');
      calls.audits.push(entry);
    },
  };
  const repos = {
    systemConfig,
    audit,
    maintenance: {
      backupFileExtension: '.sqlite',
      backupDatabaseSnapshot: async (p: string) => {
        calls.order.push('snapshot');
        calls.snapshotPaths.push(p);
      },
    },
    runInTx: async (fn: (tx: unknown) => Promise<unknown>) => fn({ systemConfig, audit }),
  };
  const ctx: MaintenanceContext = {
    repos: repos as unknown as MaintenanceContext['repos'],
    services: {
      newBackupFilePath: (ext) => `/backups/db/foliover_2026-12-17T02-00-00-000Z${ext}`,
      pruneBackups: (ext, keep) => {
        calls.pruned.push({ ext, keep });
        return ['old-1.sqlite'];
      },
      readStorageStatus: () => ({ lastBackupAt: null, diskFreePct: 50 }),
    },
    traceId: 'trace-1',
    log: {
      info: (event) => calls.logs.push(event),
      warn: (event) => calls.logs.push(event),
      error: (event) => calls.logs.push(event),
    },
  };
  return { ctx, calls };
}

describe('performBackup', () => {
  test('snapshots into the path from BackupStorage, keeps 14 and returns only the file name', async () => {
    const { ctx, calls } = fakeContext();
    const result = await performBackup(ctx);
    expect(calls.snapshotPaths).toEqual(['/backups/db/foliover_2026-12-17T02-00-00-000Z.sqlite']);
    expect(calls.pruned).toEqual([{ ext: '.sqlite', keep: BACKUPS_TO_KEEP }]);
    expect(result.backupFile).toBe('foliover_2026-12-17T02-00-00-000Z.sqlite');
    expect(calls.logs).toEqual(['backup.completed']);
  });
});

describe('isDailyBackupDue', () => {
  test('not due while switched off or before the maintenance hour', async () => {
    const { ctx } = fakeContext();
    const at3 = new Date(2026, 11, 17, 3, 0, 0);
    expect(
      await isDailyBackupDue(ctx, { now: at3, schedule: { enabled: false, cronHour: 2 } }),
    ).toEqual({ due: false, scheduledDate: '2026-12-17' });
    expect(
      (await isDailyBackupDue(ctx, { now: new Date(2026, 11, 17, 1, 59, 0), schedule })).due,
    ).toBe(false);
  });

  test('due once a day: not again after today is recorded', async () => {
    const now = new Date(2026, 11, 17, 3, 0, 0);
    expect((await isDailyBackupDue(fakeContext().ctx, { now, schedule })).due).toBe(true);
    const done = fakeContext({ [LAST_AUTO_BACKUP_CONFIG_KEY]: '2026-12-17' });
    expect((await isDailyBackupDue(done.ctx, { now, schedule })).due).toBe(false);
  });
});

describe('runDailyBackup', () => {
  test('records the date and a SYSTEM audit only after the snapshot succeeds', async () => {
    const { ctx, calls } = fakeContext();
    await runDailyBackup(ctx, { scheduledDate: '2026-12-17' });
    expect(calls.order).toEqual(['snapshot', 'config', 'audit']);
    expect(calls.configWrites).toEqual([{ key: LAST_AUTO_BACKUP_CONFIG_KEY, value: '2026-12-17' }]);
    expect(calls.audits[0]).toMatchObject({
      traceId: 'trace-1',
      actorId: null,
      actorRole: 'SYSTEM',
      action: 'BACKUP_RUN',
      targetId: 'foliover_2026-12-17T02-00-00-000Z.sqlite',
      diffSnapshot: { source: 'DAILY_CRON', scheduledDate: '2026-12-17' },
    });
    expect(calls.logs).toEqual(['backup.completed', 'maintenance.daily_completed']);
  });

  test('a failed snapshot writes nothing and passes the error on', async () => {
    const { ctx, calls } = fakeContext();
    ctx.repos.maintenance.backupDatabaseSnapshot = async () => {
      throw new Error('disk full');
    };
    await expect(runDailyBackup(ctx, { scheduledDate: '2026-12-17' })).rejects.toThrow('disk full');
    expect(calls.configWrites).toEqual([]);
    expect(calls.audits).toEqual([]);
  });
});

describe('isAiTracePurgeDue', () => {
  const now = new Date(2026, 11, 17, 3, 0, 0);

  test('due when never run or the last run is unreadable', async () => {
    expect(await isAiTracePurgeDue(fakeContext().ctx, { now, schedule })).toBe(true);
    const bad = fakeContext({ [AI_TRACE_PURGE_CONFIG_KEY]: 'not-a-date' });
    expect(await isAiTracePurgeDue(bad.ctx, { now, schedule })).toBe(true);
  });

  test('waits 15 days after the last run, and follows the same switch and hour', async () => {
    const ranAt = (days: number) =>
      fakeContext({
        [AI_TRACE_PURGE_CONFIG_KEY]: new Date(now.getTime() - days * DAY_MS).toISOString(),
      }).ctx;
    expect(await isAiTracePurgeDue(ranAt(14), { now, schedule })).toBe(false);
    expect(await isAiTracePurgeDue(ranAt(15), { now, schedule })).toBe(true);
    expect(
      await isAiTracePurgeDue(fakeContext().ctx, {
        now,
        schedule: { enabled: false, cronHour: 2 },
      }),
    ).toBe(false);
    expect(
      await isAiTracePurgeDue(fakeContext().ctx, {
        now: new Date(2026, 11, 17, 1, 0, 0),
        schedule,
      }),
    ).toBe(false);
  });
});
