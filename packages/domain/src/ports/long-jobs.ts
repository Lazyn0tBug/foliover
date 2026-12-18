// 长任务：会跑很久的操作（调用模型、批量处理）在后台执行，请求只负责发起与查询。
// 进度与结果写进 long_job 表，连接断了也不丢；前端按编号轮询，断线后重新查询即可接回。

/** 长任务的种类。 */
export type LongJobKind = 'RUBRIC_COPILOT' | 'RUBRIC_EXCEL_IMPORT';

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
}
