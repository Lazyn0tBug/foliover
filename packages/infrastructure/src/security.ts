import crypto from 'node:crypto';
import argon2 from 'argon2';
import { log } from './logger.ts';
import { readEnv } from './env.ts';

let cachedMasterKey: Buffer | null = null;

const HEX_MASTER_KEY = /^[0-9a-fA-F]{64}$/;

/**
 * Production and PostgreSQL deployments persist encrypted model API keys across restarts, so they
 * must use a fixed, full-strength 32-byte key (64 hex chars). Only local SQLite development may fall
 * back to a passphrase-derived or ephemeral key.
 */
function isStrictMasterKeyMode(driver?: string): boolean {
  const env = readEnv();
  const effectiveDriver = (driver ?? env.DB_DRIVER).trim().toLowerCase();
  return env.NODE_ENV === 'production' || effectiveDriver === 'postgres';
}

/** Fail fast at startup instead of silently encrypting with a key that is lost on restart. */
export function assertMasterKeyConfigured(opts?: { driver?: string }): void {
  if (!isStrictMasterKeyMode(opts?.driver)) {
    return;
  }
  const raw = readEnv().APP_MASTER_KEY;
  if (!raw || !HEX_MASTER_KEY.test(raw)) {
    throw new Error(
      'APP_MASTER_KEY 必须配置为 64 位十六进制字符串（32 字节）：生产环境或 DB_DRIVER=postgres 时不允许缺省或弱密钥。可用 `openssl rand -hex 32` 生成。',
    );
  }
}

function getMasterKey(): Buffer {
  if (cachedMasterKey) {
    return cachedMasterKey;
  }
  assertMasterKeyConfigured();
  const raw = readEnv().APP_MASTER_KEY;
  if (raw && HEX_MASTER_KEY.test(raw)) {
    cachedMasterKey = Buffer.from(raw, 'hex');
    return cachedMasterKey;
  }
  if (raw && raw.length >= 16) {
    log.warn('security.master_key_weak', {
      reason: 'APP_MASTER_KEY 不是 64 位十六进制，改由口令派生密钥（仅限开发环境）',
    });
    cachedMasterKey = crypto.createHash('sha256').update(raw).digest();
    return cachedMasterKey;
  }
  // Ephemeral process-scoped key: secrets encrypted with it cannot be decrypted after a restart.
  log.warn('security.master_key_missing', {
    reason:
      '未设置 APP_MASTER_KEY，改用临时密钥；重启后已加密的模型 API Key 将无法解密（仅限开发环境）',
  });
  cachedMasterKey = crypto.randomBytes(32);
  return cachedMasterKey;
}

type BunPasswordApi = {
  hash: (
    password: string,
    opts?: { algorithm: 'argon2id'; memoryCost?: number; timeCost?: number },
  ) => Promise<string>;
  verify: (password: string, hash: string) => Promise<boolean>;
};

function getBunPassword(): BunPasswordApi | undefined {
  const g = globalThis as { Bun?: { password?: BunPasswordApi } };
  return g.Bun?.password;
}

export async function hashPassword(plainPassword: string): Promise<string> {
  const bunPwd = getBunPassword();
  if (bunPwd) {
    return bunPwd.hash(plainPassword, {
      algorithm: 'argon2id',
      memoryCost: 65536, // 64 MB per DOC-02 §3.1
      timeCost: 3, // 3 iterations per DOC-02 §3.1
    });
  }
  return argon2.hash(plainPassword, {
    type: argon2.argon2id,
    memoryCost: 65536, // 64 MB per DOC-02 §3.1
    timeCost: 3, // 3 iterations per DOC-02 §3.1
    parallelism: 1,
  });
}

/** 存储的哈希不是当前算法（argon2id）时返回 true：登录成功后应以新算法重算并保存。 */
export function passwordNeedsRehash(storedHash: string): boolean {
  return !String(storedHash).startsWith('$argon2id$');
}

export async function verifyPassword(plainPassword: string, storedHash: string): Promise<boolean> {
  if (storedHash.startsWith('$argon2')) {
    try {
      const bunPwd = getBunPassword();
      if (bunPwd) {
        return await bunPwd.verify(plainPassword, storedHash);
      }
      return await argon2.verify(storedHash, plainPassword);
    } catch (err) {
      // 存储的哈希本身损坏或格式不对：按校验失败处理，但要留下记录（不是用户输错密码）
      log.warn('security.password_hash_invalid', { err });
      return false;
    }
  }
  // Backwards-compatible verification for legacy scrypt rows before transparent upgrade
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    log.warn('security.password_hash_invalid', { reason: '无法识别的密码哈希格式' });
    return false;
  }
  const [, nStr, rStr, pStr, salt, expectedHex] = parts;
  const N = Number(nStr);
  const r = Number(rStr);
  const p = Number(pStr);
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(plainPassword, salt, 64, { N, r, p });
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateSessionToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  return { rawToken, tokenHash };
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function encryptSecret(plaintext: string): string {
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(ciphertext: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 3) {
    throw new Error('密文格式无效');
  }
  const [ivHex, tagHex, encHex] = parts;
  const key = getMasterKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) return '****';
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, 2)}****${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}
