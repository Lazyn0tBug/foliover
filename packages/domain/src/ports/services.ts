/**
 * 平台服务端口（DOC-02 依赖倒置）。
 * 用例层只依赖这些接口；具体实现（密码哈希、会话令牌、密钥加解密、模型连通性探测、
 * Excel 解析与 AI 编译、备份、存储状态）
 * 由 apps/api 在启动时用 packages/infrastructure 等实现注入。
 */
import type {
  ExpertScoreDTO,
  HybridRubricSchemaDTO,
  OverallScoreDTO,
  ScoringMethodType,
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
  /** 总体评分（出分时写入的最终记录）。 */
  overallScore: OverallScoreDTO;
  /** 各位专家的评分（只含主观项）。 */
  experts: Array<{
    displayName: string;
    score: ExpertScoreDTO;
    submittedAt: string;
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

/** 用户批量导入的一行（由平台服务从上传的 .xlsx 解析而来）。 */
export interface ImportUserRow {
  rowNo: number;
  username: string;
  displayName: string;
  empNo?: string;
  deptCode: string;
  industryCode: string;
  platformRole: 'SYS_ADMIN' | 'BIZ_ADMIN' | 'USER';
  isExpert: boolean;
  initPassword: string;
}

/** Excel 评分表编译时 AI 对一项的推断（供页面提示人工复核）。 */
export interface RubricAiInference {
  itemId: string;
  title: string;
  inferredType: ScoringMethodType;
  inferredRule: string;
  reason: string;
}

export interface RubricExcelCompileInput {
  rubricId: string;
  traceId: string;
  actorId: string;
  fileName: string;
  /** 上传的 .xlsx 文件内容。 */
  content: Uint8Array;
  rubricName: string;
}

export interface RubricExcelCompileResult {
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
  aiInferences: RubricAiInference[];
  warnings: string[];
  /** 没有可用模型、退回确定性解析时为 true。 */
  degraded: boolean;
  traceRecordId: string | null;
  /** 原表信息（写进评分模型的来源记录）。 */
  source: { sheetNames: string[]; hasMergedCells: boolean; totalNotesCount: number };
}

export interface RubricCopilotInput {
  rubricId: string;
  traceId: string;
  actorId: string;
  message: string;
  historyMessages: Array<{ role: 'user' | 'assistant'; content: string }>;
  currentSchemaJson: HybridRubricSchemaDTO;
  currentSopMarkdown: string;
  onStageProgress?: (stage: string, detail?: string) => void;
}

export interface RubricCopilotResult {
  status: 'SUCCEEDED' | 'DEGRADED' | 'FAILED';
  traceRecordId: string;
  assistantMessage: string;
  /** AI 给出的新草稿；失败时没有。 */
  output?: { schemaJson: HybridRubricSchemaDTO; sopMarkdown: string };
  appliedTools: string[];
  errors: string[];
}

/**
 * 用例层写结构化日志的端口（只用到 info / warn 两级）。
 * 接口层传入带 traceId 的请求日志器；事件名规则见 DOC-02 日志约定。
 */
export interface UseCaseLog {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
}

export interface PlatformServices {
  hashPassword(plainPassword: string): Promise<string>;
  verifyPassword(plainPassword: string, storedHash: string): Promise<boolean>;
  /** 存储的密码哈希不是当前算法时返回 true（登录成功后顺带升级）。 */
  passwordNeedsRehash(storedHash: string): boolean;
  /** 生成新的会话令牌：原文只交给客户端，库里只存它的哈希。 */
  generateSessionToken(): { rawToken: string; tokenHash: string };
  encryptSecret(plaintext: string): string;
  decryptSecret(ciphertext: string): string;
  maskApiKey(apiKey: string): string;
  testModelEndpointConnectivity(params: ModelProbeInput): Promise<ModelProbeResult>;
  performBackup(): Promise<{ backupFile: string; createdAt: string }>;
  buildExecutionExportWorkbook(input: ExecutionExportInput): Promise<Uint8Array<ArrayBuffer>>;
  runDashboardAnalysis(input: DashboardAnalysisRunInput): Promise<DashboardAnalysisRunResult>;
  /** 解析人员批量导入表（.xlsx 第一个工作表）。 */
  parseUserImportWorkbook(content: Uint8Array): Promise<ImportUserRow[]>;
  /** 把上传的 Excel 评分表编译成评分模型草稿（有可用模型时调用 AI，否则确定性解析）。 */
  compileRubricFromExcel(input: RubricExcelCompileInput): Promise<RubricExcelCompileResult>;
  /** AI 调整评分模型：只返回建议，不写入。 */
  runRubricCopilot(input: RubricCopilotInput): Promise<RubricCopilotResult>;
  readStorageStatus(backupFileExtension: string): {
    lastBackupAt: string | null;
    diskFreePct: number;
  };
}
