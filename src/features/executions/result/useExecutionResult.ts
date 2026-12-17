import { useEffect, useState } from 'react';
import * as executionsApi from '../../../api/executions.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { SCORING_RESULT_FORBIDDEN, resultPageMode } from './execution-result.ts';

/**
 * 评审执行结果页的数据读写：读节点信息，再按状态读进度或结果；汇总出分后重读。
 * reloadKey 变化（如同一节点从管理切到结果）时重读。
 */
export function useExecutionResult(execId: string, reloadKey: string, canOrchestrate: boolean) {
  const [execInfo, setExecInfo] = useState<executionsApi.ExecutionDetail | null>(null);
  const [progress, setProgress] = useState<executionsApi.ExecutionProgress | null>(null);
  const [resultData, setResultData] = useState<executionsApi.ExecutionResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [completing, setCompleting] = useState(false);

  const reload = async () => {
    setLoading(true);
    setError(null);
    try {
      const info = await executionsApi.getExecution(execId);
      setExecInfo(info);
      const pageMode = resultPageMode(info.execution, canOrchestrate);
      if (pageMode === 'forbidden') throw new Error(SCORING_RESULT_FORBIDDEN);
      if (pageMode === 'progress') {
        setProgress(await executionsApi.getExecutionProgress(execId));
        setResultData(null);
      } else if (pageMode === 'preparing') {
        setProgress(null);
        setResultData(null);
      } else {
        setResultData(await executionsApi.getExecutionResult(execId));
        setProgress(null);
      }
    } catch (err) {
      setError(errorMessage(err, '加载评审执行数据失败'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reload();
  }, [execId, reloadKey]);

  /** 汇总出分，成功后重读 */
  const complete = async (summaryComment: string) => {
    setCompleting(true);
    setError(null);
    try {
      await executionsApi.completeExecution(execId, { summaryComment });
      await reload();
    } catch (err) {
      setError(errorMessage(err, '执行汇总出分失败'));
    } finally {
      setCompleting(false);
    }
  };

  return { execInfo, progress, resultData, loading, error, completing, reload, complete };
}
