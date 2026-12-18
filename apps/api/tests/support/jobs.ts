/**
 * 长任务的测试步骤：发起接口返回 { job } 后，轮询 GET /jobs/:jobId 直到任务结束。
 * 接口测试与端到端测试共用；取任务的方式由调用方传入（各自带登录凭据）。
 */
import { API_BASE, type ApiHarness } from './api-harness.ts';

/** 按任务号取 GET /jobs/:jobId 的响应。 */
export type JobFetcher = (jobId: string) => Response | Promise<Response>;

export interface PolledJob {
  id: string;
  kind: string;
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  progress: { stage: string; detail?: string } | null;
  result: any;
  errorMessage: string | null;
  traceId: string;
}

/** 轮询直到任务不再是执行中；超时抛错（附最后一次取到的任务）。 */
export async function pollJobUntilDone(
  fetchJob: JobFetcher,
  jobId: string,
  { timeoutMs = 20_000, intervalMs = 20 }: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<PolledJob> {
  const deadline = Date.now() + timeoutMs;
  let last: PolledJob | undefined;
  for (;;) {
    const res = await fetchJob(jobId);
    if (res.status !== 200)
      throw new Error(`GET /jobs/${jobId} -> ${res.status}: ${await res.text()}`);
    last = ((await res.json()) as { data: PolledJob }).data;
    if (last.status !== 'RUNNING') return last;
    if (Date.now() > deadline)
      throw new Error(`job ${jobId} still running: ${JSON.stringify(last)}`);
    await Bun.sleep(intervalMs);
  }
}

/** 用接口测试的应用实例按令牌取任务。 */
export function jobFetcher(api: ApiHarness, token: string): JobFetcher {
  return (jobId: string) =>
    api.app.request(`${API_BASE}/jobs/${jobId}`, { headers: { Authorization: `Bearer ${token}` } });
}

/**
 * 把「发起长任务」的响应换成任务结束后的响应，便于沿用原来按同步接口写的断言：
 * 发起失败（非 200）原样返回；任务成功时返回 200 且 data 为任务结果；任务失败时返回 500、code 为 JOB_FAILED。
 */
export async function settleJobResponse(
  fetchJob: JobFetcher,
  started: Response,
): Promise<Response> {
  if (started.status !== 200) return started;
  const { data } = (await started.json()) as { data: { job: { id: string } } };
  const job = await pollJobUntilDone(fetchJob, data.job.id);
  const ok = job.status === 'SUCCEEDED';
  return Response.json(
    {
      code: ok ? 'OK' : 'JOB_FAILED',
      message: ok ? 'success' : (job.errorMessage ?? ''),
      data: ok ? job.result : null,
      traceId: job.traceId,
    },
    { status: ok ? 200 : 500 },
  );
}
