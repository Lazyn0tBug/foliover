import { afterEach, describe, expect, test } from 'bun:test';
import { resolveSeedCredentialPolicy, SEED_DEMO_PASSWORD } from '../../db/src/seed-data.ts';
import { assertMasterKeyConfigured } from '../src/security.ts';

const ENV_KEYS = ['NODE_ENV', 'DB_DRIVER', 'APP_MASTER_KEY'] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('seed credential policy', () => {
  test('development keeps the demo password without forcing a change', () => {
    expect(resolveSeedCredentialPolicy({ NODE_ENV: 'development' })).toEqual({
      password: SEED_DEMO_PASSWORD,
      mustChangePwd: false,
    });
  });

  test('production always forces a password change on first login', () => {
    expect(resolveSeedCredentialPolicy({ NODE_ENV: 'production' }).mustChangePwd).toBe(true);
  });

  test('SEED_INITIAL_PASSWORD replaces the demo password and must be long enough', () => {
    expect(
      resolveSeedCredentialPolicy({ SEED_INITIAL_PASSWORD: 'Str0ng-Initial-Pw' }).password,
    ).toBe('Str0ng-Initial-Pw');
    expect(() => resolveSeedCredentialPolicy({ SEED_INITIAL_PASSWORD: 'short' })).toThrow();
  });

  test('SEED_FORCE_PASSWORD_CHANGE=true forces the change outside production', () => {
    expect(resolveSeedCredentialPolicy({ SEED_FORCE_PASSWORD_CHANGE: 'true' }).mustChangePwd).toBe(
      true,
    );
  });
});

describe('APP_MASTER_KEY startup check', () => {
  const goodKey = 'a'.repeat(64);

  test('local SQLite development may run without a key', () => {
    delete process.env.NODE_ENV;
    delete process.env.APP_MASTER_KEY;
    expect(() => assertMasterKeyConfigured({ driver: 'sqlite' })).not.toThrow();
  });

  test('postgres refuses a missing or weak key', () => {
    delete process.env.NODE_ENV;
    delete process.env.APP_MASTER_KEY;
    expect(() => assertMasterKeyConfigured({ driver: 'postgres' })).toThrow();
    process.env.APP_MASTER_KEY = 'just-a-passphrase-123';
    expect(() => assertMasterKeyConfigured({ driver: 'postgres' })).toThrow();
    process.env.APP_MASTER_KEY = goodKey;
    expect(() => assertMasterKeyConfigured({ driver: 'postgres' })).not.toThrow();
  });

  test('production refuses a missing key even on SQLite', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.APP_MASTER_KEY;
    expect(() => assertMasterKeyConfigured({ driver: 'sqlite' })).toThrow();
  });
});
