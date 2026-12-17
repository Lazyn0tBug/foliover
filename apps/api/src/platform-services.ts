import fs from 'node:fs';
import path from 'pathe';
import { runDashboardAnalysisAgent } from '../../../packages/agent-harness/src/dashboard-analysis.ts';
import { testModelEndpointConnectivity } from '../../../packages/agent-harness/src/model-router.ts';
import {
  compileExcelToRubric,
  runHybridRubricCopilot,
} from '../../../packages/agent-harness/src/rubric-copilot.ts';
import {
  buildHybridExecutionExportWorkbook,
  extractExcelForRubricCompile,
  parseUserImportFile,
} from '../../../packages/infrastructure/src/doc-extract.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import type { PlatformServices } from '../../../packages/domain/src/ports/services.ts';
import {
  decryptSecret,
  encryptSecret,
  generateSessionToken,
  hashPassword,
  maskApiKey,
  passwordNeedsRehash,
  verifyPassword,
} from '../../../packages/infrastructure/src/security.ts';
import { getBackupRoot, getStorageRoot } from '../../../packages/infrastructure/src/storage.ts';
import { createLogThrottle, log } from '../../../packages/infrastructure/src/logger.ts';
import { listFilesNewestFirst } from '../../../packages/infrastructure/src/paths.ts';
import { performBackup } from '../../worker/src/worker.ts';

const storageWarnThrottle = createLogThrottle(60 * 60 * 1000);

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
    // 监控页每次打开都会读一次，同一问题一小时只记一条
    const { emit, suppressed } = storageWarnThrottle('statfs');
    if (emit) {
      log.warn('storage.disk_stat_failed', {
        storageRoot: getStorageRoot(),
        fallbackFreePct: 85,
        suppressedSinceLast: suppressed,
        err,
      });
    }
    diskFreePct = 85;
  }
  return { lastBackupAt, diskFreePct };
}

/** 上传内容在接口层本来就是 Buffer；端口用 Uint8Array，这里不复制地转回去。 */
function asBuffer(content: Uint8Array): Buffer {
  return Buffer.isBuffer(content)
    ? content
    : Buffer.from(content.buffer, content.byteOffset, content.byteLength);
}

/** 用 infrastructure 的实现组装用例层需要的平台服务端口。 */
export function createPlatformServices(repos: RepositoryContext): PlatformServices {
  return {
    hashPassword,
    verifyPassword,
    passwordNeedsRehash,
    generateSessionToken,
    encryptSecret,
    decryptSecret,
    maskApiKey,
    testModelEndpointConnectivity,
    performBackup: () => performBackup(repos),
    buildExecutionExportWorkbook: async (input) =>
      new Uint8Array(await buildHybridExecutionExportWorkbook(input)),
    runDashboardAnalysis: (input) => runDashboardAnalysisAgent({ repos, ...input }),
    parseUserImportWorkbook: (content) => parseUserImportFile(asBuffer(content)),
    async compileRubricFromExcel({ content, ...input }) {
      const extracted = await extractExcelForRubricCompile(asBuffer(content));
      const compiled = await compileExcelToRubric({ repos, ...input, extracted });
      return {
        ...compiled,
        source: {
          sheetNames: extracted.sheetNames,
          hasMergedCells: extracted.hasMergedCells,
          totalNotesCount: extracted.totalNotesCount,
        },
      };
    },
    async runRubricCopilot(input) {
      const res = await runHybridRubricCopilot({ repos, ...input });
      return {
        status: res.status,
        traceRecordId: res.traceRecordId,
        assistantMessage: res.assistantMessage,
        output: res.output
          ? { schemaJson: res.output.schemaJson, sopMarkdown: res.output.sopMarkdown }
          : undefined,
        appliedTools: res.appliedTools,
        errors: res.errors,
      };
    },
    readStorageStatus,
  };
}
