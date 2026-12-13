import fs from 'node:fs';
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
import { performBackup } from '../../worker/src/worker.ts';

function readStorageStatus(backupFileExtension: string) {
  const backupDir = `${getBackupRoot()}/db`;
  let lastBackupAt: string | null = null;
  if (fs.existsSync(backupDir)) {
    const files = fs
      .readdirSync(backupDir)
      .filter((f) => f.endsWith(backupFileExtension))
      .sort()
      .reverse();
    if (files.length > 0) {
      lastBackupAt = fs.statSync(`${backupDir}/${files[0]}`).mtime.toISOString();
    }
  }

  let diskFreePct = 85;
  try {
    const statFs = fs.statfsSync(getStorageRoot());
    diskFreePct = Math.round((statFs.bavail / Math.max(1, statFs.blocks)) * 100);
  } catch {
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
