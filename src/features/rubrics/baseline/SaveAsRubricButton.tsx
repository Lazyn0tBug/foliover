import { useState } from 'react';
import { BookmarkPlus } from 'lucide-react';
import { saveBaselineAsRubric } from '../../../api/rubrics.ts';
import { useConfirm } from '../../../components/ConfirmDialog.tsx';
import type { Feedback } from '../../../components/Notice.tsx';
import { errorMessage } from '../../../lib/errors.ts';

/**
 * 把已开评评审的基线存为新的评分模型：内容即这份基线，记为由操作人确认，名称取评审标题；
 * 之后任何评审都能直接选用。结果经 onDone 交给页面显示。
 */
export function SaveAsRubricButton({
  baselineId,
  reviewTitle,
  onDone,
}: {
  baselineId: string;
  reviewTitle: string;
  onDone: (feedback: Feedback, rubricId?: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const { confirm, confirmDialog } = useConfirm();

  const save = async () => {
    if (
      !(await confirm({
        title: '存为评分模型',
        message: `把这份已冻结的基线存为新的评分模型「${reviewTitle}」，记为由你确认。之后任何评审都能直接选用它，名称可以在评分模型页修改。`,
        confirmLabel: '存为评分模型',
      }))
    ) {
      return;
    }
    setBusy(true);
    try {
      const model = await saveBaselineAsRubric(baselineId, {});
      onDone(
        { type: 'ok', text: `已存为评分模型「${model.name}」（${model.code}）` },
        model.rubricId,
      );
    } catch (err) {
      onDone({ type: 'err', text: errorMessage(err, '存为评分模型失败') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => void save()}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
      >
        <BookmarkPlus className="w-3.5 h-3.5" />
        存为评分模型
      </button>
      {confirmDialog}
    </>
  );
}
