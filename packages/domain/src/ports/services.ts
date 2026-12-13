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
import type {
  DashboardAnalysisDataSource,
  DashboardAnalysisOutput,
  DashboardAnalysisScopeType,
} from '../activities/review/dashboard-analysis.ts';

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

/** v6 P4.6：看板 AI 分析的一次调用。模型按全局优先顺序调用，只能通过数据源读取数据。 */
export interface DashboardAnalysisRunInput {
  traceId: string;
  actorId: string;
  scopeType: DashboardAnalysisScopeType;
  /** 给模型看的范围说明，例如“批次：26 年第一批”。 */
  scopeLabel: string;
  dataSource: DashboardAnalysisDataSource;
  /** 结论可引用的编号（范围内的项目编号与评审编号）。 */
  allowedRefs: string[];
  onStageProgress?: (stage: string, detail?: string) => void;
}

export interface DashboardAnalysisRunResult {
  status: 'SUCCEEDED' | 'DEGRADED' | 'FAILED';
  traceRecordId: string;
  output?: DashboardAnalysisOutput;
  errors: string[];
  modelName: string;
  toolsUsed: string[];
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
  runDashboardAnalysis(input: DashboardAnalysisRunInput): Promise<DashboardAnalysisRunResult>;
  readStorageStatus(backupFileExtension: string): {
    lastBackupAt: string | null;
    diskFreePct: number;
  };
}
