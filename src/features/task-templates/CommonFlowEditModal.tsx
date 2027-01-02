import { useState } from 'react';
import { updateCommonFlow, type MetaTaskTemplate } from '../../api/templates.ts';
import type { PresetMetaTask } from '../../../packages/domain/src/tasks/meta-task-templates.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Modal } from '../../components/Modal.tsx';
import { Notice } from '../../components/Notice.tsx';
import { PresetMetaTasksEditor } from './PresetMetaTasksEditor.tsx';
import { presetDraftsOf, type PresetDraft } from './task-template-form.ts';

/** 修改评审通用流程：沿用它的评审模板随之改变，已建的任务不受影响。 */
export function CommonFlowEditModal({
  presets,
  metaTasks,
  onClose,
  onSaved,
}: {
  presets: PresetMetaTask[];
  metaTasks: MetaTaskTemplate[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<PresetDraft[]>(presetDraftsOf(presets));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await updateCommonFlow('REVIEW', {
        presetMetaTasks: draft.map((p) => ({
          metaTaskCode: p.metaTaskCode,
          phase: p.phase,
          sortOrder: Number(p.sortOrder),
        })),
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '保存评审通用流程失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="修改评审通用流程" size="lg" onClose={onClose} closeDisabled={saving}>
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-xs text-slate-500">
          沿用通用流程的评审随之改变；已经建立的任务保存的是建立时复制下来的办理步骤，不受影响。
        </p>
        <PresetMetaTasksEditor presets={draft} phased metaTasks={metaTasks} onChange={setDraft} />
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-3.5 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-3.5 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {saving ? '保存中...' : '保存'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
