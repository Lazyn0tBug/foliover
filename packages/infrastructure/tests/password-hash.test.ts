/**
 * 密码哈希只用 Bun 内置的 Argon2id：参数按 DOC-02 §3.1（64MB、3 次迭代），
 * 只认 `$argon2id$` 哈希，旧的 scrypt、bcrypt、argon2i 等其他格式一律校验失败。
 */
import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import crypto from 'node:crypto';
import { hashPassword, verifyPassword } from '../src/security.ts';
import { ARGON2_HEAVY_TIMEOUT_MS } from './support/timeouts.ts';

// 本文件的用例多次登录、改密，Argon2id 每次约 0.2 秒，单独放宽超时
setDefaultTimeout(ARGON2_HEAVY_TIMEOUT_MS);

describe('password hashing', () => {
  test('hashes with Argon2id at 64MB / 3 iterations and verifies the right password only', async () => {
    const hash = await hashPassword('Correct-Horse@2026');
    expect(hash.startsWith('$argon2id$v=19$m=65536,t=3,')).toBe(true);
    expect(await verifyPassword('Correct-Horse@2026', hash)).toBe(true);
    expect(await verifyPassword('wrong-password', hash)).toBe(false);
    // 每次加盐不同
    expect(await hashPassword('Correct-Horse@2026')).not.toBe(hash);
  });

  test('rejects legacy scrypt hashes even with the right password', async () => {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync('legacy-pass', salt, 64, { N: 16384, r: 8, p: 1 });
    const legacy = `scrypt$16384$8$1$${salt}$${derived.toString('hex')}`;
    expect(await verifyPassword('legacy-pass', legacy)).toBe(false);
  });

  test('rejects other algorithms that Bun.password would otherwise accept', async () => {
    const bcrypt = await Bun.password.hash('pw-123456', { algorithm: 'bcrypt', cost: 4 });
    expect(await verifyPassword('pw-123456', bcrypt)).toBe(false);
    const argon2i = await Bun.password.hash('pw-123456', { algorithm: 'argon2i' });
    expect(await verifyPassword('pw-123456', argon2i)).toBe(false);
  });

  test('a corrupted Argon2id hash fails instead of throwing', async () => {
    expect(await verifyPassword('anything', '$argon2id$broken')).toBe(false);
    expect(await verifyPassword('anything', '')).toBe(false);
  });
});
