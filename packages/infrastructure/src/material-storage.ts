/**
 * 资料文件的存放：存储目录（STORAGE_ROOT）下的 materials/，按内容（SHA-256）寻址，同一内容只存一份。
 * 写入前检查扩展名、大小与文件头；数据库只记相对位置，搬到另一台机器或另一种操作系统后仍能找到。
 */
import fs from 'node:fs';
import path from 'pathe';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { MaterialFileStorage } from '../../domain/src/ports/services.ts';
import { log } from './logger.ts';
import { resolveArtifactDiskPath, storeContentAddressedArtifact } from './storage.ts';

const MIME_BY_EXT: Record<string, string> = {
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

export function createMaterialFileStorage(): MaterialFileStorage {
  return {
    saveMaterialFile({ name, content, allowedExts, maxSizeMb }) {
      const buffer = Buffer.isBuffer(content)
        ? content
        : Buffer.from(content.buffer, content.byteOffset, content.byteLength);
      const stored = storeContentAddressedArtifact({
        originalName: name,
        buffer,
        allowedExts,
        maxSizeMb,
        folder: 'materials',
      });
      return {
        fileName: path.basename(name),
        fileSize: stored.fileSizeBytes,
        mimeType: MIME_BY_EXT[stored.fileExt] ?? 'application/octet-stream',
        checksum: stored.fileHash,
        storagePath: stored.storageUri,
      };
    },
    readMaterialFile(storagePath) {
      const diskPath = resolveArtifactDiskPath(storagePath);
      if (!fs.existsSync(diskPath)) {
        throw new DomainError('NOT_FOUND', '资料文件不在存储目录中，请联系系统管理员');
      }
      return new Uint8Array(fs.readFileSync(diskPath));
    },
    // 记录已经删除，删文件失败只留下一个多余的文件，记一条告警，不让清理失败
    removeMaterialFile(storagePath) {
      try {
        fs.rmSync(resolveArtifactDiskPath(storagePath), { force: true });
      } catch (err) {
        log.warn('material.file_remove_failed', { storagePath, err });
      }
    },
  };
}
