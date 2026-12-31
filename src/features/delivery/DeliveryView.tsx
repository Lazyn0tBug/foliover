import { useState } from 'react';
import { PackageCheck } from 'lucide-react';
import { listProjectSets } from '../../api/catalog.ts';
import {
  confirmOutcomeCollection,
  listDeliveryProjects,
  type DeliveryProjectRow,
} from '../../api/delivery.ts';
import { listProjectMaterials } from '../../api/materials.ts';
import { useConfirm } from '../../components/ConfirmDialog.tsx';
import { MaterialPickModal, type PickableMaterial } from '../../components/MaterialPickModal.tsx';
import { Notice } from '../../components/Notice.tsx';
import { formatDateTime } from '../../lib/api.ts';
import { errorMessage } from '../../lib/errors.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';

/**
 * 交付工作台：成果归集确认决定项目完成交付（已交付），与能力与成果目录彻底解耦。
 */
export function DeliveryView({ onNavigate }: { onNavigate: (route: string) => void }) {
  const [projectSetId, setProjectSetId] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'error'; msg: string } | null>(null);
  const [picking, setPicking] = useState<{
    project: DeliveryProjectRow;
    materials: PickableMaterial[];
  } | null>(null);

  const { confirm, confirmDialog } = useConfirm();
  const setsQuery = useLatestQuery((signal) => listProjectSets({ signal }), [], {
    initial: { projectSets: [] as Array<{ id: string; name: string }> },
    errorText: '加载项目集失败',
  });
  const query = useLatestQuery(
    (signal) => listDeliveryProjects({ projectSetId: projectSetId || undefined }, { signal }),
    [projectSetId, reloadKey],
    {
      initial: { canManage: false, projects: [] as DeliveryProjectRow[] },
      errorText: '加载交付列表失败',
    },
  );

  const openConfirmModal = async (project: DeliveryProjectRow) => {
    setBusy(true);
    setFeedback(null);
    try {
      const matRes = await listProjectMaterials(project.id);
      const materials: PickableMaterial[] = matRes.groups.flatMap((g) =>
        g.copies.map((c) => ({
          id: c.latest.id,
          title: c.latest.title,
          kindName: g.kindName,
          versionNo: c.latest.versionNo,
        })),
      );
      setPicking({ project, materials });
    } catch (err) {
      setFeedback({ tone: 'error', msg: errorMessage(err, '读取项目资料失败') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {confirmDialog}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold flex items-center gap-2">
            <PackageCheck className="w-5 h-5" style={{ color: 'var(--color-accent)' }} />
            交付管理
          </h1>
          <p className="text-xs mt-1" style={{ color: 'var(--color-text-secondary)' }}>
            完成成果归集确认即标志着项目交付完成（自动退出月报检查）；能力与成果在独立目录中按需登记，不阻塞交付。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('/capabilities')}
            className="px-3 py-1.5 rounded-lg border text-xs font-medium"
            style={{ borderColor: 'var(--color-border)' }}
          >
            前往能力目录
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/achievements')}
            className="px-3 py-1.5 rounded-lg border text-xs font-medium"
            style={{ borderColor: 'var(--color-border)' }}
          >
            前往成果目录
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <select
          className="px-3 py-1.5 rounded-lg border text-sm"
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
      </div>

      {query.error && <Notice tone="error">{query.error}</Notice>}
      {feedback && <Notice tone={feedback.tone}>{feedback.msg}</Notice>}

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
              <th className="p-3 font-medium">项目</th>
              <th className="p-3 font-medium">当前进展</th>
              <th className="p-3 font-medium">成果归集确认</th>
              <th className="p-3 font-medium">已入库能力 / 成果</th>
              {query.data.canManage && <th className="p-3 font-medium text-right">操作</th>}
            </tr>
          </thead>
          <tbody>
            {query.data.projects.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="p-8 text-center"
                  style={{ color: 'var(--color-text-tertiary)' }}
                >
                  暂无项目
                </td>
              </tr>
            ) : (
              query.data.projects.map((p) => (
                <tr
                  key={p.id}
                  className="border-b last:border-b-0"
                  style={{ borderColor: 'var(--color-border)' }}
                >
                  <td className="p-3">
                    <button
                      type="button"
                      onClick={() => onNavigate(`/projects/${p.id}`)}
                      className="font-medium hover:underline text-left"
                      style={{ color: 'var(--color-accent)' }}
                    >
                      {p.name}
                    </button>
                    <div className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
                      {p.projectCode}
                      {p.projectSetName ? ` · ${p.projectSetName}` : ''}
                    </div>
                  </td>
                  <td className="p-3">
                    <span
                      className="px-2 py-0.5 rounded font-medium"
                      style={{
                        backgroundColor:
                          p.progress.outcome === 'DELIVERED'
                            ? 'var(--color-success-bg)'
                            : 'var(--color-surface-alt)',
                        color:
                          p.progress.outcome === 'DELIVERED'
                            ? 'var(--color-success)'
                            : 'var(--color-text)',
                      }}
                    >
                      {p.progress.label}
                    </span>
                  </td>
                  <td className="p-3">
                    {p.outcomeCollectionConfirmation ? (
                      <div style={{ color: 'var(--color-success)' }}>
                        已确认（{formatDateTime(p.outcomeCollectionConfirmation.registeredAt)}）
                      </div>
                    ) : (
                      <span style={{ color: 'var(--color-text-tertiary)' }}>待确认</span>
                    )}
                  </td>
                  <td className="p-3" style={{ color: 'var(--color-text-secondary)' }}>
                    能力 {p.capabilityCount} 项 · 成果 {p.achievementCount} 项
                  </td>
                  {query.data.canManage && (
                    <td className="p-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onNavigate(`/projects/${p.id}/materials`)}
                        className="px-2.5 py-1 rounded border"
                        style={{ borderColor: 'var(--color-border)' }}
                      >
                        交付材料
                      </button>
                      {!p.outcomeCollectionConfirmation && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openConfirmModal(p)}
                          className="px-2.5 py-1 rounded font-medium text-white disabled:opacity-50"
                          style={{ backgroundColor: 'var(--color-accent)' }}
                        >
                          确认成果归集
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {picking && (
        <MaterialPickModal
          title={`确认成果归集：${picking.project.name}`}
          description="可选取本项目的交付材料与月报作为归集依据（材料不齐不拦截）。确认后该项目状态即更新为「已交付」。"
          materials={picking.materials}
          textLabel="归集说明（选填）"
          confirmText="确认归集并交付"
          onClose={() => setPicking(null)}
          onConfirm={async ({ materialIds, text }) => {
            const target = picking.project;
            const ok = await confirm({
              title: '确认完成成果归集并交付',
              message: `确认后项目「${target.name}」将进入「已交付」终态并退出月报检查范围。是否继续？`,
              confirmLabel: '确认交付',
            });
            if (!ok) return;
            await confirmOutcomeCollection(target.id, {
              materialIds,
              note: text || null,
            });
            setPicking(null);
            setFeedback({ tone: 'info', msg: `项目「${target.name}」已确认交付` });
            setReloadKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
}
