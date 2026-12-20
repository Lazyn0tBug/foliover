import { useEffect, useState } from 'react';
import { Info, Plus, Save } from 'lucide-react';
import {
  listReviewKinds,
  listStages,
  replaceReviewKinds,
  type ReviewKind,
  type Stage,
} from '../../api/catalog.ts';
import { errorMessage } from '../../lib/errors.ts';
import { useCurrentUser } from '../../app/session.tsx';
import { can } from '../../app/permissions.ts';
import { FeedbackNotice, type Feedback } from '../../components/Notice.tsx';
/** 页面上编辑的种类；isNew 标记本次新加、尚未保存的行。 */
type KindItem = Omit<ReviewKind, 'revision'> & { isNew?: boolean };

type StageOption = Stage;

/**
 * 评审种类词表维护页（业务管理员）。种类只停用不删除。
 * 种类只用于分类与绑定阶段，不带默认评分模型与再评规则；评审的评分模型派生自往次评审或另选。
 */
export function ReviewKindsView() {
  const [revision, setRevision] = useState(1);
  const [kinds, setKinds] = useState<KindItem[]>([]);
  const [stages, setStages] = useState<StageOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [banner, setBanner] = useState<Feedback | null>(null);

  const canManageKinds = can(useCurrentUser(), 'REVIEW_MANAGE');

  const loadData = async () => {
    setLoading(true);
    try {
      const [kindData, stageData] = await Promise.all([
        listReviewKinds({ includeInactive: true }),
        listStages({ includeInactive: true }),
      ]);
      setRevision(kindData.revision);
      setKinds(kindData.kinds);
      setStages(stageData.stages);
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '加载评审种类失败') });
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
          allowLateJoin: k.allowLateJoin,
          sortOrder: idx + 1,
          isActive: k.isActive,
        })),
      };
      const res = await replaceReviewKinds(payload);
      setBanner({ type: 'ok', text: `评审种类已保存（修订号 r${res.revision}）。` });
      await loadData();
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '保存评审种类失败') });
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
            评审种类说明“评什么”：所属研发阶段与能否中途加入项目，可随时新增或停用。评分模型与再评规则不跟种类走，新建评审时派生自往次评审或另选。
          </p>
        </div>
        {canManageKinds && (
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

      <FeedbackNotice feedback={banner} />

      <section className="card overflow-x-auto">
        {loading ? (
          <div className="p-8 flex flex-col items-center gap-2">
            <div className="skeleton w-16 h-4 rounded"></div>
            <div className="skeleton w-24 h-4 rounded"></div>
            <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
              正在加载评审种类...
            </div>
          </div>
        ) : kinds.length === 0 ? (
          <div className="p-8 flex flex-col items-center gap-2">
            <div className="skeleton w-16 h-4 rounded"></div>
            <div className="skeleton w-24 h-4 rounded"></div>
            <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
              还没有评审种类
            </div>
          </div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left font-medium px-4 py-2">编码</th>
                <th className="text-left font-medium px-3 py-2">名称</th>
                <th className="text-left font-medium px-3 py-2">研发阶段</th>
                <th className="text-left font-medium px-3 py-2">允许后加入项目</th>
                <th className="text-left font-medium px-3 py-2">启用</th>
              </tr>
            </thead>
            <tbody>
              {kinds.map((k, idx) => (
                <tr key={k.kindCode} className={k.isActive ? '' : 'bg-slate-50/70 opacity-75'}>
                  <td className="px-4 py-2 font-mono text-slate-500">{k.kindCode}</td>
                  <td className="px-3 py-2">
                    <input
                      type="text"
                      disabled={!canManageKinds}
                      value={k.name}
                      onChange={(e) => patchKind(idx, { name: e.target.value })}
                      className="rounded-md border border-slate-300 px-2 py-1 text-xs w-36"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <select
                      disabled={!canManageKinds}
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
                    <input
                      type="checkbox"
                      disabled={!canManageKinds}
                      checked={k.allowLateJoin}
                      onChange={(e) => patchKind(idx, { allowLateJoin: e.target.checked })}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      disabled={!canManageKinds}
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

      {canManageKinds && (
        <form onSubmit={addKind} className="card p-4 flex flex-wrap items-end gap-3">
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
