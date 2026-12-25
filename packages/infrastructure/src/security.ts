import crypto from 'node:crypto';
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

/**
 * 密码哈希：一律 Argon2id（64MB 内存、3 次迭代，DOC-04 §3.1），由 Bun 内置的 `Bun.password` 计算，
 * 存标准 PHC 字符串（`$argon2id$v=19$m=65536,t=3,p=1$…`）。
 *
 * 不再依赖 npm 的 `argon2` 包：服务（API、worker、Docker 镜像）一律在 Bun 下运行，那条后备分支
 * 从未执行，却在安装时带进 cross-env → cross-spawn 的漏洞（审查 S3）。也不再兼容旧的 `scrypt$`
 * 哈希及登录时透明升级：库里只认 `$argon2id$`，其他格式一律校验失败并记日志，由管理员重置密码。
 */
type BunPasswordApi = {
  hash: (
    password: string,
    opts?: { algorithm: 'argon2id'; memoryCost?: number; timeCost?: number },
  ) => Promise<string>;
  verify: (password: string, hash: string) => Promise<boolean>;
};

const ARGON2ID_PREFIX = '$argon2id$';

function bunPassword(): BunPasswordApi {
  const g = globalThis as { Bun?: { password?: BunPasswordApi } };
  const api = g.Bun?.password;
  if (!api) {
    // 只会在用 Node 等其他运行时启动时出现：直接失败，不悄悄换成别的算法
    throw new Error('密码哈希需要 Bun 运行时（Bun.password）；请用 bun 启动服务。');
  }
  return api;
}

export async function hashPassword(plainPassword: string): Promise<string> {
  return bunPassword().hash(plainPassword, {
    algorithm: 'argon2id',
    memoryCost: 65536, // 64 MB per DOC-04 §3.1
    timeCost: 3, // 3 iterations per DOC-04 §3.1
  });
}

/**
 * 校验密码。只接受 Argon2id 哈希：`Bun.password.verify` 本身也认 bcrypt 与 argon2i/argon2d，
 * 这里先按前缀拦下，库里不应出现、也不再接受其他算法。
 */
export async function verifyPassword(plainPassword: string, storedHash: string): Promise<boolean> {
  if (!storedHash.startsWith(ARGON2ID_PREFIX)) {
    log.warn('security.password_hash_invalid', { reason: '不是 Argon2id 哈希' });
    return false;
  }
  try {
    return await bunPassword().verify(plainPassword, storedHash);
  } catch (err) {
    // 存储的哈希本身损坏：按校验失败处理，但要留下记录（不是用户输错密码）
    log.warn('security.password_hash_invalid', { err });
    return false;
  }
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
