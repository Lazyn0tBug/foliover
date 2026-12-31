import { useState } from 'react';
import { Boxes, Plus } from 'lucide-react';
import {
  CAPABILITY_AVAILABILITY_LABELS,
  CAPABILITY_TYPE_LABELS,
  type CapabilityAvailabilityBasis,
  type CapabilityType,
} from '../../../packages/domain/src/capability/types.ts';
import { listProjectSets } from '../../api/catalog.ts';
import { listProjects } from '../../api/projects.ts';
import {
  createCapability,
  listCapabilities,
  updateCapabilitySettings,
  type CapabilityListItem,
} from '../../api/capabilities.ts';
import { Notice } from '../../components/Notice.tsx';
import { errorMessage } from '../../lib/errors.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';
import { CapabilityDetailPanel } from './CapabilityDetailPanel.tsx';

/**
 * 独立的能力目录应用：
 * - 任意阶段的项目均可登记能力，实时感知来源项目状态；
 * - 能力可用性默认按「初验通过」或「终验通过」配置推出，支持按可用性筛选；
 * - 点击能力可查看版本链、血缘关系（依赖/派生/复用）与关联项目。
 */
export function CapabilitiesView({ onNavigate }: { onNavigate: (route: string) => void }) {
  const [projectSetId, setProjectSetId] = useState('');
  const [capabilityType, setCapabilityType] = useState('');
  const [availability, setAvailability] = useState('');
  const [keyword, setKeyword] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'error'; msg: string } | null>(null);

  // 新增表单状态
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<CapabilityType>('MODULE');
  const [newVersion, setNewVersion] = useState('v1.0');
  const [newProjectId, setNewProjectId] = useState('');
  const [newPrevId, setNewPrevId] = useState('');
  const [newDesc, setNewDesc] = useState('');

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
      listCapabilities(
        {
          projectSetId: projectSetId || undefined,
          capabilityType: capabilityType || undefined,
          availability: availability || undefined,
          keyword: keyword.trim() || undefined,
        },
        { signal },
      ),
    [projectSetId, capabilityType, availability, keyword, reloadKey],
    {
      initial: {
        availabilityBasis: 'INITIAL_ACCEPTANCE' as CapabilityAvailabilityBasis,
        canManage: false,
        capabilities: [] as CapabilityListItem[],
      },
      errorText: '加载能力目录失败',
    },
  );

  const reload = () => setReloadKey((k) => k + 1);

  const handleBasisChange = async (basis: CapabilityAvailabilityBasis) => {
    setBusy(true);
    setFeedback(null);
    try {
      await updateCapabilitySettings({ availabilityBasis: basis });
      setFeedback({
        tone: 'info',
        msg: `能力可用性依据已切换为「${basis === 'INITIAL_ACCEPTANCE' ? '初验通过' : '终验通过'}」`,
      });
      reload();
    } catch (err) {
      setFeedback({ tone: 'error', msg: errorMessage(err, '切换依据失败') });
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await createCapability({
        name: newName.trim(),
        capabilityType: newType,
        version: newVersion.trim() || null,
        sourceProjectId: newProjectId,
        previousVersionId: newPrevId || null,
        description: newDesc.trim(),
      });
      setNewName('');
      setNewDesc('');
      setNewPrevId('');
      setShowAdd(false);
      setFeedback({ tone: 'info', msg: '已登记新能力' });
      reload();
    } catch (err) {
      setFeedback({ tone: 'error', msg: errorMessage(err, '登记能力失败') });
    } finally {
      setBusy(false);
    }
  };

  const caps = query.data.capabilities;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold flex items-center gap-2">
            <Boxes className="w-5 h-5" style={{ color: 'var(--color-accent)' }} />
            能力目录
          </h1>
          <p className="text-xs mt-1" style={{ color: 'var(--color-text-secondary)' }}>
            汇聚各项目的可复用模块、Agent 与业务模型；实时感知来源项目状态，支持版本链与血缘追踪。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5">
            <span style={{ color: 'var(--color-text-secondary)' }}>可用性依据：</span>
            <select
              disabled={!query.data.canManage || busy}
              value={query.data.availabilityBasis}
              onChange={(e) => handleBasisChange(e.target.value as CapabilityAvailabilityBasis)}
              className="px-2.5 py-1.5 rounded-lg border"
              style={{
                backgroundColor: 'var(--color-surface)',
                borderColor: 'var(--color-border)',
              }}
            >
              <option value="INITIAL_ACCEPTANCE">初验通过即视为可用</option>
              <option value="FINAL_ACCEPTANCE">终验通过即视为可用</option>
            </select>
          </div>
          {query.data.canManage && (
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-medium text-white"
              style={{ backgroundColor: 'var(--color-accent)' }}
            >
              <Plus className="w-3.5 h-3.5" />
              登记能力
            </button>
          )}
        </div>
      </div>

      {query.error && <Notice tone="error">{query.error}</Notice>}
      {feedback && <Notice tone={feedback.tone}>{feedback.msg}</Notice>}

      {showAdd && (
        <div
          className="rounded-xl border p-4 space-y-3 text-xs"
          style={{ backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)' }}
        >
          <div className="font-semibold text-sm">登记能力（任意项目状态均可录入）</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              className="px-2.5 py-1.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
              placeholder="能力名称 *"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <select
              className="px-2.5 py-1.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
              value={newType}
              onChange={(e) => setNewType(e.target.value as CapabilityType)}
            >
              {Object.entries(CAPABILITY_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <input
              className="px-2.5 py-1.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
              placeholder="版本号（如 v1.0）"
              value={newVersion}
              onChange={(e) => setNewVersion(e.target.value)}
            />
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
            <select
              className="px-2.5 py-1.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
              value={newPrevId}
              onChange={(e) => setNewPrevId(e.target.value)}
            >
              <option value="">上一版本（选填，新版本时指定）</option>
              {caps.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.version ?? ''}
                </option>
              ))}
            </select>
            <input
              className="px-2.5 py-1.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
              placeholder="能力说明"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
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
              disabled={busy || !newName.trim() || !newProjectId}
              onClick={handleCreate}
              className="px-3 py-1.5 rounded font-medium text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--color-accent)' }}
            >
              保存登记
            </button>
          </div>
        </div>
      )}

      {/* 筛选条 */}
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
          value={capabilityType}
          onChange={(e) => setCapabilityType(e.target.value)}
        >
          <option value="">全部类型</option>
          {Object.entries(CAPABILITY_TYPE_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <select
          className="px-2.5 py-1.5 rounded-lg border"
          style={{ backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)' }}
          value={availability}
          onChange={(e) => setAvailability(e.target.value)}
        >
          <option value="">全部可用性</option>
          {Object.entries(CAPABILITY_AVAILABILITY_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <input
          className="px-2.5 py-1.5 rounded-lg border w-52"
          style={{ backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)' }}
          placeholder="搜索能力名称或说明"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 space-y-2.5">
          {caps.length === 0 ? (
            <div
              className="rounded-xl border p-10 text-center text-sm"
              style={{
                backgroundColor: 'var(--color-surface)',
                borderColor: 'var(--color-border)',
                color: 'var(--color-text-tertiary)',
              }}
            >
              暂无已登记的能力
            </div>
          ) : (
            caps.map((cap) => {
              const active = selectedId === cap.id;
              return (
                <button
                  key={cap.id}
                  type="button"
                  onClick={() => setSelectedId(cap.id)}
                  className="w-full text-left rounded-xl border p-4 space-y-2 transition-shadow hover:shadow-sm"
                  style={{
                    backgroundColor: 'var(--color-surface)',
                    borderColor: active ? 'var(--color-accent)' : 'var(--color-border)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm">{cap.name}</span>
                      {cap.version && (
                        <span
                          className="text-[11px] px-1.5 py-0.5 rounded font-mono"
                          style={{ backgroundColor: 'var(--color-surface-alt)' }}
                        >
                          {cap.version}
                        </span>
                      )}
                      <span
                        className="text-[11px] px-1.5 py-0.5 rounded"
                        style={{
                          backgroundColor: 'var(--color-surface-alt)',
                          color: 'var(--color-text-secondary)',
                        }}
                      >
                        {CAPABILITY_TYPE_LABELS[cap.capabilityType]}
                      </span>
                    </div>
                    <span
                      className="text-xs px-2 py-0.5 rounded font-medium"
                      style={{
                        backgroundColor:
                          cap.availability === 'AVAILABLE'
                            ? 'var(--color-success-bg)'
                            : cap.availability === 'PLANNED'
                              ? 'var(--color-warning-bg)'
                              : 'var(--color-surface-alt)',
                        color:
                          cap.availability === 'AVAILABLE'
                            ? 'var(--color-success)'
                            : cap.availability === 'PLANNED'
                              ? 'var(--color-warning)'
                              : 'var(--color-text-secondary)',
                      }}
                    >
                      {CAPABILITY_AVAILABILITY_LABELS[cap.availability]}
                    </span>
                  </div>
                  {cap.description && (
                    <div
                      className="text-xs line-clamp-2"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {cap.description}
                    </div>
                  )}
                  <div
                    className="flex flex-wrap items-center gap-3 text-[11px]"
                    style={{ color: 'var(--color-text-tertiary)' }}
                  >
                    {cap.sourceProject && (
                      <span>
                        来源项目：{cap.sourceProject.name}（{cap.sourceProject.progress.label}）
                      </span>
                    )}
                    <span>血缘关系：{cap.relationCount}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div>
          {selectedId ? (
            <CapabilityDetailPanel
              capabilityId={selectedId}
              allCapabilities={caps}
              onChanged={reload}
              onNavigate={onNavigate}
            />
          ) : (
            <div
              className="rounded-xl border p-8 text-center text-xs"
              style={{
                backgroundColor: 'var(--color-surface)',
                borderColor: 'var(--color-border)',
                color: 'var(--color-text-tertiary)',
              }}
            >
              点击左侧能力查看版本链、血缘关系与关联项目
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
