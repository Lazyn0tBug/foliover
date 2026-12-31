import { useState } from 'react';
import type { EvaluationItem } from '../../../packages/domain/src/check/types.ts';
import {
  createTaskEvaluationItem,
  deleteEvaluationItem,
  updateEvaluationItem,
} from '../../api/checks.ts';
import { Notice } from '../../components/Notice.tsx';
import { errorMessage } from '../../lib/errors.ts';

/** 检查任务级评价项维护面板（月报检查、初验测试使用） */
export function EvaluationItemsPanel({
  taskId,
  items,
  canManage,
  onChanged,
}: {
  taskId: string;
  items: EvaluationItem[];
  canManage: boolean;
  onChanged: () => void;
}) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [optionsText, setOptionsText] = useState('合格,存在问题,未提交');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAdd = async () => {
    setBusy(true);
    setError(null);
    try {
      const options = optionsText
        .split(/[,，\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      await createTaskEvaluationItem(taskId, {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        options,
        sortOrder: items.length + 1,
      });
      setCode('');
      setName('');
      onChanged();
    } catch (err) {
      setError(errorMessage(err, '新增评价项失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (item: EvaluationItem) => {
    setBusy(true);
    setError(null);
    try {
      await updateEvaluationItem(item.id, { isActive: !item.isActive });
      onChanged();
    } catch (err) {
      setError(errorMessage(err, '更新评价项失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (item: EvaluationItem) => {
    setBusy(true);
    setError(null);
    try {
      await deleteEvaluationItem(item.id);
      onChanged();
    } catch (err) {
      setError(errorMessage(err, '删除评价项失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="rounded-xl border p-4 space-y-3"
      style={{ backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)' }}
    >
      <div className="font-semibold text-sm">评价项配置</div>
      {error && <Notice tone="error">{error}</Notice>}

      <div className="flex flex-wrap gap-2">
        {items.map((item) => (
          <div
            key={item.id}
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs"
            style={{
              backgroundColor: item.isActive ? 'var(--color-surface-alt)' : 'transparent',
              borderColor: 'var(--color-border)',
              opacity: item.isActive ? 1 : 0.6,
            }}
          >
            <span className="font-medium">{item.name}</span>
            <span style={{ color: 'var(--color-text-tertiary)' }}>
              ({item.options.join(' / ')})
            </span>
            {canManage && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleToggle(item)}
                  className="underline"
                  style={{ color: 'var(--color-accent)' }}
                >
                  {item.isActive ? '停用' : '启用'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleDelete(item)}
                  className="underline"
                  style={{ color: 'var(--color-danger)' }}
                >
                  删
                </button>
              </>
            )}
          </div>
        ))}
      </div>

      {canManage && (
        <div
          className="flex flex-wrap items-center gap-2 pt-2 border-t text-xs"
          style={{ borderColor: 'var(--color-border)' }}
        >
          <input
            className="px-2.5 py-1.5 rounded border w-28"
            style={{ borderColor: 'var(--color-border)' }}
            placeholder="编码（如 DOC）"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <input
            className="px-2.5 py-1.5 rounded border w-32"
            style={{ borderColor: 'var(--color-border)' }}
            placeholder="名称"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <input
            className="px-2.5 py-1.5 rounded border flex-1 min-w-44"
            style={{ borderColor: 'var(--color-border)' }}
            placeholder="取值（逗号分隔）"
            value={optionsText}
            onChange={(e) => setOptionsText(e.target.value)}
          />
          <button
            type="button"
            disabled={busy || !code.trim() || !name.trim()}
            onClick={handleAdd}
            className="px-3 py-1.5 rounded-lg font-medium text-white disabled:opacity-50"
            style={{ backgroundColor: 'var(--color-accent)' }}
          >
            新增评价项
          </button>
        </div>
      )}
    </div>
  );
}
