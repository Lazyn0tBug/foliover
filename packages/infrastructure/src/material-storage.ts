/**
 * 资料文件的存放：委托统一内容寻址托管（blob-storage.ts）写入 STORAGE_ROOT/materials/。
 */
import type { MaterialFileStorage } from '../../domain/src/ports/services.ts';
import { createLocalBlobStorage } from './blob-storage.ts';
import { log } from './logger.ts';

export function createMaterialFileStorage(): MaterialFileStorage {
  const blobs = createLocalBlobStorage();
  return {
    saveMaterialFile({ name, content, allowedExts, maxSizeMb }) {
      const stored = blobs.put({
        originalName: name,
        content,
        allowedExts,
        maxSizeMb,
        folder: 'materials',
      });
      return {
        fileName: stored.fileName,
        fileSize: stored.fileSizeBytes,
        mimeType: stored.mimeType,
        checksum: stored.sha256,
        storagePath: stored.storageUri,
      };
    },
    readMaterialFile(storagePath) {
      return blobs.get(storagePath);
    },
    // 记录已经删除，删文件失败只留下一个多余的文件，记一条告警，不让清理失败
    removeMaterialFile(storagePath) {
      try {
        blobs.remove(storagePath);
      } catch (err) {
        log.warn('material.file_remove_failed', { storagePath, err });
      }
    },
  };
}
