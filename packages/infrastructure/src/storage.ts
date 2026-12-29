import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'pathe';
import { DomainError } from '../../domain/src/common/errors.ts';
import { readEnv } from './env.ts';
import { ensureDir, resolveInside } from './paths.ts';

export function getStorageRoot(): string {
  return path.resolve(readEnv().STORAGE_ROOT ?? path.resolve(process.cwd(), 'data', 'artifacts'));
}

export function getBackupRoot(): string {
  return path.resolve(readEnv().BACKUP_DIR ?? path.resolve(process.cwd(), 'data', 'backups'));
}

function startsWith(buffer: Buffer, bytes: readonly number[]): boolean {
  return buffer.length >= bytes.length && bytes.every((b, i) => buffer[i] === b);
}

function isZip(buffer: Buffer): boolean {
  // 普通 ZIP 与空 ZIP（只有目录结尾记录）
  return (
    startsWith(buffer, [0x50, 0x4b, 0x03, 0x04]) || startsWith(buffer, [0x50, 0x4b, 0x05, 0x06])
  );
}

function isOle2(buffer: Buffer): boolean {
  return startsWith(buffer, [0xd0, 0xcf, 0x11, 0xe0]);
}

export function detectFileSignatureValid(ext: string, buffer: Buffer): boolean {
  const lower = ext.toLowerCase();
  if (buffer.length === 0) return false;

  // Reject executable headers immediately (PE MZ, ELF, Mach-O, Shebang script)
  if (
    (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) ||
    (buffer.length >= 4 &&
      buffer[0] === 0x7f &&
      buffer[1] === 0x45 &&
      buffer[2] === 0x4c &&
      buffer[3] === 0x46) ||
    (buffer.length >= 2 && buffer[0] === 0x23 && buffer[1] === 0x21)
  ) {
    return false;
  }

  switch (lower) {
    case '.pdf':
      return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    case '.docx':
    case '.xlsx':
    case '.pptx':
    case '.doc':
    case '.xls':
    case '.ppt':
    case '.wps':
    case '.et':
    case '.dps':
      // 新版办公文档是 ZIP（PK\x03\x04），旧版与金山 WPS 的是 OLE2（\xD0\xCF\x11\xE0）
      return isZip(buffer) || isOle2(buffer);
    case '.ofd':
    case '.zip':
      return isZip(buffer);
    case '.7z':
      return startsWith(buffer, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]);
    case '.rar':
      return startsWith(buffer, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]);
    case '.png':
      return (
        buffer.length >= 4 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
      );
    case '.jpg':
    case '.jpeg':
      return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case '.txt':
    case '.md':
    case '.csv': {
      // Ensure no null bytes in text files
      const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
      for (let i = 0; i < sample.length; i++) {
        if (sample[i] === 0) return false;
      }
      return true;
    }
    default:
      return false;
  }
}

export function storeContentAddressedArtifact(params: {
  originalName: string;
  buffer: Buffer;
  allowedExts: readonly string[];
  maxSizeMb: number;
  /** 存储目录下的子目录，默认 artifacts */
  folder?: string;
}): { fileExt: string; fileHash: string; storageUri: string; fileSizeBytes: number } {
  const maxBytes = params.maxSizeMb * 1024 * 1024;
  if (params.buffer.length > maxBytes) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `文件大小超过系统限制（最大 ${params.maxSizeMb} MB）`,
    );
  }

  const ext = path.extname(params.originalName).toLowerCase();
  const normalizedAllowed = new Set(params.allowedExts.map((e) => e.toLowerCase()));
  if (!ext || !normalizedAllowed.has(ext)) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `不支持的文件扩展名「${ext || '未知'}」，允许类型：${Array.from(normalizedAllowed).join(', ')}`,
    );
  }

  if (!detectFileSignatureValid(ext, params.buffer)) {
    throw new DomainError('VALIDATION_ERROR', `文件二进制头签名与扩展名 ${ext} 不匹配，拒绝上传`);
  }

  const fileHash = crypto.createHash('sha256').update(params.buffer).digest('hex');
  // storageUri 存进数据库，必须与操作系统无关：一律用 `/` 分隔（pathe 保证这一点），
  // 这样在 Windows 上传的文件，数据库搬到 Linux 后仍能找到，反之亦然。
  const storageUri = toStorageUri(
    params.folder ?? 'artifacts',
    fileHash.slice(0, 2),
    `${fileHash}${ext}`,
  );
  const targetPath = resolveArtifactDiskPath(storageUri);
  ensureDir(path.dirname(targetPath));

  if (!fs.existsSync(targetPath)) {
    fs.writeFileSync(targetPath, params.buffer);
  }

  return {
    fileExt: ext,
    fileHash,
    storageUri,
    fileSizeBytes: params.buffer.length,
  };
}

/** 由相对片段生成写入数据库的 storageUri：`/` 分隔、无前导 `/`。 */
export function toStorageUri(...segments: string[]): string {
  return path.join(...segments).replace(/^\/+/, '');
}

/**
 * 把 storageUri 解析成存储根目录下的磁盘路径；越出存储根目录时拒绝。
 * 兼容旧数据：此前在 Windows 上写入的 storageUri 可能是 `artifacts\ab\…`，pathe 会把反斜杠规范成 `/`。
 */
export function resolveArtifactDiskPath(storageUri: string): string {
  const resolved = resolveInside(getStorageRoot(), storageUri);
  if (resolved === null) {
    throw new DomainError('FORBIDDEN_ROLE', '非法文件路径访问');
  }
  return resolved;
}
