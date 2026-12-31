import { useState } from 'react';
import { Award, Plus } from 'lucide-react';
import {
  ACHIEVEMENT_STATUS_LABELS,
  ACHIEVEMENT_TYPE_LABELS,
  type AchievementStatus,
  type AchievementType,
} from '../../../packages/domain/src/capability/types.ts';
import { listProjectSets } from '../../api/catalog.ts';
import { listProjects } from '../../api/projects.ts';
import {
  createAchievement,
  listAchievements,
  updateAchievement,
  type AchievementListItem,
} from '../../api/capabilities.ts';
import { Notice } from '../../components/Notice.tsx';
import { errorMessage } from '../../lib/errors.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';

/**
 * 独立的成果目录应用（专利、软著、其他）：
 * 成果可用性/完成状态来自外部认可（申请中 / 已获证可用 / 已失效），独立于项目状态，同时展示来源项目进展。
 */
export function AchievementsView({ onNavigate }: { onNavigate: (route: string) => void }) {
  const [projectSetId, setProjectSetId] = useState('');
  const [achievementType, setAchievementType] = useState('');
  const [status, setStatus] = useState('');
  const [keyword, setKeyword] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [showAdd, setShowAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'error'; msg: string } | null>(null);

  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState<AchievementType>('PATENT');
  const [newStatus, setNewStatus] = useState<AchievementStatus>('APPLYING');
  const [newRegNo, setNewRegNo] = useState('');
  const [newRegDate, setNewRegDate] = useState('');
  const [newProjectId, setNewProjectId] = useState('');

  const setsQuery = useLatestQuery((signal) => listProjectSets({ signal }), [], {
    initial: { projectSets: [] as Array<{ id: string; name: string }> },
    errorText: '加载项目集失败',
  });
  const projectsQuery = useLatestQuery((signal) => listProjects({}, { signal }), [], {
    initial: [] as Array<{ id: string; projectCode: string; name: string }>,
    errorText: '加载项目列表失败',
  });
  const query = useLatestQuery(
    (signal) =>
      listAchievements(
        {
          projectSetId: projectSetId || undefined,
          achievementType: achievementType || undefined,
          status: status || undefined,
          keyword: keyword.trim() || undefined,
        },
        { signal },
      ),
    [projectSetId, achievementType, status, keyword, reloadKey],
    {
      initial: { canManage: false, achievements: [] as AchievementListItem[] },
      errorText: '加载成果目录失败',
    },
  );

  const handleCreate = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await createAchievement({
        title: newTitle.trim(),
        achievementType: newType,
        status: newStatus,
        registrationNo: newRegNo.trim() || null,
        registeredAt: newRegDate.trim() || null,
        sourceProjectId: newProjectId,
      });
      setNewTitle('');
      setNewRegNo('');
      setNewRegDate('');
      setShowAdd(false);
      setFeedback({ tone: 'info', msg: '已登记成果' });
      setReloadKey((k) => k + 1);
    } catch (err) {
      setFeedback({ tone: 'error', msg: errorMessage(err, '登记成果失败') });
    } finally {
      setBusy(false);
    }
  };

  const handleStatusChange = async (id: string, nextStatus: AchievementStatus) => {
    setBusy(true);
    setFeedback(null);
    try {
      await updateAchievement(id, { status: nextStatus });
      setReloadKey((k) => k + 1);
    } catch (err) {
      setFeedback({ tone: 'error', msg: errorMessage(err, '更新成果状态失败') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold flex items-center gap-2">
            <Award className="w-5 h-5" style={{ color: 'var(--color-accent)' }} />
            成果目录
          </h1>
          <p className="text-xs mt-1" style={{ color: 'var(--color-text-secondary)' }}>
            管理专利、软件著作权等外部认可成果；成果状态独立于项目环节，按外部受理/获证进度维护。
          </p>
        </div>

        {query.data.canManage && (
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-white"
            style={{ backgroundColor: 'var(--color-accent)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            登记成果
          </button>
        )}
      </div>

      {query.error && <Notice tone="error">{query.error}</Notice>}
      {feedback && <Notice tone={feedback.tone}>{feedback.msg}</Notice>}

      {showAdd && (
        <div
          className="rounded-xl border p-4 space-y-3 text-xs"
          style={{ backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)' }}
        >
          <div className="font-semibold text-sm">登记成果</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              className="px-2.5 py-1.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
              placeholder="成果名称 *"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
            />
            <select
              className="px-2.5 py-1.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
              value={newType}
              onChange={(e) => setNewType(e.target.value as AchievementType)}
            >
              {Object.entries(ACHIEVEMENT_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <select
              className="px-2.5 py-1.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
              value={newStatus}
              onChange={(e) => setNewStatus(e.target.value as AchievementStatus)}
            >
              {Object.entries(ACHIEVEMENT_STATUS_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <select
              className="px-2.5 py-1.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
              value={newProjectId}
              onChange={(e) => setNewProjectId(e.target.value)}
            >
              <option value="">选择来源项目 *</option>
              {projectsQuery.data.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectCode} · {p.name}
                </option>
              ))}
            </select>
            <input
              className="px-2.5 py-1.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
              placeholder="登记号 / 专利号（选填）"
              value={newRegNo}
              onChange={(e) => setNewRegNo(e.target.value)}
            />
            <input
              type="date"
              className="px-2.5 py-1.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
              value={newRegDate}
              onChange={(e) => setNewRegDate(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="px-3 py-1.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy || !newTitle.trim() || !newProjectId}
              onClick={handleCreate}
              className="px-3 py-1.5 rounded font-medium text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--color-accent)' }}
            >
              保存登记
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <select
          className="px-2.5 py-1.5 rounded-lg border"
          style={{ backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)' }}
          value={projectSetId}
          onChange={(e) => setProjectSetId(e.target.value)}
        >
          <option value="">全部项目集</option>
          {setsQuery.data.projectSets.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          className="px-2.5 py-1.5 rounded-lg border"
          style={{ backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)' }}
          value={achievementType}
          onChange={(e) => setAchievementType(e.target.value)}
        >
          <option value="">全部类型</option>
          {Object.entries(ACHIEVEMENT_TYPE_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <select
          className="px-2.5 py-1.5 rounded-lg border"
          style={{ backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)' }}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">全部认可状态</option>
          {Object.entries(ACHIEVEMENT_STATUS_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <input
          className="px-2.5 py-1.5 rounded-lg border w-52"
          style={{ backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)' }}
          placeholder="搜索成果名称或登记号"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
      </div>

      <div
        className="rounded-xl border overflow-x-auto"
        style={{ backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)' }}
      >
        <table className="w-full text-xs">
          <thead>
            <tr
              className="border-b text-left"
              style={{
                backgroundColor: 'var(--color-surface-alt)',
                borderColor: 'var(--color-border)',
              }}
            >
              <th className="p-3 font-medium">成果名称</th>
              <th className="p-3 font-medium">类型</th>
              <th className="p-3 font-medium">外部认可状态</th>
              <th className="p-3 font-medium">登记号 / 日期</th>
              <th className="p-3 font-medium">来源项目</th>
            </tr>
          </thead>
          <tbody>
            {query.data.achievements.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="p-8 text-center"
                  style={{ color: 'var(--color-text-tertiary)' }}
                >
                  暂无已登记的成果
                </td>
              </tr>
            ) : (
              query.data.achievements.map((a) => (
                <tr
                  key={a.id}
                  className="border-b last:border-b-0"
                  style={{ borderColor: 'var(--color-border)' }}
                >
                  <td className="p-3 font-medium">{a.title}</td>
                  <td className="p-3">{ACHIEVEMENT_TYPE_LABELS[a.achievementType]}</td>
                  <td className="p-3">
                    {query.data.canManage ? (
                      <select
                        disabled={busy}
                        value={a.status}
                        onChange={(e) =>
                          handleStatusChange(a.id, e.target.value as AchievementStatus)
                        }
                        className="px-2 py-1 rounded border"
                        style={{
                          backgroundColor: 'var(--color-surface)',
                          borderColor: 'var(--color-border)',
                        }}
                      >
                        {Object.entries(ACHIEVEMENT_STATUS_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span>{ACHIEVEMENT_STATUS_LABELS[a.status]}</span>
                    )}
                  </td>
                  <td className="p-3" style={{ color: 'var(--color-text-secondary)' }}>
                    {a.registrationNo ?? '—'}
                    {a.registeredAt ? ` · ${a.registeredAt}` : ''}
                  </td>
                  <td className="p-3">
                    {a.sourceProject ? (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/projects/${a.sourceProject!.id}`)}
                        className="hover:underline"
                        style={{ color: 'var(--color-accent)' }}
                      >
                        {a.sourceProject.name}（{a.sourceProject.progress.label}）
                      </button>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
