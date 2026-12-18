import { useEffect, useState } from 'react';
import { findJobToResume, markJobSeen, waitForJob } from '../../../api/jobs.ts';
import type { RubricImportResult } from '../../../api/reviews.ts';
import type { Feedback } from '../../../components/Notice.tsx';
import { errorMessage } from '../../../lib/errors.ts';

/**
 * 接回自己上次的 Excel 导入：导入在服务端以长任务执行，导入中关掉页面也会做完。
 * targetId 是长任务的对象：评审里为评审编号，评分模型页为 RUBRIC_NEW:<本人编号>。
 * 重新打开时：还在执行的显示进度并等它结束；离开期间成功的按导入成功处理（刷新并提示），
 * 失败的补一次失败原因。看过的结果不再提示（见 api/jobs.ts 的 markJobSeen）。
 *
 * @param onImported 导入成功（含离开期间成功）时调用，参数为导入结果
 * @returns stage 执行中时为当前阶段（否则 null）；notice 离开期间失败时的提示
 */
export function useResumedExcelImport(
  targetId: string,
  onImported: (result: RubricImportResult) => void | Promise<void>,
): { stage: string | null; notice: Feedback | null } {
  const [stage, setStage] = useState<string | null>(null);
  const [notice, setNotice] = useState<Feedback | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setStage(null);
    setNotice(null);
    void (async () => {
      try {
        const job = await findJobToResume('RUBRIC_EXCEL_IMPORT', targetId, {
          signal: controller.signal,
        });
        if (!job) return;
        if (job.status === 'RUNNING') setStage(job.progress?.detail || '正在导入');
        try {
          const result = await waitForJob<RubricImportResult>(job, {
            signal: controller.signal,
            onProgress: (p) => setStage(p.detail || p.stage),
            onConnectionChange: (lost) => {
              if (lost) setStage('连接中断，正在重试');
            },
          });
          markJobSeen(job.id);
          setStage(null);
          await onImported(result);
        } catch (err) {
          if (controller.signal.aborted) return;
          markJobSeen(job.id);
          setStage(null);
          setNotice({
            type: 'err',
            text: `上次的 Excel 导入失败：${errorMessage(err, '导入失败')}`,
          });
        }
      } catch {
        // 找不回任务不影响评分模型本身；下次打开再试
        if (!controller.signal.aborted) setStage(null);
      }
    })();
    return () => controller.abort();
  }, [targetId]);

  return { stage, notice };
}
