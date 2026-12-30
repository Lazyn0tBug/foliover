import { useEffect, useState } from 'react';
import * as tasksApi from '../../../api/tasks.ts';
import { errorMessage } from '../../../lib/errors.ts';
import type { Feedback } from '../../../components/Notice.tsx';
import {
  addToDraft,
  confirmedMessage,
  draftFromPreview,
  planFromDraft,
  removeFromDraft,
  type DispatchDraft,
  type DispatchParams,
  type TaskViewRow,
} from './dispatch-draft.ts';

/**
 * 分派台的数据读写：读本评审的任务，生成预案并编辑草稿，确认分派，取消任务。
 * 表单（参数、候选勾选）留在组件里，这里只接收算好的参数与候选。
 */
export function useDispatch(reviewId: string, onChanged: () => void) {
  const [tasks, setTasks] = useState<TaskViewRow[]>([]);
  /** 全部在库专家（首次预案时取得），取消勾选的人不参与下一次预案。 */
  const [roster, setRoster] = useState<tasksApi.DispatchPreview['candidates']>([]);
  const [preview, setPreview] = useState<tasksApi.DispatchPreview | null>(null);
  const [draft, setDraft] = useState<DispatchDraft>(new Map());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Feedback | null>(null);

  const loadTasks = async () => {
    try {
      const res = await tasksApi.listTasks({
        sourceType: 'REVIEW',
        sourceId: reviewId,
        status: 'OPEN,DONE',
      });
      setTasks(res.tasks);
    } catch (err) {
      setMessage({ type: 'err', text: errorMessage(err, '加载任务失败') });
    }
  };

  useEffect(() => {
    void loadTasks();
  }, [reviewId]);

  /** 一次写操作：忙碌标记、清提示、失败显示 failText */
  const run = async (fn: () => Promise<void>, failText: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      setMessage({ type: 'err', text: errorMessage(err, failText) });
    } finally {
      setBusy(false);
    }
  };

  /** 生成预案；不限定候选时顺带记下全部在库专家 */
  const runPreview = (
    params: DispatchParams,
    candidateUserIds: string[] | undefined,
    opts?: { expertGroupId?: string | null; allExpertsAllProjects?: boolean },
  ) =>
    run(async () => {
      const res = await tasksApi.previewDispatch({
        sourceRef: { type: 'REVIEW', id: reviewId },
        params,
        candidateUserIds,
        ...(opts?.expertGroupId !== undefined ? { expertGroupId: opts.expertGroupId } : {}),
        ...(opts?.allExpertsAllProjects ? { allExpertsAllProjects: true } : {}),
      });
      setPreview(res);
      if (!candidateUserIds) setRoster(res.candidates);
      setDraft(draftFromPreview(res));
    }, '生成分派预案失败');

  const confirmPlan = async () => {
    if (!preview) return;
    await run(async () => {
      const res = await tasksApi.confirmDispatch({
        plan: {
          ...planFromDraft(reviewId, preview, draft),
          ...(preview.expertGroupId !== undefined ? { expertGroupId: preview.expertGroupId } : {}),
        },
      });
      setPreview(null);
      setDraft(new Map());
      setMessage({ type: 'ok', text: confirmedMessage(res) });
      await loadTasks();
      onChanged();
    }, '确认分派失败');
  };

  const selectAllToAll = (expertIds: string[]) =>
    run(async () => {
      const res = await tasksApi.selectFormalExperts(reviewId, { expertIds });
      setPreview(null);
      setDraft(new Map());
      setMessage({ type: 'ok', text: confirmedMessage(res) });
      await loadTasks();
      onChanged();
    }, '挑选专家失败');

  const cancelTask = (row: TaskViewRow) =>
    run(async () => {
      await tasksApi.updateTask(row.task.id, { status: 'CANCELLED' });
      await loadTasks();
      onChanged();
    }, '取消评审分派失败');

  return {
    tasks,
    roster,
    preview,
    draft,
    busy,
    message,
    runPreview,
    confirmPlan,
    selectAllToAll,
    cancelTask,
    discardPreview: () => setPreview(null),
    removeProject: (userId: string, projectId: string) =>
      setDraft((prev) => removeFromDraft(prev, userId, projectId)),
    addProject: (userId: string, projectId: string) =>
      setDraft((prev) => addToDraft(prev, userId, projectId)),
  };
}
