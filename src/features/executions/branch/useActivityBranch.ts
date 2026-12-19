import { useEffect, useState } from 'react';
import * as executionsApi from '../../../api/executions.ts';
import {
  loadSelectableBaselines,
  withCurrentBaseline,
  type RubricBaselineChoice,
} from '../../../lib/rubric-options.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { createdExecutionMessage } from './activity-branch.ts';

/**
 * 活动分支页的数据读写：读活动详情（能编排时连同可选用的评分模型基线），创建筹备节点。
 * error / banner 也由页面里的弹窗与筹备编辑器写入，所以一并给出 setter。
 */
export function useActivityBranch(activityId: string, canOrchestrate: boolean) {
  const [data, setData] = useState<executionsApi.ActivityDetail | null>(null);
  const [rubrics, setRubrics] = useState<RubricBaselineChoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [creatingExec, setCreatingExec] = useState(false);

  const reload = async () => {
    setLoading(true);
    setError(null);
    try {
      const detail = await executionsApi.getActivity(activityId);
      setData(detail);
      if (canOrchestrate) {
        // 只有初始基线与已冻结的评审基线可选；评审项当前用的基线（可能是临时基线）也要能显示
        const meta = detail.rubricMeta;
        setRubrics(
          withCurrentBaseline(
            await loadSelectableBaselines(),
            meta?.baselineId,
            meta
              ? {
                  baselineId: meta.baselineId,
                  name: meta.name,
                  kind: meta.kind,
                  frozen: meta.frozen,
                }
              : null,
          ),
        );
      }
    } catch (err) {
      setError(errorMessage(err, '加载活动详情失败'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reload();
  }, [activityId, canOrchestrate]);

  /** 创建下一个执行节点；专家来自评审任务分派，这里不再选人。 */
  const createExecution = async (startImmediately: boolean) => {
    setCreatingExec(true);
    setError(null);
    setBanner(null);
    try {
      const res = await executionsApi.createExecution(activityId, {
        startImmediately,
        baselineId: data?.reviewSpec?.rubricBaselineId ?? undefined,
      });
      setBanner(createdExecutionMessage(res.execution.depth, startImmediately));
      await reload();
    } catch (err) {
      setError(errorMessage(err, '创建执行节点失败'));
    } finally {
      setCreatingExec(false);
    }
  };

  return {
    data,
    rubrics,
    loading,
    error,
    setError,
    banner,
    setBanner,
    creatingExec,
    reload,
    createExecution,
  };
}
