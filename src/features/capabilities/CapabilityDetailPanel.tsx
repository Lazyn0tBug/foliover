import { useState } from 'react';
import {
  CAPABILITY_AVAILABILITY_LABELS,
  RELATION_TYPE_LABELS,
  type CapabilityAvailabilityOverride,
  type CapabilityRelationType,
} from '../../../packages/domain/src/capability/types.ts';
import {
  addCapabilityRelation,
  deleteCapabilityRelation,
  getCapabilityDetail,
  updateCapability,
  type CapabilityDetailResult,
  type CapabilityListItem,
} from '../../api/capabilities.ts';
import { Notice } from '../../components/Notice.tsx';
import { errorMessage } from '../../lib/errors.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';

export function CapabilityDetailPanel({
  capabilityId,
  allCapabilities,
  onChanged,
  onNavigate,
}: {
  capabilityId: string;
  allCapabilities: CapabilityListItem[];
  onChanged: () => void;
  onNavigate: (route: string) => void;
}) {
  const [reloadKey, setReloadKey] = useState(0);
  const [relTargetId, setRelTargetId] = useState('');
  const [relType, setRelType] = useState<CapabilityRelationType>('DEPENDS_ON');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const query = useLatestQuery<CapabilityDetailResult | null>(
    (signal) => getCapabilityDetail(capabilityId, { signal }),
    [capabilityId, reloadKey],
    { initial: null, errorText: '加载能力详情失败' },
  );

  const reload = () => {
    setReloadKey((k) => k + 1);
    onChanged();
  };

  if (query.loading && !query.data) {
    return (
      <div
        className="rounded-xl border p-6 text-xs text-center"
        style={{ borderColor: 'var(--color-border)' }}
      >
        加载详情中…
      </div>
    );
  }
  if (!query.data) return null;

  const { capability, previousVersion, nextVersions, linkedProjects, relations, canManage } =
    query.data;

  const handleOverride = async (val: string) => {
    setBusy(true);
    setError(null);
    try {
      await updateCapability(capability.id, {
        availabilityOverride: val ? (val as CapabilityAvailabilityOverride) : null,
      });
      reload();
    } catch (err) {
      setError(errorMessage(err, '更新可用性失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleAddRel = async () => {
    setBusy(true);
    setError(null);
    try {
      await addCapabilityRelation({
        fromCapabilityId: capability.id,
        toCapabilityId: relTargetId,
        relationType: relType,
      });
      setRelTargetId('');
      reload();
    } catch (err) {
      setError(errorMessage(err, '新增血缘关系失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRel = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      await deleteCapabilityRelation(id);
      reload();
    } catch (err) {
      setError(errorMessage(err, '删除关系失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="rounded-xl border p-4 space-y-4 text-xs"
      style={{ backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)' }}
    >
      <div>
        <div className="font-semibold text-sm">{capability.name}</div>
        <div className="mt-1" style={{ color: 'var(--color-text-secondary)' }}>
          当前可用性：{CAPABILITY_AVAILABILITY_LABELS[capability.availability]}
        </div>
        {capability.sourceProject && (
          <div className="mt-1">
            来源项目：
            <button
              type="button"
              onClick={() => onNavigate(`/projects/${capability.sourceProject!.id}`)}
              className="underline"
              style={{ color: 'var(--color-accent)' }}
            >
              {capability.sourceProject.name}
            </button>
            （{capability.sourceProject.progress.label}）
          </div>
        )}
      </div>

      {error && <Notice tone="error">{error}</Notice>}

      {canManage && (
        <div className="space-y-1">
          <div className="font-medium">可用性策略</div>
          <select
            disabled={busy}
            value={capability.availabilityOverride ?? ''}
            onChange={(e) => handleOverride(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded border"
            style={{ borderColor: 'var(--color-border)' }}
          >
            <option value="">默认（随来源项目状态自动推出）</option>
            <option value="AVAILABLE">手工标记：可用</option>
            <option value="DEPRECATED">手工标记：已停用 / 被替代</option>
            <option value="UNAVAILABLE">手工标记：不可用</option>
          </select>
        </div>
      )}

      <div className="space-y-1 pt-2 border-t" style={{ borderColor: 'var(--color-border)' }}>
        <div className="font-medium">版本演进</div>
        <div>
          上一版本：
          {previousVersion ? `${previousVersion.name} ${previousVersion.version ?? ''}` : '无'}
        </div>
        <div>
          后续版本：
          {nextVersions.length > 0
            ? nextVersions.map((v) => `${v.name} ${v.version ?? ''}`).join('、')
            : '无'}
        </div>
      </div>

      {linkedProjects.length > 0 && (
        <div className="space-y-1 pt-2 border-t" style={{ borderColor: 'var(--color-border)' }}>
          <div className="font-medium">关联 / 复用项目</div>
          <div className="flex flex-wrap gap-1.5">
            {linkedProjects.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onNavigate(`/projects/${p.id}`)}
                className="px-2 py-0.5 rounded border hover:underline"
                style={{ borderColor: 'var(--color-border)', color: 'var(--color-accent)' }}
              >
                {p.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--color-border)' }}>
        <div className="font-medium">能力血缘（依赖 / 派生 / 复用）</div>
        {relations.length === 0 ? (
          <div style={{ color: 'var(--color-text-tertiary)' }}>暂无血缘关系</div>
        ) : (
          <div className="space-y-1.5">
            {relations.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between gap-2 px-2 py-1 rounded"
                style={{ backgroundColor: 'var(--color-surface-alt)' }}
              >
                <span>
                  {r.fromName} <strong>{RELATION_TYPE_LABELS[r.relationType]}</strong> {r.toName}
                </span>
                {canManage && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDeleteRel(r.id)}
                    className="underline"
                    style={{ color: 'var(--color-danger)' }}
                  >
                    删
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {canManage && (
          <div className="space-y-2 pt-2">
            <select
              className="w-full px-2 py-1.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
              value={relType}
              onChange={(e) => setRelType(e.target.value as CapabilityRelationType)}
            >
              {Object.entries(RELATION_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <select
              className="w-full px-2 py-1.5 rounded border"
              style={{ borderColor: 'var(--color-border)' }}
              value={relTargetId}
              onChange={(e) => setRelTargetId(e.target.value)}
            >
              <option value="">选择目标能力…</option>
              {allCapabilities
                .filter((c) => c.id !== capability.id)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.version ?? ''}
                  </option>
                ))}
            </select>
            <button
              type="button"
              disabled={busy || !relTargetId}
              onClick={handleAddRel}
              className="w-full py-1.5 rounded font-medium text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--color-accent)' }}
            >
              添加血缘关系
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
