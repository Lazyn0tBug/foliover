import { useEffect, useRef, useState } from 'react';
import * as reviews from '../../../api/reviews.ts';
import { getRubric } from '../../../api/rubrics.ts';
import {
  loadSelectableRubricVersions,
  type RubricVersionOption,
} from '../../../lib/rubric-options.ts';
import type { RubricSavePayload } from '../../rubrics/workshop/RubricWorkshop.tsx';
import { errorMessage } from '../../../lib/errors.ts';
import type { Feedback } from '../../../components/Notice.tsx';
import {
  isLockLost,
  lockLostMessage,
  resumeSaveDecision,
  type RubricContent,
} from './rubric-panel.ts';

/**
 * 评审里评分模型的数据读写与修改锁。
 *
 * 修改锁：wantLock（筹备中且未关闭）时打开即取锁（锁空闲、已过期或本人持有时取得），
 * 离开页面释放；他人持锁时只读。锁失效时操作被拒绝（409），重新载入并说明原因。
 */
export function useReviewRubric(reviewId: string, wantLock: boolean, onChanged: () => void) {
  const [view, setView] = useState<reviews.ReviewRubricView | null>(null);
  const [options, setOptions] = useState<RubricVersionOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<Feedback | null>(null);
  /** 编辑台最近一次打开或保存时的内容，用于锁失效后判断能否接着保存 */
  const workshopBase = useRef<RubricContent | null>(null);

  /** 载入最新内容；需要锁时同时取锁（他人持锁则只读）。 */
  const load = async (): Promise<reviews.ReviewRubricView | null> => {
    try {
      const next = wantLock
        ? await reviews.takeRubricEditLock(reviewId)
        : await reviews.getReviewRubric(reviewId);
      setView(next);
      return next;
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '读取评审的评分模型失败') });
      return null;
    }
  };

  useEffect(() => {
    void load();
    loadSelectableRubricVersions()
      .then(setOptions)
      .catch(() => setOptions([]));
    if (!wantLock) return;
    // 离开页面释放锁；不持锁时服务端什么也不做。keepalive 保证关闭页面时也能发出。
    const release = () => {
      void reviews.releaseRubricEditLock(reviewId, { keepalive: true }).catch(() => undefined);
    };
    window.addEventListener('pagehide', release);
    return () => {
      window.removeEventListener('pagehide', release);
      release();
    };
  }, [reviewId, wantLock]);

  /** 改动成功：重读、通知评审详情刷新、显示提示 */
  const afterChange = async (text: string) => {
    await load();
    onChanged();
    setBanner({ type: 'ok', text });
  };

  /** 锁失效：重新载入，并说明原因。 */
  const onLockLost = async (err: unknown) => {
    const next = await load();
    setBanner({
      type: 'err',
      text: lockLostMessage(errorMessage(err, '修改锁已失效'), next?.editLock.heldByMe),
    });
  };

  /** 执行一个改动：忙碌标记、清提示、锁失效时重新载入，其他错误显示 failText */
  const guarded = async (fn: () => Promise<void>, failText: string) => {
    setBusy(true);
    setBanner(null);
    try {
      await fn();
    } catch (err) {
      if (isLockLost(err)) await onLockLost(err);
      else setBanner({ type: 'err', text: errorMessage(err, failText) });
    } finally {
      setBusy(false);
    }
  };

  /** 改选一个完成的版本 */
  const reselect = (rubricId: string, onDone: () => void) =>
    guarded(async () => {
      await reviews.updateReview(reviewId, { rubricId });
      onDone();
      await afterChange('已改选评分模型，请检查后确认。');
    }, '改选失败');

  /** 打开编辑台时记下当时的内容 */
  const markWorkshopBase = (rubric: RubricContent) => {
    workshopBase.current = rubric;
  };

  /**
   * 编辑台保存。锁过期但无人改过（重新取锁后内容与编辑台打开时相同）时接着保存，
   * 不让长时间编辑的内容白费；别人改过或正在修改时不覆盖，提示返回评审页。
   */
  const saveFromWorkshop = async (payload: RubricSavePayload) => {
    const put = async () => {
      const res = await reviews.updateReviewRubric(reviewId, payload);
      const saved = await getRubric(res.rubricId);
      workshopBase.current = saved;
      return saved;
    };
    try {
      return await put();
    } catch (err) {
      if (!isLockLost(err)) throw err;
      const decision = resumeSaveDecision(await load(), workshopBase.current);
      if (decision.resume) return put();
      throw new Error(decision.message);
    }
  };

  /**
   * 提交逐项检查后的确认。成功或锁失效时先关弹窗（close），再重读并提示；
   * 其他错误抛给确认弹窗显示，弹窗保持打开。
   */
  const confirmRubric = async (close: () => void) => {
    try {
      await reviews.confirmReviewRubric(reviewId);
    } catch (err) {
      if (!isLockLost(err)) throw err;
      close();
      await onLockLost(err);
      return;
    }
    close();
    await afterChange('评分模型已确认，可以开评。');
  };

  return {
    view,
    options,
    busy,
    banner,
    load,
    afterChange,
    reselect,
    markWorkshopBase,
    saveFromWorkshop,
    confirmRubric,
  };
}
