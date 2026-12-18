import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import { SEED_USERS } from '../../db/src/seed-data.ts';
import type { RepositoryContext } from '../../domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../src/repositories/factory.ts';
import { removeTempDir } from './support/temp-dir.ts';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 10));

describe('SQLite runInTx isolation on the shared DatabaseSync handle', () => {
  let tmpDir: string;
  let repos: RepositoryContext;
  const actorId = SEED_USERS[0].id;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-tx-isolation-'));
    repos = await createRepositoryContext({
      driver: 'sqlite',
      dbPath: path.join(tmpDir, 'tx.sqlite'),
    });
  });

  afterAll(async () => {
    await repos.maintenance.close();
    removeTempDir(tmpDir);
  });

  test('a write made by another request while a transaction is open survives that transaction rolling back', async () => {
    let txStarted!: () => void;
    const txOpen = new Promise<void>((resolve) => {
      txStarted = resolve;
    });

    const failingTx = repos
      .runInTx(async (tx) => {
        await tx.systemConfig.upsertConfig('test.inside_tx', 'tx-value', actorId);
        txStarted();
        await tick(); // the transaction is still open while another request writes
        throw new Error('boom');
      })
      .catch((err: Error) => err.message);

    await txOpen;
    // Unrelated request (e.g. a login counter or an audit row) writing outside the transaction.
    await Promise.all([
      repos.systemConfig.upsertConfig('test.outside_tx', 'outside-value', actorId),
      failingTx,
    ]);

    expect(await failingTx).toBe('boom');
    expect(await repos.systemConfig.getConfigValue('test.inside_tx', null)).toBeNull();
    expect(await repos.systemConfig.getConfigValue<string | null>('test.outside_tx', null)).toBe(
      'outside-value',
    );
  });

  test('another request cannot read uncommitted rows of an open transaction', async () => {
    let txStarted!: () => void;
    const txOpen = new Promise<void>((resolve) => {
      txStarted = resolve;
    });

    const failingTx = repos
      .runInTx(async (tx) => {
        await tx.systemConfig.upsertConfig('test.dirty', 'uncommitted', actorId);
        txStarted();
        await tick();
        throw new Error('rollback');
      })
      .catch(() => undefined);

    await txOpen;
    const seen = await repos.systemConfig.getConfigValue('test.dirty', null);
    await failingTx;
    expect(seen).toBeNull();
  });

  test('a nested runInTx joins the open transaction instead of deadlocking', async () => {
    const result = await Promise.race([
      repos.runInTx(async () =>
        repos.runInTx(async (tx) => {
          await tx.systemConfig.upsertConfig('test.nested', 'ok', actorId);
          return 'done';
        }),
      ),
      new Promise<string>((resolve) => setTimeout(() => resolve('timeout'), 2000)),
    ]);
    expect(result).toBe('done');
    expect(await repos.systemConfig.getConfigValue<string | null>('test.nested', null)).toBe('ok');
  });
});
