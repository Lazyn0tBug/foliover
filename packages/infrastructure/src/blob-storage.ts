/**
 * 统一内容寻址文件托管（DOC-10-COMMON-CAPABILITIES §5.2）：
 * 封装 SHA-256 去重写入、扩展名与魔数校验、路径穿越防护、安全读取、删除与孤儿文件清理，
 * 供项目资料、签字材料、线下打分表原件、通报附件等业务统一复用。
 */
import fs from 'node:fs';
import path from 'pathe';
import { DomainError } from '../../domain/src/common/errors.ts';
import {
  getStorageRoot,
  resolveArtifactDiskPath,
  storeContentAddressedArtifact,
  toStorageUri,
} from './storage.ts';
import { resolveInside } from './paths.ts';

export const BLOB_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.wps': 'application/vnd.ms-works',
  '.et': 'application/vnd.ms-excel',
  '.dps': 'application/vnd.ms-powerpoint',
  '.ofd': 'application/ofd',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.zip': 'application/zip',
  '.7z': 'application/x-7z-compressed',
  '.rar': 'application/vnd.rar',
};

export interface BlobPutInput {
  originalName: string;
  content: Buffer | Uint8Array;
  allowedExts: readonly string[];
  maxSizeMb: number;
  folder?: string;
}

export interface StoredBlob {
  fileName: string;
  fileExt: string;
  fileSizeBytes: number;
  mimeType: string;
  sha256: string;
  storageUri: string;
}

export interface BlobStorage {
  put(input: BlobPutInput): StoredBlob;
  get(storageUri: string): Uint8Array;
  exists(storageUri: string): boolean;
  remove(storageUri: string): boolean;
  /** 扫描指定子目录，删除不在 `referencedUris` 中的孤儿文件，返回清理个数 */
  gcOrphans(folder: string, referencedUris: ReadonlySet<string>): number;
}

export function mimeTypeOfExt(ext: string): string {
  return BLOB_MIME_BY_EXT[ext.toLowerCase()] ?? 'application/octet-stream';
}

export function createLocalBlobStorage(): BlobStorage {
  return {
    put({ originalName, content, allowedExts, maxSizeMb, folder }) {
      const buffer = Buffer.isBuffer(content)
        ? content
        : Buffer.from(content.buffer, content.byteOffset, content.byteLength);
      const stored = storeContentAddressedArtifact({
        originalName,
        buffer,
        allowedExts,
        maxSizeMb,
        folder,
      });
      return {
        fileName: path.basename(originalName),
        fileExt: stored.fileExt,
        fileSizeBytes: stored.fileSizeBytes,
        mimeType: mimeTypeOfExt(stored.fileExt),
        sha256: stored.fileHash,
        storageUri: stored.storageUri,
      };
    },
    get(storageUri) {
      const diskPath = resolveArtifactDiskPath(storageUri);
      if (!fs.existsSync(diskPath)) {
        throw new DomainError('NOT_FOUND', '文件不在存储目录中，请联系系统管理员');
      }
      return new Uint8Array(fs.readFileSync(diskPath));
    },
    exists(storageUri) {
      return fs.existsSync(resolveArtifactDiskPath(storageUri));
    },
    remove(storageUri) {
      const diskPath = resolveArtifactDiskPath(storageUri);
      if (!fs.existsSync(diskPath)) return false;
      fs.rmSync(diskPath, { force: true });
      return true;
    },
    gcOrphans(folder, referencedUris) {
      const root = getStorageRoot();
      const folderPath = resolveInside(root, folder);
      if (!folderPath || !fs.existsSync(folderPath)) return 0;

      const normalizedRefs = new Set(Array.from(referencedUris, (u) => toStorageUri(u)));
      let removed = 0;

      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
          } else if (entry.isFile()) {
            const relUri = toStorageUri(path.relative(root, full));
            if (!normalizedRefs.has(relUri)) {
              fs.rmSync(full, { force: true });
              removed += 1;
            }
          }
        }
      };

      walk(folderPath);
      return removed;
    },
  };
}
