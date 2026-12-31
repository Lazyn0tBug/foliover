import { useState } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import type { CheckRecord, OutcomeEntry } from '../../../packages/domain/src/check/types.ts';
import {
  confirmMonthlyRound,
  confirmProjectCheck,
  getCheckDetail,
  openCheckRound,
  recordCheckResult,
  uploadRoundBulletin,
  type CheckDetailResponse,
  type CheckDetailRound,
} from '../../api/checks.ts';
import { listProjectMaterials } from '../../api/materials.ts';
import { DownloadButton } from '../../components/DownloadButton.tsx';
import { MaterialPickModal, type PickableMaterial } from '../../components/MaterialPickModal.tsx';
import { Notice } from '../../components/Notice.tsx';
import { useConfirm } from '../../components/ConfirmDialog.tsx';
import { formatDateTime } from '../../lib/api.ts';
import { errorMessage } from '../../lib/errors.ts';
import { useLatestQuery } from '../../lib/latest-query.ts';
import { CheckRecordRow, IncomeAuditTable } from './CheckRecordTable.tsx';
import { EvaluationItemsPanel } from './EvaluationItemsPanel.tsx';

function defaultMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function CheckDetailView({
  taskId,
  onNavigate,
}: {
  taskId: string;
  onNavigate: (route: string) => void;
}) {
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedRoundId, setSelectedRoundId] = useState<string | null>(null);
  const [monthInput, setMonthInput] = useState(defaultMonth());
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; msg: string } | null>(null);
  const [showEvalConfig, setShowEvalConfig] = useState(false);
  const [pickingFor, setPickingFor] = useState<{
    projectId: string;
    result?: string;
    supersedesId?: string | null;
    materials: PickableMaterial[];
  } | null>(null);

  const { confirm, confirmDialog } = useConfirm();
  const query = useLatestQuery<CheckDetailResponse | null>(
    (signal) => getCheckDetail(taskId, { signal }),
    [taskId, reloadKey],
    { initial: null, errorText: '加载检查详情失败' },
  );
  const reload = () => setReloadKey((k) => k + 1);

  if (query.loading && !query.data) {
    return (
      <div className="py-12 text-center text-sm" style={{ color: 'var(--color-text-tertiary)' }}>
        正在加载检查详情…
      </div>
    );
  }
  if (query.error || !query.data) {
    return <Notice tone="error">{query.error ?? '未找到检查任务'}</Notice>;
  }

  const data = query.data;
  const kind = data.task.effectiveKind;
  const activeEvalItems = data.evaluationItems.filter((e) => e.isActive);
  const currentRound: CheckDetailRound | null =
    data.rounds.find((r) => r.id === selectedRoundId) ?? data.rounds.at(-1) ?? null;
  const projectById = new Map(data.projects.map((p) => [p.id, p]));

  const openMaterialPicker = async (opts: {
    projectId: string;
    result?: string;
    supersedesId?: string | null;
  }) => {
    setBusy(true);
    setFeedback(null);
    try {
      const matRes = await listProjectMaterials(opts.projectId);
      const materials: PickableMaterial[] = matRes.groups.flatMap((g) =>
        g.copies.map((c) => ({
          id: c.latest.id,
          title: c.latest.title,
          kindName: g.kindName,
          versionNo: c.latest.versionNo,
        })),
      );
      setPickingFor({ ...opts, materials });
    } catch (err) {
      setFeedback({ kind: 'error', msg: errorMessage(err, '读取项目资料失败') });
    } finally {
      setBusy(false);
    }
  };

  const handleOpenRound = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await openCheckRound(taskId, {
        month: kind === 'MONTHLY' ? monthInput : null,
      });
      setSelectedRoundId(res.roundId);
      setFeedback({
        kind: 'success',
        msg:
          kind === 'MONTHLY'
            ? `已开启 ${res.month} 月报检查（纳入 ${res.projectCount} 个项目）`
            : `已开启第 ${res.seq} 轮（纳入 ${res.projectCount} 个项目）`,
      });
      reload();
    } catch (err) {
      setFeedback({ kind: 'error', msg: errorMessage(err, '开启轮次失败') });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRecord = async (
    record: CheckRecord,
    patch: {
      results?: Record<string, string>;
      outcomeEntries?: OutcomeEntry[];
      note?: string | null;
      markUnsubmitted?: boolean;
    },
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      await recordCheckResult(record.id, patch);
      setFeedback({ kind: 'success', msg: '检查结果已保存' });
      reload();
    } catch (err) {
      setFeedback({ kind: 'error', msg: errorMessage(err, '保存失败') });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmMonthly = async (round: CheckDetailRound) => {
    const ok = await confirm({
      title: round.confirmation ? `更正 ${round.month} 月报确认` : `确认 ${round.month} 月报通报`,
      message: '确认后将向本轮涉及项目的成员发送站内通知。是否继续？',
      confirmLabel: round.confirmation ? '确认更正' : '确认发布',
    });
    if (!ok) return;
    setBusy(true);
    setFeedback(null);
    try {
      await confirmMonthlyRound(round.id, {
        supersedesId: round.confirmation?.id ?? null,
      });
      setFeedback({ kind: 'success', msg: `${round.month} 月报检查已确认` });
      reload();
    } catch (err) {
      setFeedback({ kind: 'error', msg: errorMessage(err, '确认失败') });
    } finally {
      setBusy(false);
    }
  };

  const handleUploadBulletin = async (roundId: string, file: File) => {
    setBusy(true);
    setFeedback(null);
    try {
      const form = new FormData();
      form.set('file', file);
      await uploadRoundBulletin(roundId, form);
      setFeedback({ kind: 'success', msg: `已上传通报文件「${file.name}」` });
      reload();
    } catch (err) {
      setFeedback({ kind: 'error', msg: errorMessage(err, '上传通报失败') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {confirmDialog}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('/checks')}
            className="p-1.5 rounded-lg border"
            style={{ borderColor: 'var(--color-border)' }}
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h1 className="text-xl font-semibold">{data.task.name}</h1>
            <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
              项目集：{data.projectSet.name}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(kind === 'MONTHLY' || kind === 'ACCEPTANCE_TEST') && (
            <button
              type="button"
              onClick={() => setShowEvalConfig((v) => !v)}
              className="px-3 py-1.5 rounded-lg border text-xs font-medium"
              style={{ borderColor: 'var(--color-border)' }}
            >
              {showEvalConfig ? '收起评价项配置' : '评价项配置'}
            </button>
          )}

          {data.canManage && kind !== 'INCOME_AUDIT' && (
            <div className="flex items-center gap-2">
              {kind === 'MONTHLY' && (
                <input
                  type="month"
                  value={monthInput}
                  onChange={(e) => setMonthInput(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border text-xs"
                  style={{ borderColor: 'var(--color-border)' }}
                />
              )}
              <button
                type="button"
                disabled={busy}
                onClick={handleOpenRound}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-white disabled:opacity-50"
                style={{ backgroundColor: 'var(--color-accent)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                {kind === 'MONTHLY'
                  ? '开启本月月报'
                  : kind === 'ACCEPTANCE_TEST'
                    ? data.rounds.length === 0
                      ? '开启首测'
                      : '开启复测轮次'
                    : '开启成果核对'}
              </button>
            </div>
          )}
        </div>
      </div>

      {feedback && (
        <Notice tone={feedback.kind === 'error' ? 'error' : 'info'}>{feedback.msg}</Notice>
      )}

      {showEvalConfig && (
        <EvaluationItemsPanel
          taskId={taskId}
          items={data.evaluationItems}
          canManage={data.canManage}
          onChanged={reload}
        />
      )}

      {kind === 'INCOME_AUDIT' ? (
        <IncomeAuditTable
          projects={data.projects}
          canManage={data.canManage}
          busy={busy}
          onPickConfirm={(project, result) =>
            openMaterialPicker({
              projectId: project.id,
              result,
              supersedesId: project.confirmation?.id ?? null,
            })
          }
          onNavigate={onNavigate}
        />
      ) : (
        <>
          {data.rounds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {data.rounds.map((r) => {
                const active = currentRound?.id === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedRoundId(r.id)}
                    className="px-3 py-1.5 rounded-lg border text-xs font-medium"
                    style={{
                      backgroundColor: active ? 'var(--color-accent)' : 'var(--color-surface)',
                      color: active ? '#fff' : 'var(--color-text)',
                      borderColor: active ? 'var(--color-accent)' : 'var(--color-border)',
                    }}
                  >
                    {kind === 'MONTHLY' ? `${r.month} 月报` : `第 ${r.seq} 轮`}
                    {r.status === 'CONFIRMED' ? ' · 已确认' : ''}
                  </button>
                );
              })}
            </div>
          )}

          {!currentRound ? (
            <div
              className="rounded-xl border p-8 text-center text-sm"
              style={{
                backgroundColor: 'var(--color-surface)',
                borderColor: 'var(--color-border)',
                color: 'var(--color-text-tertiary)',
              }}
            >
              尚未开启检查轮次。点击右上角按钮开启首轮。
            </div>
          ) : (
            <div className="space-y-4">
              {kind === 'MONTHLY' && (
                <div
                  className="rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3"
                  style={{
                    backgroundColor: 'var(--color-surface)',
                    borderColor: 'var(--color-border)',
                  }}
                >
                  <div className="space-y-1 text-xs">
                    <div className="font-semibold text-sm">
                      {currentRound.month} 月报通报
                      {currentRound.confirmation && (
                        <span
                          className="ml-2 text-xs font-normal"
                          style={{ color: 'var(--color-success)' }}
                        >
                          已于 {formatDateTime(currentRound.confirmation.registeredAt)} 确认
                        </span>
                      )}
                    </div>
                    {currentRound.bulletinFile ? (
                      <div className="flex items-center gap-2">
                        <span>通报附件：{currentRound.bulletinFile.fileName}</span>
                        <DownloadButton
                          path={`/check-rounds/${currentRound.id}/bulletin/file`}
                          fallbackName={currentRound.bulletinFile.fileName}
                        >
                          下载
                        </DownloadButton>
                      </div>
                    ) : (
                      <div style={{ color: 'var(--color-text-tertiary)' }}>
                        暂未上传月报通报附件
                      </div>
                    )}
                  </div>

                  {data.canManage && (
                    <div className="flex flex-wrap items-center gap-2">
                      <label
                        className="px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer"
                        style={{ borderColor: 'var(--color-border)' }}
                      >
                        上传通报附件
                        <input
                          type="file"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleUploadBulletin(currentRound.id, f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleConfirmMonthly(currentRound)}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium text-white disabled:opacity-50"
                        style={{ backgroundColor: 'var(--color-accent)' }}
                      >
                        {currentRound.confirmation ? '更正确认' : '确认本月月报'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div
                className="rounded-xl border overflow-x-auto"
                style={{
                  backgroundColor: 'var(--color-surface)',
                  borderColor: 'var(--color-border)',
                }}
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
                      {kind === 'OUTCOME' ? (
                        <th className="p-3 font-medium">约定成果核对（类别 / 约定数 / 完成数）</th>
                      ) : (
                        activeEvalItems.map((e) => (
                          <th key={e.id} className="p-3 font-medium">
                            {e.name}
                          </th>
                        ))
                      )}
                      <th className="p-3 font-medium">状态 / 确认</th>
                      {data.canManage && <th className="p-3 font-medium text-right">操作</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {currentRound.records.length === 0 ? (
                      <tr>
                        <td
                          colSpan={10}
                          className="p-6 text-center"
                          style={{ color: 'var(--color-text-tertiary)' }}
                        >
                          本轮暂无纳入项目
                        </td>
                      </tr>
                    ) : (
                      currentRound.records.map((rec) => {
                        const proj = projectById.get(rec.projectId);
                        if (!proj) return null;
                        return (
                          <CheckRecordRow
                            key={rec.id}
                            kind={kind}
                            project={proj}
                            record={rec}
                            evalItems={activeEvalItems}
                            canManage={
                              data.canManage &&
                              !(kind === 'MONTHLY' && currentRound.status === 'CONFIRMED')
                            }
                            busy={busy}
                            onSave={(patch) => handleSaveRecord(rec, patch)}
                            onConfirmProject={() =>
                              openMaterialPicker({
                                projectId: proj.id,
                                supersedesId: proj.confirmation?.id ?? null,
                              })
                            }
                            onNavigate={onNavigate}
                          />
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {pickingFor && (
        <MaterialPickModal
          title={
            kind === 'INCOME_AUDIT'
              ? `登记收入稽核（${pickingFor.result === 'MET' ? '达到约定' : '未达到约定'}）`
              : kind === 'ACCEPTANCE_TEST'
                ? '登记初验测试确认'
                : '登记成果检查确认'
          }
          description="可选取本项目的相关依据资料（如测试报告、成果证明、稽核结果），并填写说明。"
          materials={pickingFor.materials}
          textLabel="说明（选填）"
          confirmText="确认登记"
          onClose={() => setPickingFor(null)}
          onConfirm={async ({ materialIds, text }) => {
            const target = pickingFor;
            if (kind === 'ACCEPTANCE_TEST' && !target.supersedesId) {
              const ok = await confirm({
                title: '确认初验测试全部通过',
                message: '登记初验测试确认后，与初验评审确认共同推进项目进入终验环节。是否继续？',
                confirmLabel: '确认登记',
              });
              if (!ok) return;
            }
            await confirmProjectCheck(taskId, target.projectId, {
              result: target.result,
              materialIds,
              note: text || null,
              supersedesId: target.supersedesId,
            });
            setPickingFor(null);
            setFeedback({ kind: 'success', msg: '已登记确认结果' });
            reload();
          }}
        />
      )}
    </div>
  );
}
