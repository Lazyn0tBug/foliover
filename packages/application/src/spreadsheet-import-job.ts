/**
 * 大表 / AI 表格导入长任务桥接（DOC-10-COMMON-CAPABILITIES §5.3）：
 * 复用现有 `long_job` 异步机制（后台执行、心跳保活、断线续接、7 天结果保留），
 * 业务用例只需传入 `targetId` 与使用 `report` 的导入函数即可获得完整长任务能力。
 */
import type { UseCaseContext } from './context.ts';
import { startLongJob, type LongJobReporter, type LongJobView } from './long-jobs.ts';

export function startSpreadsheetImportJob<T>(
  ctx: UseCaseContext,
  input: {
    /** 幂等目标标识（如 `USERS:<actorId>` 或 `EXECUTION:<execId>`） */
    targetId: string;
    run: (report: LongJobReporter) => Promise<T>;
  },
): Promise<LongJobView> {
  return startLongJob(ctx, {
    kind: 'SPREADSHEET_IMPORT',
    targetId: input.targetId,
    initialProgress: { stage: 'GUARDING', detail: '正在准备解析表格' },
    run: input.run,
  });
}
