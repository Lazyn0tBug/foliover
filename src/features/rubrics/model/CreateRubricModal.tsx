import { useState } from 'react';
import { createRubric, type RubricDetail } from '../../../api/rubrics.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { Modal } from '../../../components/Modal.tsx';
import { Notice } from '../../../components/Notice.tsx';

/**
 * 手工新建评分模型：只填名称，编码由系统生成；建好后是一份空的初始基线（未确认），
 * 回到评分模型页打开它，在编辑台里加维度与评估项。
 */
export function CreateRubricModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (created: RubricDetail) => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('请填写评分模型名称');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onCreated(await createRubric({ name: name.trim() }));
    } catch (err) {
      setError(errorMessage(err, '新建评分模型失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="新建评分模型" size="md" onClose={onClose} closeDisabled={busy}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Notice>{error}</Notice>}
        <p className="text-slate-600">
          建好后是一份空的初始基线，在编辑台里加维度与评估项，保存后逐项检查并确认，评审即可选用。
          已有 Excel 评分表的，用「从 Excel 导入」更快。
        </p>
        <div>
          <label className="block font-medium text-slate-700 mb-1">评分模型名称 *</label>
          <input
            type="text"
            value={name}
            maxLength={128}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-1.5"
          />
        </div>
        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-md border border-slate-200 text-slate-600"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="px-4 py-2 rounded-md bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-60"
          >
            {busy ? '正在新建...' : '新建'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
