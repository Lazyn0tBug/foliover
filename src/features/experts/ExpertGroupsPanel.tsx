import { useEffect, useState } from 'react';
import { Plus, Save, Users, X } from 'lucide-react';
import {
  createExpertGroup,
  listExpertGroups,
  updateExpertGroup,
  type ExpertGroupRow,
} from '../../api/expert-groups.ts';
import type { ExpertListItem } from '../../api/experts.ts';
import { FeedbackNotice, type Feedback } from '../../components/Notice.tsx';
import { errorMessage } from '../../lib/errors.ts';

/** 专家组维护面板（DOC-02 §8.3 editExpertGroup）：新建、编辑名称与成员、停用与启用。 */
export function ExpertGroupsPanel({ activeExperts }: { activeExperts: ExpertListItem[] }) {
  const [groups, setGroups] = useState<ExpertGroupRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [editingId, setEditingId] = useState<string | 'NEW' | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [memberIds, setMemberIds] = useState<Set<string>>(new Set());

  const load = async () => {
    setLoading(true);
    try {
      const res = await listExpertGroups({ includeInactive: true });
      setGroups(res.expertGroups);
    } catch (err) {
      setFeedback({ type: 'err', text: errorMessage(err, '加载专家组失败') });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const openNew = () => {
    setEditingId('NEW');
    setName('');
    setDescription('');
    setMemberIds(new Set());
    setFeedback(null);
  };

  const openEdit = (g: ExpertGroupRow) => {
    setEditingId(g.id);
    setName(g.name);
    setDescription(g.description ?? '');
    setMemberIds(new Set(g.memberIds));
    setFeedback(null);
  };

  const toggleMember = (uid: string) => {
    setMemberIds((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const save = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const ids = [...memberIds];
      if (editingId === 'NEW') {
        await createExpertGroup({
          name: name.trim(),
          description: description.trim() || null,
          memberIds: ids,
        });
        setFeedback({ type: 'ok', text: '专家组已创建。' });
      } else if (editingId) {
        await updateExpertGroup(editingId, {
          name: name.trim(),
          description: description.trim() || null,
          memberIds: ids,
        });
        setFeedback({ type: 'ok', text: '专家组已更新。' });
      }
      setEditingId(null);
      await load();
    } catch (err) {
      setFeedback({ type: 'err', text: errorMessage(err, '保存专家组失败') });
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (g: ExpertGroupRow) => {
    setBusy(true);
    setFeedback(null);
    try {
      await updateExpertGroup(g.id, { isActive: !g.isActive });
      setFeedback({
        type: 'ok',
        text: g.isActive ? `已停用「${g.name}」。` : `已启用「${g.name}」。`,
      });
      await load();
    } catch (err) {
      setFeedback({ type: 'err', text: errorMessage(err, '更新专家组状态失败') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <Users className="w-4 h-4 text-slate-500" />
            专家组（{groups.length}）
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            专家组由具备专家角色的人员组成，供专家组评审（如系统设计评审）在分派专家时选用。
          </p>
        </div>
        {editingId === null && (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md btn-primary text-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            新建专家组
          </button>
        )}
      </div>

      <FeedbackNotice feedback={feedback} />

      {editingId !== null && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/30 p-3 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-medium text-slate-900">
              {editingId === 'NEW' ? '新建专家组' : '编辑专家组'}
            </span>
            <button
              type="button"
              onClick={() => setEditingId(null)}
              className="text-slate-400 hover:text-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-[11px] text-slate-600 mb-1">名称</span>
              <input
                value={name}
                maxLength={100}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：架构与安全评审组"
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 bg-white"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] text-slate-600 mb-1">说明（可选）</span>
              <input
                value={description}
                maxLength={500}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="适用评审或专业方向说明"
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 bg-white"
              />
            </label>
          </div>
          <div>
            <div className="text-[11px] text-slate-600 mb-1.5">
              选择成员（仅列出已入专家库的人员，已选 {memberIds.size} 位）
            </div>
            {activeExperts.length === 0 ? (
              <div className="text-slate-400">暂无已入专家库的人员，请先在下方设置专家资格。</div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5">
                {activeExperts.map((u) => (
                  <label
                    key={u.userId}
                    className="flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2 py-1 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={memberIds.has(u.userId)}
                      onChange={() => toggleMember(u.userId)}
                    />
                    <span className="truncate">{u.displayName}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || !name.trim() || memberIds.size === 0}
              onClick={() => void save()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md btn-primary disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              保存
            </button>
            <button
              type="button"
              onClick={() => setEditingId(null)}
              className="px-3 py-1.5 rounded-md border border-slate-300 text-slate-700 bg-white"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="text-xs text-slate-400 py-2">正在加载专家组...</div>
      ) : groups.length === 0 ? (
        <div className="text-xs text-slate-400 py-2">还没有专家组，点击「新建专家组」创建。</div>
      ) : (
        <ul className="divide-y divide-slate-100 text-xs">
          {groups.map((g) => (
            <li key={g.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-900">{g.name}</span>
                  <span
                    className={`text-[11px] px-1.5 py-0.5 rounded ${
                      g.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {g.isActive ? '启用' : '已停用'}
                  </span>
                </div>
                {g.description && (
                  <div className="text-[11px] text-slate-500 mt-0.5">{g.description}</div>
                )}
                <div className="text-[11px] text-slate-600 mt-1">
                  成员（{g.members.length}）：
                  {g.members.map((m) => m.displayName).join('、') || '—'}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => openEdit(g)}
                  className="px-2.5 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-50"
                >
                  编辑
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void toggleActive(g)}
                  className="px-2.5 py-1 rounded border border-slate-300 text-slate-600 hover:bg-slate-50"
                >
                  {g.isActive ? '停用' : '启用'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
