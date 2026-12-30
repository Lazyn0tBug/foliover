import { runDashboardAnalysisAgent } from '../../../packages/agent-harness/src/dashboard-analysis.ts';
import { testModelEndpointConnectivity } from '../../../packages/agent-harness/src/model-router.ts';
import {
  compileExcelToRubric,
  runHybridRubricCopilot,
} from '../../../packages/agent-harness/src/rubric-copilot.ts';
import { extractExcelForRubricCompile } from '../../../packages/infrastructure/src/excel/rubric-extract.ts';
import { parseUserImportFile } from '../../../packages/infrastructure/src/excel/user-import.ts';
import { buildHybridExecutionExportWorkbook } from '../../../packages/infrastructure/src/excel/execution-export.ts';
import {
  buildOfflineScoreSheetWorkbook,
  parseOfflineScoreSheetWorkbook,
} from '../../../packages/infrastructure/src/excel/score-sheet.ts';
import { createBackupStorage } from '../../../packages/infrastructure/src/backup-storage.ts';
import { createMaterialFileStorage } from '../../../packages/infrastructure/src/material-storage.ts';
import {
  resolveArtifactDiskPath,
  storeContentAddressedArtifact,
} from '../../../packages/infrastructure/src/storage.ts';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import fs from 'node:fs';
import path from 'pathe';
import { readEnv } from '../../../packages/infrastructure/src/env.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import type { PlatformServices } from '../../../packages/domain/src/ports/services.ts';
import {
  decryptSecret,
  encryptSecret,
  generateSessionToken,
  hashPassword,
  maskApiKey,
  verifyPassword,
} from '../../../packages/infrastructure/src/security.ts';

/** 上传内容在接口层本来就是 Buffer；端口用 Uint8Array，这里不复制地转回去。 */
function asBuffer(content: Uint8Array): Buffer {
  return Buffer.isBuffer(content)
    ? content
    : Buffer.from(content.buffer, content.byteOffset, content.byteLength);
}

/** 用 infrastructure 的实现组装用例层需要的平台服务端口。 */
export function createPlatformServices(repos: RepositoryContext): PlatformServices {
  return {
    // 备份文件存放与磁盘状态：worker 也直接用同一个实现（见 apps/worker/src/worker.ts）
    ...createBackupStorage(),
    // 资料文件：存储目录下按内容寻址
    ...createMaterialFileStorage(),
    sessionTtlDays: readEnv().SESSION_TTL_DAYS,
    hashPassword,
    verifyPassword,
    generateSessionToken,
    encryptSecret,
    decryptSecret,
    maskApiKey,
    testModelEndpointConnectivity,
    buildExecutionExportWorkbook: async (input) =>
      new Uint8Array(await buildHybridExecutionExportWorkbook(input)),
    buildOfflineScoreSheetWorkbook: async (input) =>
      new Uint8Array(await buildOfflineScoreSheetWorkbook(input)),
    parseOfflineScoreSheetWorkbook: (input) =>
      parseOfflineScoreSheetWorkbook({
        buffer: asBuffer(input.content),
        expectedExecutionId: input.expectedExecutionId,
        rubric: input.rubric,
      }),
    saveScoreSheetFile({ name, content, maxSizeMb }) {
      const stored = storeContentAddressedArtifact({
        originalName: name,
        buffer: asBuffer(content),
        allowedExts: ['.xlsx'],
        maxSizeMb,
        folder: 'score-sheets',
      });
      return {
        fileName: path.basename(name),
        fileSize: stored.fileSizeBytes,
        checksum: stored.fileHash,
        storageUri: stored.storageUri,
      };
    },
    readScoreSheetFile(storageUri) {
      const diskPath = resolveArtifactDiskPath(storageUri);
      if (!fs.existsSync(diskPath)) {
        throw new DomainError('NOT_FOUND', '打分表原文件不在存储目录中，请联系系统管理员');
      }
      return new Uint8Array(fs.readFileSync(diskPath));
    },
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
  };
}
