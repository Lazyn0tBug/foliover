/**
 * 平台服务端口（DOC-04 依赖倒置）。
 * 用例层只依赖这些接口；具体实现（密码哈希、会话令牌、密钥加解密、模型连通性探测、
 * Excel 解析与 AI 编译、备份文件存放、存储状态）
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
} from '../review/dashboard-analysis.ts';
import type { ExecutionObjectiveValue } from '../review/types.ts';

export interface OfflineScoreSheetTemplateInput {
  executionId: string;
  projectCode: string;
  projectName: string;
  stageName: string;
  activityTitle: string;
  depth: number;
  sequenceNo: number;
  rubric: HybridRubricSchemaDTO;
  objectiveValues: readonly ExecutionObjectiveValue[];
  experts: ReadonlyArray<{ userId: string; displayName: string }>;
}

export interface ParsedExpertSheetEntry {
  expertId: string;
  displayName: string;
  score: ExpertScoreDTO;
}

export interface OfflineScoreSheetParseResult {
  entries: ParsedExpertSheetEntry[];
  errors: string[];
}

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

/** 看板 AI 分析的一次调用。模型按全局优先顺序调用，只能通过数据源读取数据。 */
export interface DashboardAnalysisRunInput {
  traceId: string;
  actorId: string;
  scopeType: DashboardAnalysisScopeType;
  /** 给模型看的范围说明，例如“项目集：26 年第一批”。 */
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

/** 人员批量导入的一行（由平台服务从上传的 .xlsx 解析而来）。 */
export interface ImportUserRow {
  rowNo: number;
  username: string;
  displayName: string;
  empNo?: string;
  deptCode: string;
  industryCode: string;
  isLeader: boolean;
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
 * 用例层写结构化日志的端口（info / warn；后台长任务出了意外的异常用 error）。
 * 接口层传入带 traceId 的请求日志器；事件名规则见 DOC-04 日志约定。
 */
export interface UseCaseLog {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

/**
 * 数据库备份文件的存放（目录、命名、只留最近几份）与磁盘状态。
 * 手动备份（接口层）与每日自动备份（worker）都经用例层 application/maintenance.ts 使用它，
 * worker 不需要整套平台服务，只注入这一部分。
 */
export interface BackupStorage {
  /** 新备份文件的完整路径（目录不存在时建立）；文件名带时间戳，按名排序即按时间排序。 */
  newBackupFilePath(extension: string): string;
  /** 只保留最新 keep 份指定扩展名的备份，删除其余的，返回被删除的文件名。 */
  pruneBackups(extension: string, keep: number): string[];
  /** 最近一份备份的时间与存储盘剩余空间百分比（系统监控页用）。 */
  readStorageStatus(extension: string): {
    lastBackupAt: string | null;
    diskFreePct: number;
  };
}

/** 资料文件的存放：按内容寻址，同一内容只存一份；数据库只记文件信息。 */
export interface MaterialFileStorage {
  /**
   * 检查扩展名、大小与文件头后存入存储目录，返回写进数据库的信息。
   * 扩展名不在允许之列、超过上限或文件头与扩展名不符时报 VALIDATION_ERROR。
   */
  saveMaterialFile(input: {
    name: string;
    content: Uint8Array;
    allowedExts: readonly string[];
    maxSizeMb: number;
  }): {
    fileName: string;
    fileSize: number;
    mimeType: string;
    checksum: string;
    storagePath: string;
  };
  /** 读出文件内容；文件不在时报 NOT_FOUND */
  readMaterialFile(storagePath: string): Uint8Array;
  /** 删除文件；不在时忽略 */
  removeMaterialFile(storagePath: string): void;
}

export interface PlatformServices extends BackupStorage, MaterialFileStorage {
  /** 会话有效期（天），由接口层从环境变量注入。 */
  readonly sessionTtlDays: number;
  hashPassword(plainPassword: string): Promise<string>;
  verifyPassword(plainPassword: string, storedHash: string): Promise<boolean>;
  /** 生成新的会话令牌：原文只交给客户端，库里只存它的哈希。 */
  generateSessionToken(): { rawToken: string; tokenHash: string };
  encryptSecret(plaintext: string): string;
  decryptSecret(ciphertext: string): string;
  maskApiKey(apiKey: string): string;
  testModelEndpointConnectivity(params: ModelProbeInput): Promise<ModelProbeResult>;
  buildExecutionExportWorkbook(input: ExecutionExportInput): Promise<Uint8Array<ArrayBuffer>>;
  buildOfflineScoreSheetWorkbook(
    input: OfflineScoreSheetTemplateInput,
  ): Promise<Uint8Array<ArrayBuffer>>;
  parseOfflineScoreSheetWorkbook(input: {
    content: Uint8Array;
    expectedExecutionId: string;
    rubric: HybridRubricSchemaDTO;
  }): Promise<OfflineScoreSheetParseResult>;
  saveScoreSheetFile(input: {
    name: string;
    content: Uint8Array;
    maxSizeMb: number;
  }): {
    fileName: string;
    fileSize: number;
    checksum: string;
    storageUri: string;
  };
  readScoreSheetFile(storageUri: string): Uint8Array;
  runDashboardAnalysis(input: DashboardAnalysisRunInput): Promise<DashboardAnalysisRunResult>;
  /** 解析人员批量导入表（.xlsx 第一个工作表）。 */
  parseUserImportWorkbook(content: Uint8Array): Promise<ImportUserRow[]>;
  /** 把上传的 Excel 评分表编译成评分模型草稿（有可用模型时调用 AI，否则确定性解析）。 */
  compileRubricFromExcel(input: RubricExcelCompileInput): Promise<RubricExcelCompileResult>;
  /** AI 调整评分模型：只返回建议，不写入。 */
  runRubricCopilot(input: RubricCopilotInput): Promise<RubricCopilotResult>;
}
