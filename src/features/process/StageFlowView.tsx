import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Info, Plus, Save, Trash2 } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';

interface StageItem {
  stageCode: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  isUsed: boolean;
  reviews: Array<{ packageCode: string; displayName: string }>;
}

export function StageFlowView({ currentUser }: { currentUser: any }) {
  const [revision, setRevision] = useState(1);
  const [stages, setStages] = useState<StageItem[]>([]);
  const [publishedSkills, setPublishedSkills] = useState<Array<{ packageCode: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const isBizAdmin = currentUser.platformRole === 'BIZ_ADMIN';

  const loadData = async () => {
    setLoading(true);
    try {
      const [flowData, skillData] = await Promise.all([
        apiFetch<{ revision: number; stages: StageItem[] }>('/stage-definitions?includeInactive=true'),
        apiFetch<{ items: any[] }>('/skills?status=PUBLISHED&packageType=SCORING_RUBRIC&pageSize=100'),
      ]);
      setRevision(flowData.revision);
      setStages(flowData.stages);

      // Deduplicate published packageCodes
      const map = new Map<string, string>();
      for (const s of skillData.items) {
        if (!map.has(s.packageCode)) {
          map.set(s.packageCode, s.name);
        }
      }
      setPublishedSkills(Array.from(map.entries()).map(([packageCode, name]) => ({ packageCode, name })));
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : '加载流程配置失败' });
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

  const toggleReviewBinding = (stageIdx: number, pkgCode: string, pkgName: string) => {
    setStages((prev) =>
      prev.map((s, i) => {
        if (i !== stageIdx) return s;
        const exists = s.reviews.some((r) => r.packageCode === pkgCode);
        return {
          ...s,
          reviews: exists
            ? s.reviews.filter((r) => r.packageCode !== pkgCode)
            : [...s.reviews, { packageCode: pkgCode, displayName: pkgName }],
        };
      }),
    );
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
        reviews: [],
      },
    ]);
    setNewCode('');
    setNewName('');
  };

  const saveFlow = async () => {
    setSaving(true);
    setBanner(null);
    try {
      const payload = {
        revision,
        stages: stages.map((s, idx) => ({
          stageCode: s.stageCode,
          name: s.name.trim(),
          sortOrder: idx + 1,
          isActive: s.isActive,
          reviewPackageCodes: s.reviews.map((r) => r.packageCode),
        })),
      };
      const res = await apiFetch<{ revision: number }>('/stage-definitions', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setRevision(res.revision);
      setBanner({ type: 'ok', text: `流程配置已保存（修订号 r${res.revision}），将从下一个新建项目开始生效。` });
      await loadData();
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : '保存流程失败' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">项目流程与评审挂接配置</h1>
          <p className="text-xs text-slate-500 mt-1">
            定义全局阶段顺序并解耦挂接已发布的评审模板；无挂接评审的阶段将由 PMO 直接点击确认推进。
          </p>
        </div>
        {isBizAdmin && (
          <button
            type="button"
            disabled={saving || loading}
            onClick={saveFlow}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? '保存中...' : `保存流程配置 (r${revision})`}
          </button>
        )}
      </div>

      {/* Snapshot Isolation Notice */}
      <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-blue-800">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" />
        <div>
          此处的阶段顺序与模板挂接变更<strong className="font-semibold">仅对新创建的项目生效</strong>
          。已创建的在途项目保留其立项时刻固化的节点与评审任务快照，不会被回溯改写。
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

      {/* Stage List */}
      <section className="space-y-3">
        {loading ? (
          <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-400">
            正在加载流程定义...
          </div>
        ) : (
          stages.map((st, idx) => (
            <div
              key={st.stageCode}
              className={`bg-white border rounded-lg p-4 space-y-3 ${
                st.isActive ? 'border-slate-200' : 'border-slate-200 bg-slate-50/70 opacity-80'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  <span className="w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-mono flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <span className="font-mono text-xs text-slate-500 shrink-0">{st.stageCode}</span>
                  <input
                    type="text"
                    disabled={!isBizAdmin}
                    value={st.name}
                    onChange={(e) =>
                      setStages((prev) => prev.map((item, i) => (i === idx ? { ...item, name: e.target.value } : item)))
                    }
                    className="rounded-md border border-slate-300 px-2.5 py-1 text-sm font-medium text-slate-900 w-56"
                  />
                  {st.isUsed && <span className="text-[11px] text-slate-400">历史项目已引用</span>}
                </div>

                {isBizAdmin && (
                  <div className="flex items-center gap-2 shrink-0">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer mr-2">
                      <input
                        type="checkbox"
                        checked={st.isActive}
                        onChange={(e) =>
                          setStages((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, isActive: e.target.checked } : item)),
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
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === stages.length - 1}
                      onClick={() => moveStage(idx, 1)}
                      className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    {!st.isUsed && (
                      <button
                        type="button"
                        onClick={() => setStages((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1.5 rounded border border-slate-200 text-red-600 hover:bg-red-50"
                        title="删除未使用阶段"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="pl-9">
                <div className="text-[11px] font-medium text-slate-500 mb-1.5">
                  挂接评审模板（可多选；不勾选代表本阶段为无评审节点）：
                </div>
                <div className="flex flex-wrap gap-2">
                  {publishedSkills.map((sk) => {
                    const checked = st.reviews.some((r) => r.packageCode === sk.packageCode);
                    return (
                      <label
                        key={sk.packageCode}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs cursor-pointer ${
                          checked
                            ? 'border-blue-300 bg-blue-50 text-blue-800 font-medium'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={!isBizAdmin}
                          checked={checked}
                          onChange={() => toggleReviewBinding(idx, sk.packageCode, sk.name)}
                        />
                        <span>{sk.name}</span>
                        <span className="font-mono text-[10px] opacity-70">{sk.packageCode}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          ))
        )}
      </section>

      {/* Add New Stage */}
      {isBizAdmin && (
        <form onSubmit={addStage} className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">新阶段编码（大写字母）</label>
            <input
              type="text"
              required
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="如 SECURITY_CHECK"
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-mono w-48"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">新阶段显示名称</label>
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
            添加阶段到草稿（记得点击右上角保存）
          </button>
        </form>
      )}
    </div>
  );
}
