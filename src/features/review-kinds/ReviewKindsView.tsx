import { useEffect, useState } from 'react';
import { Info, Plus, Save } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { loadSelectableRubricVersions } from '../../lib/rubric-options.ts';

interface RetryPolicy {
  allowRetry: boolean;
  maxAttempts?: number | null;
  attemptScoreCaps?: number[];
}

interface KindItem {
  kindCode: string;
  name: string;
  stageCode: string;
  defaultRubricCode: string | null;
  defaultRetryPolicy: RetryPolicy;
  allowLateJoin: boolean;
  sortOrder: number;
  isActive: boolean;
  isNew?: boolean;
}

interface StageOption {
  stageCode: string;
  name: string;
  isActive: boolean;
}

interface RubricOption {
  code: string;
  name: string;
  latestVersion: number;
}

/** v6：评审种类词表维护页（业务管理员）。种类只停用不删除。 */
export function ReviewKindsView({ currentUser }: { currentUser: any }) {
  const [revision, setRevision] = useState(1);
  const [kinds, setKinds] = useState<KindItem[]>([]);
  const [stages, setStages] = useState<StageOption[]>([]);
  const [rubrics, setRubrics] = useState<RubricOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const isBizAdmin = currentUser.platformRole === 'BIZ_ADMIN';

  const loadData = async () => {
    setLoading(true);
    try {
      const [kindData, stageData, rubricData] = await Promise.all([
        apiFetch<{ revision: number; kinds: KindItem[] }>('/review-kinds?includeInactive=true'),
        apiFetch<{ stages: StageOption[] }>('/stages?includeInactive=true'),
        loadSelectableRubricVersions(),
      ]);
      setRevision(kindData.revision);
      setKinds(kindData.kinds);
      setStages(stageData.stages);
      // 默认评分模型按模型（编码）选，新评审取它最新的完成版本。
      const byCode = new Map<string, RubricOption>();
      for (const v of rubricData) {
        const prev = byCode.get(v.code);
        if (!prev || v.version > prev.latestVersion) {
          byCode.set(v.code, { code: v.code, name: v.name, latestVersion: v.version });
        }
      }
      setRubrics([...byCode.values()]);
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : '加载评审种类失败' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const patchKind = (idx: number, patch: Partial<KindItem>) =>
    setKinds((prev) => prev.map((k, i) => (i === idx ? { ...k, ...patch } : k)));

  const addKind = (e: React.FormEvent) => {
    e.preventDefault();
    const code = newCode.trim().toUpperCase();
    const name = newName.trim();
    if (!code || !name) return;
    if (kinds.some((k) => k.kindCode === code)) {
      setBanner({ type: 'err', text: `评审种类编码 ${code} 已存在` });
      return;
    }
    const firstStage = stages.find((s) => s.isActive)?.stageCode ?? '';
    setKinds((prev) => [
      ...prev,
      {
        kindCode: code,
        name,
        stageCode: firstStage,
        defaultRubricCode: null,
        defaultRetryPolicy: { allowRetry: true, maxAttempts: 3, attemptScoreCaps: [] },
        allowLateJoin: false,
        sortOrder: prev.length + 1,
        isActive: true,
        isNew: true,
      },
    ]);
    setNewCode('');
    setNewName('');
  };

  const saveKinds = async () => {
    setSaving(true);
    setBanner(null);
    try {
      const payload = {
        kinds: kinds.map((k, idx) => ({
          kindCode: k.kindCode,
          name: k.name.trim(),
          stageCode: k.stageCode,
          defaultRubricCode: k.defaultRubricCode || null,
          defaultRetryPolicy: k.defaultRetryPolicy,
          allowLateJoin: k.allowLateJoin,
          sortOrder: idx + 1,
          isActive: k.isActive,
        })),
      };
      const res = await apiFetch<{ revision: number }>('/review-kinds', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setBanner({ type: 'ok', text: `评审种类已保存（修订号 r${res.revision}）。` });
      await loadData();
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : '保存评审种类失败' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">评审种类</h1>
          <p className="text-xs text-slate-500 mt-1">
            评审种类说明“评什么”：所属研发阶段、默认评分模型与再评约定，可随时新增或停用。
          </p>
        </div>
        {isBizAdmin && (
          <button
            type="button"
            disabled={saving || loading}
            onClick={saveKinds}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? '保存中...' : `保存评审种类 (r${revision})`}
          </button>
        )}
      </div>

      <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-blue-900">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" />
        <div>
          种类只停用不删除：停用后不能用于新评审，已开展的评审不受影响。
          “允许后加入项目”一般只给立项类评审打开。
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

      <section className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">正在加载评审种类...</div>
        ) : kinds.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">还没有评审种类</div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left font-medium px-4 py-2">编码</th>
                <th className="text-left font-medium px-3 py-2">名称</th>
                <th className="text-left font-medium px-3 py-2">研发阶段</th>
                <th className="text-left font-medium px-3 py-2">默认评分模型</th>
                <th className="text-left font-medium px-3 py-2">最多评审次数</th>
                <th className="text-left font-medium px-3 py-2">允许后加入项目</th>
                <th className="text-left font-medium px-3 py-2">启用</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {kinds.map((k, idx) => (
                <tr key={k.kindCode} className={k.isActive ? '' : 'bg-slate-50/70 opacity-75'}>
                  <td className="px-4 py-2 font-mono text-slate-500">{k.kindCode}</td>
                  <td className="px-3 py-2">
                    <input
                      type="text"
                      disabled={!isBizAdmin}
                      value={k.name}
                      onChange={(e) => patchKind(idx, { name: e.target.value })}
                      className="rounded-md border border-slate-300 px-2 py-1 text-xs w-36"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <select
                      disabled={!isBizAdmin}
                      value={k.stageCode}
                      onChange={(e) => patchKind(idx, { stageCode: e.target.value })}
                      className="rounded-md border border-slate-300 px-2 py-1 text-xs"
                    >
                      {stages.map((s) => (
                        <option key={s.stageCode} value={s.stageCode}>
                          {s.name}
                          {s.isActive ? '' : '（已停用）'}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <select
                      disabled={!isBizAdmin}
                      value={k.defaultRubricCode ?? ''}
                      onChange={(e) =>
                        patchKind(idx, { defaultRubricCode: e.target.value || null })
                      }
                      className="rounded-md border border-slate-300 px-2 py-1 text-xs max-w-56"
                    >
                      <option value="">（不指定）</option>
                      {rubrics.map((r) => (
                        <option key={r.code} value={r.code}>
                          {r.name}（最新完成 v{r.latestVersion}）
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      min={1}
                      max={20}
                      disabled={!isBizAdmin}
                      value={k.defaultRetryPolicy.maxAttempts ?? 3}
                      onChange={(e) =>
                        patchKind(idx, {
                          defaultRetryPolicy: {
                            ...k.defaultRetryPolicy,
                            allowRetry: Number(e.target.value) > 1,
                            maxAttempts: Math.max(1, Number(e.target.value) || 1),
                          },
                        })
                      }
                      className="rounded-md border border-slate-300 px-2 py-1 text-xs w-16 tabular-nums"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      disabled={!isBizAdmin}
                      checked={k.allowLateJoin}
                      onChange={(e) => patchKind(idx, { allowLateJoin: e.target.checked })}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      disabled={!isBizAdmin}
                      checked={k.isActive}
                      onChange={(e) => patchKind(idx, { isActive: e.target.checked })}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {isBizAdmin && (
        <form
          onSubmit={addKind}
          className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-end gap-3"
        >
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              新种类编码（大写字母、数字与下划线）
            </label>
            <input
              type="text"
              required
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="如 SECURITY_REVIEW"
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-mono w-48"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">新种类名称</label>
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="如 安全专项评审"
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs w-56"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-md border border-slate-300 bg-slate-50 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            添加种类（保存后生效）
          </button>
        </form>
      )}
    </div>
  );
}
