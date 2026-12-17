import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Info, Plus, Save, Trash2 } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { errorMessage } from '../../lib/errors.ts';
import { useCurrentUser } from '../../app/session.tsx';
import { can } from '../../app/permissions.ts';

interface StageItem {
  stageCode: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  isUsed: boolean;
  /** 该阶段评审通过后项目显示的状态；空表示该阶段不改变项目状态。 */
  projectStatusLabel?: string | null;
}

export function StageCatalogView() {
  const [revision, setRevision] = useState(1);
  const [stages, setStages] = useState<StageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const canManageStages = can(useCurrentUser(), 'STAGE_MANAGE');

  const loadData = async () => {
    setLoading(true);
    try {
      const flowData = await apiFetch<{ revision: number; stages: StageItem[] }>(
        '/stages?includeInactive=true',
      );
      setRevision(flowData.revision);
      setStages(flowData.stages);
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '加载阶段目录失败') });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const moveStage = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= stages.length) return;
    const next = [...stages];
    [next[idx], next[target]] = [next[target], next[idx]];
    setStages(next.map((s, i) => ({ ...s, sortOrder: i + 1 })));
  };

  const addStage = (e: React.FormEvent) => {
    e.preventDefault();
    const code = newCode.trim().toUpperCase();
    const name = newName.trim();
    if (!code || !name) return;
    if (stages.some((s) => s.stageCode === code)) {
      setBanner({ type: 'err', text: `阶段编码 ${code} 已存在` });
      return;
    }
    setStages((prev) => [
      ...prev,
      {
        stageCode: code,
        name,
        sortOrder: prev.length + 1,
        isActive: true,
        isUsed: false,
        projectStatusLabel: null,
      },
    ]);
    setNewCode('');
    setNewName('');
  };

  const saveStages = async () => {
    setSaving(true);
    setBanner(null);
    try {
      const payload = {
        stages: stages.map((s, idx) => ({
          stageCode: s.stageCode,
          name: s.name.trim(),
          sortOrder: idx + 1,
          isActive: s.isActive,
          projectStatusLabel: s.projectStatusLabel?.trim() || null,
        })),
      };
      const res = await apiFetch<{ revision: number }>('/stages', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setRevision(res.revision);
      setBanner({ type: 'ok', text: `有序阶段目录已保存（修订号 r${res.revision}）。` });
      await loadData();
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '保存阶段目录失败') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">有序阶段目录配置</h1>
          <p className="text-xs text-slate-500 mt-1">
            定义研发项目生命周期的有序阶段坐标轴（立项、设计、研发、初验、终验等），用于对项目下各评审活动进行清晰分组。
          </p>
        </div>
        {canManageStages && (
          <button
            type="button"
            disabled={saving || loading}
            onClick={saveStages}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? '保存中...' : `保存阶段目录 (r${revision})`}
          </button>
        )}
      </div>

      <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-blue-900">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" />
        <div>
          阶段目录仅作为<strong className="font-semibold">项目活动的有序分组容器</strong>
          ，不构成硬性跨阶段锁死；评审活动具体采用哪套评分模型及是否设置前置依赖活动（
          <code className="font-mono">dependsOnActivityId</code>），均在各项目活动卡片中按需编排。
        </div>
      </div>

      {banner && (
        <div
          className={`p-3 rounded-lg border text-xs ${
            banner.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {banner.text}
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">正在加载有序阶段目录...</div>
        ) : (
          stages.map((st, idx) => (
            <div
              key={st.stageCode}
              className={`px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 ${
                st.isActive ? 'bg-white' : 'bg-slate-50/70 opacity-75'
              }`}
            >
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <span className="w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-mono tabular-nums flex items-center justify-center shrink-0">
                  {idx + 1}
                </span>
                <span className="font-mono text-xs text-slate-500 w-36 truncate shrink-0">
                  {st.stageCode}
                </span>
                <input
                  type="text"
                  disabled={!canManageStages}
                  value={st.name}
                  onChange={(e) =>
                    setStages((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, name: e.target.value } : item)),
                    )
                  }
                  className="rounded-md border border-slate-300 px-2.5 py-1 text-sm font-medium text-slate-900 w-56"
                />
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                  通过后项目状态
                  <input
                    type="text"
                    disabled={!canManageStages}
                    maxLength={20}
                    value={st.projectStatusLabel ?? ''}
                    placeholder="不改变"
                    onChange={(e) =>
                      setStages((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, projectStatusLabel: e.target.value } : item,
                        ),
                      )
                    }
                    className="rounded-md border border-slate-300 px-2 py-1 text-xs w-24"
                  />
                </label>
                {st.isUsed && <span className="text-[11px] text-slate-400">项目或活动已引用</span>}
              </div>

              {canManageStages && (
                <div className="flex items-center gap-2 shrink-0">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer mr-2">
                    <input
                      type="checkbox"
                      checked={st.isActive}
                      onChange={(e) =>
                        setStages((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, isActive: e.target.checked } : item,
                          ),
                        )
                      }
                    />
                    启用该阶段
                  </label>
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveStage(idx, -1)}
                    className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    title="上移"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === stages.length - 1}
                    onClick={() => moveStage(idx, 1)}
                    className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    title="下移"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  {!st.isUsed && (
                    <button
                      type="button"
                      onClick={() => setStages((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1.5 rounded border border-slate-200 text-red-600 hover:bg-red-50"
                      title="移除未使用阶段"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </section>

      {canManageStages && (
        <form
          onSubmit={addStage}
          className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-end gap-3"
        >
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              新阶段编码（大写字母与下划线）
            </label>
            <input
              type="text"
              required
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="如 SECURITY_AUDIT"
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-mono w-48"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">新阶段名称</label>
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="如 安全专项验收"
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs w-56"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-md border border-slate-300 bg-slate-50 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            添加阶段（保存后生效）
          </button>
        </form>
      )}
    </div>
  );
}
