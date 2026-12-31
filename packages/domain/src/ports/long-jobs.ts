// 长任务：会跑很久的操作（调用模型、批量处理）在后台执行，请求只负责发起与查询。
// 进度与结果写进 long_job 表，连接断了也不丢；前端按编号轮询，断线后重新查询即可接回。

/**
 * 长任务的种类。库里不再用 CHECK 限定（加一种任务不必改表），由这里的清单在程序里校验。
 * RUBRIC_COPILOT 评分模型助手；RUBRIC_EXCEL_IMPORT Excel 导入评分模型；
 * DASHBOARD_ANALYSIS 看板 AI 增强分析；SYSTEM_BACKUP 手动备份；
 * SPREADSHEET_IMPORT 大表/AI 表格导入。
 */
export const LONG_JOB_KINDS = [
  'RUBRIC_COPILOT',
  'RUBRIC_EXCEL_IMPORT',
  'DASHBOARD_ANALYSIS',
  'SYSTEM_BACKUP',
  'SPREADSHEET_IMPORT',
] as const;
export type LongJobKind = (typeof LONG_JOB_KINDS)[number];

export function isLongJobKind(value: unknown): value is LongJobKind {
  return typeof value === 'string' && (LONG_JOB_KINDS as readonly string[]).includes(value);
}

/**
 * 每种任务作用的对象类型（固定对应）：评分模型两种仍记为 REVIEW，targetId 有三种写法：
 *   评审编号（在评审里导入或调整）、RUBRIC:<评分模型编号>（调整初始基线）、
 *   RUBRIC_NEW:<用户编号>（在评分模型页导入新评分模型，同一人同时只能有一个）；
 * 看板分析作用于看板范围（targetId 为范围键，如 PROJECT:<编号>）；备份作用于整个数据库（targetId 固定为 DATABASE）；
 * 表格导入作用于导入范围（IMPORT_SCOPE，如 USERS:<用户编号> 或 EXECUTION:<轮次编号>）。
 */
export const LONG_JOB_TARGET_TYPE: Record<LongJobKind, string> = {
  RUBRIC_COPILOT: 'REVIEW',
  RUBRIC_EXCEL_IMPORT: 'REVIEW',
  DASHBOARD_ANALYSIS: 'DASHBOARD_SCOPE',
  SYSTEM_BACKUP: 'SYSTEM',
  SPREADSHEET_IMPORT: 'IMPORT_SCOPE',
};

/** RUNNING 执行中；SUCCEEDED 成功，结果在 result；FAILED 失败，原因在 errorMessage。 */
export type LongJobStatus = 'RUNNING' | 'SUCCEEDED' | 'FAILED';

export interface LongJobProgress {
  stage: string;
  detail?: string;
}

export interface LongJobRecord {
  id: string;
  kind: LongJobKind;
  status: LongJobStatus;
  /** 任务作用的对象，如 REVIEW + 评审编号；同一对象同一种任务同时只允许一个在执行。 */
  targetType: string;
  targetId: string;
  progress: LongJobProgress | null;
  /** 成功时用例的返回值（与原同步接口的 data 相同）。 */
  result: unknown;
  errorMessage: string | null;
  /** 发起请求的追踪号，失败时给用户报给管理员查日志。 */
  traceId: string;
  createdBy: string;
  createdAt: string;
  /** 执行方最后一次报告还活着的时间；进程退出后不再更新，据此判定任务已中断。 */
  heartbeatAt: string;
  finishedAt: string | null;
}

export type LongJobOutcome =
  | { status: 'SUCCEEDED'; result: unknown }
  | { status: 'FAILED'; errorMessage: string };

export interface LongJobRepository {
  createJob(input: {
    id: string;
    kind: LongJobKind;
    targetType: string;
    targetId: string;
    progress: LongJobProgress | null;
    traceId: string;
    createdBy: string;
  }): Promise<void>;
  findJobById(jobId: string): Promise<LongJobRecord | undefined>;
  /** 同一对象同一种任务中执行中的那个（没有返回 undefined）。 */
  findRunningJob(
    kind: LongJobKind,
    targetType: string,
    targetId: string,
  ): Promise<LongJobRecord | undefined>;
  /** 更新进度并刷新心跳；只改执行中的任务。 */
  updateProgress(jobId: string, progress: LongJobProgress): Promise<void>;
  /** 只刷新心跳；只改执行中的任务。 */
  touchJob(jobId: string): Promise<void>;
  /** 执行中 → 成功或失败；已经结束的不改。返回是否改了。 */
  finishJob(jobId: string, outcome: LongJobOutcome): Promise<boolean>;
  /** 心跳早于 staleSeconds 秒前的执行中任务标为失败（执行它的进程已退出），返回条数。 */
  failStaleJobs(staleSeconds: number, errorMessage: string): Promise<number>;
  /** 某人对某对象发起的同一种任务里最近的一次（页面重新打开时接回用）；没有返回 undefined。 */
  findLatestJob(
    kind: LongJobKind,
    targetType: string,
    targetId: string,
    createdBy: string,
  ): Promise<LongJobRecord | undefined>;
  /** 删除结束时间早于 olderThanSeconds 秒前的任务（执行中的不删），返回条数。 */
  deleteFinishedJobs(olderThanSeconds: number): Promise<number>;
}
