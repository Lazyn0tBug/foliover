import crypto from 'node:crypto';
import argon2 from 'argon2';

let cachedMasterKey: Buffer | null = null;

function getMasterKey(): Buffer {
  if (cachedMasterKey) {
    return cachedMasterKey;
  }
  const raw = process.env.APP_MASTER_KEY?.trim();
  if (raw && /^[0-9a-fA-F]{64}$/.test(raw)) {
    cachedMasterKey = Buffer.from(raw, 'hex');
    return cachedMasterKey;
  }
  if (raw && raw.length >= 16) {
    cachedMasterKey = crypto.createHash('sha256').update(raw).digest();
    return cachedMasterKey;
  }
  // Ephemeral process-scoped key fallback when APP_MASTER_KEY is not configured in dev preview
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

export async function verifyPassword(plainPassword: string, storedHash: string): Promise<boolean> {
  if (storedHash.startsWith('$argon2')) {
    try {
      const bunPwd = getBunPassword();
      if (bunPwd) {
        return await bunPwd.verify(plainPassword, storedHash);
      }
      return await argon2.verify(storedHash, plainPassword);
    } catch {
      return false;
    }
  }
  // Backwards-compatible verification for legacy scrypt rows before transparent upgrade
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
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
