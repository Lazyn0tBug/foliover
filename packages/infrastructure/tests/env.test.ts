import { describe, expect, it } from 'bun:test';
import { readEnv } from '../src/env.ts';

describe('readEnv', () => {
  it('fills defaults and treats empty values as unset', () => {
    const env = readEnv({ APP_MASTER_KEY: '', PORT: '' });
    expect(env.PORT).toBe(3000);
    expect(env.DB_DRIVER).toBe('sqlite');
    expect(env.APP_MASTER_KEY).toBeUndefined();
    expect(env.DAILY_MAINTENANCE_ENABLED).toBe(true);
    expect(env.MAINTENANCE_CRON_HOUR).toBe(2);
    expect(env.TRUST_PROXY_HOPS).toBe(0);
  });

  it('parses flags, numbers and the driver case-insensitively', () => {
    const env = readEnv({
      COOKIE_SECURE: 'TRUE',
      PG_POOL_MAX: '30',
      DB_DRIVER: ' Postgres ',
      TRUST_PROXY_HOPS: '1',
    });
    expect(env.COOKIE_SECURE).toBe(true);
    expect(env.PG_POOL_MAX).toBe(30);
    expect(env.DB_DRIVER).toBe('postgres');
    expect(env.TRUST_PROXY_HOPS).toBe(1);
  });

  it('lists every bad setting in one error', () => {
    expect(() => readEnv({ PORT: 'abc', DB_DRIVER: 'mysql', MAINTENANCE_CRON_HOUR: '25' })).toThrow(
      /PORT[\s\S]*DB_DRIVER[\s\S]*MAINTENANCE_CRON_HOUR/,
    );
  });
});
