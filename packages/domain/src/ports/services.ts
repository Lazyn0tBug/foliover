/**
 * 平台服务端口（DOC-02 依赖倒置）。
 * 用例层只依赖这些接口；具体实现（密码哈希、密钥加解密、模型连通性探测、备份、存储状态）
 * 由 apps/api 在启动时用 packages/infrastructure 等实现注入。
 */
import type {
  HybridRubricSchemaDTO,
  HybridVerdictResultDTO,
  SubmissionResponsesDTO,
} from '../../../rubric-core/src/index.ts';

export interface ExecutionExportInput {
  projectName: string;
  projectCode: string;
  stageName: string;
  activityTitle: string;
  depth: number;
  sequenceNo: number;
  rubric: HybridRubricSchemaDTO;
  verdict: HybridVerdictResultDTO;
  experts: Array<{
    displayName: string;
    computedTotalScore: number | null;
    overallComment: string;
    responses: SubmissionResponsesDTO;
  }>;
}

export interface ModelProbeInput {
  baseUrl: string;
  apiKey: string;
  modelName: string;
  timeoutMs?: number;
}

export interface ModelProbeResult {
  status: 'OK' | 'FAILED';
  latencyMs: number;
  diagnosticMessage: string;
}

export interface PlatformServices {
  hashPassword(plainPassword: string): Promise<string>;
  verifyPassword(plainPassword: string, storedHash: string): Promise<boolean>;
  encryptSecret(plaintext: string): string;
  decryptSecret(ciphertext: string): string;
  maskApiKey(apiKey: string): string;
  testModelEndpointConnectivity(params: ModelProbeInput): Promise<ModelProbeResult>;
  performBackup(): Promise<{ backupFile: string; createdAt: string }>;
  buildExecutionExportWorkbook(input: ExecutionExportInput): Promise<Uint8Array<ArrayBuffer>>;
  readStorageStatus(backupFileExtension: string): {
    lastBackupAt: string | null;
    diskFreePct: number;
  };
}
