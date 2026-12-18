import { useEffect, useState } from 'react';
import {
  confirmInitialBaseline,
  deleteRubric,
  getRubric,
  updateInitialBaseline,
  type RubricDetail,
} from '../../../api/rubrics.ts';
import type { RubricSavePayload } from '../workshop/RubricWorkshop.tsx';
import {
  isVersionConflict,
  VERSION_CONFLICT_MESSAGE,
  workshopConflictMessage,
} from '../baseline/baseline.ts';
import { errorMessage } from '../../../lib/errors.ts';
import type { Feedback } from '../../../components/Notice.tsx';

/**
 * 评分模型页里一个评分模型（初始基线）的数据读写，与评审里的 useReviewRubric 同一套做法：
 * 不设修改锁，保存与确认带上读到的修订号，期间有人保存过即被拒绝（409 VERSION_CONFLICT），
 * 这时重新载入并说明原因。
 */
export function useRubricModel(rubricId: string, onChanged: () => void) {
  const [detail, setDetail] = useState<RubricDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<Feedback | null>(null);

  const load = async (): Promise<RubricDetail | null> => {
    try {
      const next = await getRubric(rubricId);
      setDetail(next);
      return next;
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '读取评分模型失败') });
      return null;
    }
  };

  useEffect(() => {
    setDetail(null);
    setBanner(null);
    void load();
  }, [rubricId]);

  const onConflict = async () => {
    await load();
    setBanner({ type: 'err', text: VERSION_CONFLICT_MESSAGE });
  };

  /** 编辑台保存（名称一起保存）；冲突时抛出提示由编辑台显示 */
  const save = async (payload: RubricSavePayload): Promise<RubricDetail> => {
    try {
      await updateInitialBaseline(rubricId, {
        revision: payload.revision,
        name: payload.name,
        schemaJson: payload.schemaJson,
        sopMarkdown: payload.sopMarkdown,
      });
    } catch (err) {
      if (isVersionConflict(err)) throw new Error(workshopConflictMessage('返回评分模型页'));
      throw err;
    }
    const next = await load();
    if (!next) throw new Error('保存后读取评分模型失败');
    onChanged();
    return next;
  };

  /** 提交逐项检查后的确认；成功或冲突时先关弹窗再重读，其他错误抛给弹窗 */
  const confirm = async (revision: number, close: () => void) => {
    try {
      const next = await confirmInitialBaseline(rubricId, { revision });
      close();
      setDetail(next);
    } catch (err) {
      if (!isVersionConflict(err)) throw err;
      close();
      await onConflict();
      return;
    }
    onChanged();
    setBanner({ type: 'ok', text: '初始基线已确认，评审可以选用。' });
  };

  /** 删除评分模型（连同初始基线）；成功返回 true */
  const remove = async (): Promise<boolean> => {
    setBusy(true);
    setBanner(null);
    try {
      await deleteRubric(rubricId);
      return true;
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '删除评分模型失败') });
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { detail, busy, banner, load, save, confirm, remove };
}
