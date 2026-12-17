import fs from 'node:fs';
import path from 'pathe';
import { runDashboardAnalysisAgent } from '../../../packages/agent-harness/src/dashboard-analysis.ts';
import { testModelEndpointConnectivity } from '../../../packages/agent-harness/src/model-router.ts';
import { buildHybridExecutionExportWorkbook } from '../../../packages/infrastructure/src/doc-extract.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import type { PlatformServices } from '../../../packages/domain/src/ports/services.ts';
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  maskApiKey,
  verifyPassword,
} from '../../../packages/infrastructure/src/security.ts';
import { getBackupRoot, getStorageRoot } from '../../../packages/infrastructure/src/storage.ts';
import { logger } from '../../../packages/infrastructure/src/logger.ts';
import { listFilesNewestFirst } from '../../../packages/infrastructure/src/paths.ts';
import { performBackup } from '../../worker/src/worker.ts';

function readStorageStatus(backupFileExtension: string) {
  const backupDir = path.join(getBackupRoot(), 'db');
  const [latest] = listFilesNewestFirst(backupDir, backupFileExtension);
  const lastBackupAt = latest
    ? fs.statSync(path.join(backupDir, latest)).mtime.toISOString()
    : null;

  let diskFreePct = 85;
  try {
    const statFs = fs.statfsSync(getStorageRoot());
    diskFreePct = Math.round((statFs.bavail / Math.max(1, statFs.blocks)) * 100);
  } catch (err) {
    // 读不到磁盘信息时沿用原来的默认值，但要留下记录，免得监控页面的数字被误当成真实值
    logger.warn(
      { err, storageRoot: getStorageRoot() },
      'readStorageStatus: 无法读取磁盘剩余空间，使用默认值',
    );
    diskFreePct = 85;
  }
  return { lastBackupAt, diskFreePct };
}

/** 用 infrastructure 的实现组装用例层需要的平台服务端口。 */
export function createPlatformServices(repos: RepositoryContext): PlatformServices {
  return {
    hashPassword,
    verifyPassword,
    encryptSecret,
    decryptSecret,
    maskApiKey,
    testModelEndpointConnectivity,
    performBackup: () => performBackup(repos),
    buildExecutionExportWorkbook: async (input) =>
      new Uint8Array(await buildHybridExecutionExportWorkbook(input)),
    runDashboardAnalysis: (input) => runDashboardAnalysisAgent({ repos, ...input }),
    readStorageStatus,
  };
}
