import { useEffect, useState } from 'react';
import * as reviews from '../../../api/reviews.ts';
import { loadSelectableBaselines, type RubricBaselineOption } from '../../../lib/rubric-options.ts';
import type { RubricSavePayload } from '../../rubrics/workshop/RubricWorkshop.tsx';
import { errorMessage } from '../../../lib/errors.ts';
import type { Feedback } from '../../../components/Notice.tsx';
import {
  isVersionConflict,
  VERSION_CONFLICT_MESSAGE,
  workshopConflictMessage,
  type BaselineContent,
} from '../../rubrics/baseline/baseline.ts';
import { importedFeedback } from './rubric-panel.ts';

/**
 * 评审里评分模型（评审基线）的数据读写。
 *
 * 不设修改锁：保存与确认带上读到的修订号，期间有人保存过即被拒绝（409 VERSION_CONFLICT），
 * 这时重新载入并说明原因。
 */
export function useReviewRubric(reviewId: string, kindCode: string, onChanged: () => void) {
  const [view, setView] = useState<reviews.ReviewRubricView | null>(null);
  const [options, setOptions] = useState<RubricBaselineOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<Feedback | null>(null);
  // 导入未自动应用时记住新建的初始基线编号，供提醒条直接「改选」
  const [unappliedBaselineId, setUnappliedBaselineId] = useState<string | null>(null);

  /** 载入最新内容 */
  const load = async (): Promise<reviews.ReviewRubricView | null> => {
    try {
      const next = await reviews.getReviewRubric(reviewId);
      setView(next);
      return next;
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '读取评审的评分模型失败') });
      return null;
    }
  };

  /** 刷新可选用的基线列表（导入生成新评分模型后可立即改选） */
  const loadOptions = async (): Promise<RubricBaselineOption[]> => {
    try {
      const next = await loadSelectableBaselines(kindCode);
      setOptions(next);
      return next;
    } catch {
      return [];
    }
  };

  useEffect(() => {
    setUnappliedBaselineId(null);
    void load();
    void loadOptions();
  }, [reviewId, kindCode]);

  /** 改动成功：重读、通知评审详情刷新、显示提示 */
  const afterChange = async (feedback: string | Feedback) => {
    await load();
    onChanged();
    setBanner(typeof feedback === 'string' ? { type: 'ok', text: feedback } : feedback);
  };

  /** Excel 导入完成（弹窗内或离开后接回）：重读基线与可选列表；未应用时给提醒并记住新基线 */
  const handleImported = async (res: reviews.RubricImportResult) => {
    const [nextView, nextOptions] = await Promise.all([load(), loadOptions()]);
    onChanged();
    const importedName = nextOptions.find((o) => o.baselineId === res.baselineId)?.name;
    setUnappliedBaselineId(res.applied ? null : res.baselineId);
    setBanner(importedFeedback(res, { importedName, locked: nextView?.locked }));
  };

  /** 修订号冲突：重新载入，并说明原因。 */
  const onConflict = async () => {
    await load();
    setBanner({ type: 'err', text: VERSION_CONFLICT_MESSAGE });
  };

  /** 执行一个改动：忙碌标记、清提示、冲突时重新载入，其他错误显示 failText */
  const guarded = async (fn: () => Promise<void>, failText: string) => {
    setBusy(true);
    setBanner(null);
    setUnappliedBaselineId(null);
    try {
      await fn();
    } catch (err) {
      if (isVersionConflict(err)) await onConflict();
      else setBanner({ type: 'err', text: errorMessage(err, failText) });
    } finally {
      setBusy(false);
    }
  };

  /** 改选一份基线：内容复制进本评审的临时基线 */
  const reselect = (baselineId: string, onDone: () => void) =>
    guarded(async () => {
      await reviews.updateReview(reviewId, { baselineId });
      onDone();
      await afterChange('已改选评分模型，请检查后确认。');
    }, '改选失败');

  /**
   * 编辑台保存：带上编辑台打开（或上次保存）时的修订号；期间有人保存过时不覆盖，
   * 抛出提示由编辑台显示，返回评审页重新载入后再改。
   */
  const saveFromWorkshop = async (payload: RubricSavePayload): Promise<BaselineContent> => {
    try {
      await reviews.updateReviewRubric(reviewId, {
        revision: payload.revision,
        schemaJson: payload.schemaJson,
        sopMarkdown: payload.sopMarkdown,
      });
    } catch (err) {
      if (isVersionConflict(err)) {
        throw new Error(workshopConflictMessage('返回评审页'));
      }
      throw err;
    }
    setUnappliedBaselineId(null);
    const next = await load();
    if (!next?.baseline) throw new Error('保存后读取评分模型失败');
    return next.baseline;
  };

  /**
   * 提交逐项检查后的确认（带上检查时的修订号）。成功或冲突时先关弹窗（close），再重读并提示；
   * 其他错误抛给确认弹窗显示，弹窗保持打开。
   */
  const confirmRubric = async (revision: number, close: () => void) => {
    try {
      await reviews.confirmReviewRubric(reviewId, { revision });
    } catch (err) {
      if (!isVersionConflict(err)) throw err;
      close();
      await onConflict();
      return;
    }
    setUnappliedBaselineId(null);
    close();
    await afterChange('评分模型已确认，可以开评。');
  };

  return {
    view,
    options,
    busy,
    banner,
    unappliedBaselineId,
    load,
    handleImported,
    reselect,
    saveFromWorkshop,
    confirmRubric,
  };
}
