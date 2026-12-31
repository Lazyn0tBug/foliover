import { useState } from 'react';
import type { CheckRecord, OutcomeEntry } from '../../../packages/domain/src/check/types.ts';
import type { CheckDetailProject, EffectiveCheckKind } from '../../api/checks.ts';
import { formatDateTime } from '../../lib/api.ts';

export function CheckRecordRow({
  kind,
  project,
  record,
  evalItems,
  canManage,
  busy,
  onSave,
  onConfirmProject,
  onNavigate,
}: {
  kind: EffectiveCheckKind;
  project: CheckDetailProject;
  record: CheckRecord;
  evalItems: Array<{ id: string; code: string; name: string; options: string[] }>;
  canManage: boolean;
  busy: boolean;
  onSave: (patch: {
    results?: Record<string, string>;
    outcomeEntries?: OutcomeEntry[];
    note?: string | null;
    markUnsubmitted?: boolean;
  }) => void;
  onConfirmProject: () => void;
  onNavigate: (route: string) => void;
}) {
  const [results, setResults] = useState<Record<string, string>>(record.results);
  const [entries, setEntries] = useState<OutcomeEntry[]>(
    record.outcomeEntries.length > 0
      ? record.outcomeEntries
      : [{ category: '', agreedCount: 1, completedCount: 0, note: '' }],
  );

  return (
    <tr className="border-b last:border-b-0" style={{ borderColor: 'var(--color-border)' }}>
      <td className="p-3 align-top">
        <button
          type="button"
          onClick={() => onNavigate(`/projects/${project.id}`)}
          className="font-medium hover:underline text-left"
          style={{ color: 'var(--color-accent)' }}
        >
          {project.name}
        </button>
        <div className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
          {project.projectCode} · {project.progress.label}
        </div>
      </td>

      {kind === 'OUTCOME' ? (
        <td className="p-3 align-top space-y-2">
          {entries.map((entry, idx) => (
            <div key={idx} className="flex flex-wrap items-center gap-1.5">
              <input
                disabled={!canManage}
                className="px-2 py-1 rounded border w-28"
                style={{ borderColor: 'var(--color-border)' }}
                placeholder="成果类别（如专利）"
                value={entry.category}
                onChange={(e) => {
                  const next = [...entries];
                  next[idx] = { ...entry, category: e.target.value };
                  setEntries(next);
                }}
              />
              <span>约定</span>
              <input
                type="number"
                min={0}
                disabled={!canManage}
                className="px-2 py-1 rounded border w-16"
                style={{ borderColor: 'var(--color-border)' }}
                value={entry.agreedCount}
                onChange={(e) => {
                  const next = [...entries];
                  next[idx] = { ...entry, agreedCount: Number(e.target.value) };
                  setEntries(next);
                }}
              />
              <span>完成</span>
              <input
                type="number"
                min={0}
                disabled={!canManage}
                className="px-2 py-1 rounded border w-16"
                style={{ borderColor: 'var(--color-border)' }}
                value={entry.completedCount}
                onChange={(e) => {
                  const next = [...entries];
                  next[idx] = { ...entry, completedCount: Number(e.target.value) };
                  setEntries(next);
                }}
              />
              {canManage && entries.length > 1 && (
                <button
                  type="button"
                  onClick={() => setEntries(entries.filter((_, i) => i !== idx))}
                  className="text-xs underline"
                  style={{ color: 'var(--color-danger)' }}
                >
                  删
                </button>
              )}
            </div>
          ))}
          {canManage && (
            <button
              type="button"
              onClick={() =>
                setEntries([
                  ...entries,
                  { category: '', agreedCount: 1, completedCount: 0, note: '' },
                ])
              }
              className="text-xs underline"
              style={{ color: 'var(--color-accent)' }}
            >
              + 添加成果项
            </button>
          )}
        </td>
      ) : (
        evalItems.map((e) => (
          <td key={e.id} className="p-3 align-top">
            {canManage ? (
              <select
                className="px-2 py-1 rounded border"
                style={{
                  backgroundColor: 'var(--color-surface)',
                  borderColor: 'var(--color-border)',
                }}
                value={results[e.code] ?? ''}
                onChange={(ev) => setResults({ ...results, [e.code]: ev.target.value })}
              >
                <option value="">未评</option>
                {e.options.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            ) : (
              <span>{record.results[e.code] ?? '未评'}</span>
            )}
          </td>
        ))
      )}

      <td className="p-3 align-top space-y-1">
        <div>{record.status === 'EVALUATED' ? '已评价' : '待评价'}</div>
        {kind === 'ACCEPTANCE_TEST' && (
          <div
            style={{
              color:
                project.acceptanceTestResult === 'PASSED'
                  ? 'var(--color-success)'
                  : 'var(--color-warning)',
            }}
          >
            {project.acceptanceTestResult === 'PASSED' ? '最新轮全部通过' : '尚未全部通过'}
          </div>
        )}
        {project.confirmation && (
          <div style={{ color: 'var(--color-success)' }}>
            已确认（{formatDateTime(project.confirmation.registeredAt)}）
          </div>
        )}
      </td>

      {canManage && (
        <td className="p-3 align-top text-right space-x-2 whitespace-nowrap">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              onSave(
                kind === 'OUTCOME'
                  ? { outcomeEntries: entries.filter((e) => e.category.trim()) }
                  : { results },
              )
            }
            className="px-2.5 py-1 rounded border font-medium"
            style={{ borderColor: 'var(--color-border)' }}
          >
            保存
          </button>
          {kind === 'MONTHLY' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onSave({ markUnsubmitted: true })}
              className="px-2.5 py-1 rounded border"
              style={{ borderColor: 'var(--color-border)', color: 'var(--color-warning)' }}
            >
              未提交
            </button>
          )}
          {(kind === 'OUTCOME' ||
            (kind === 'ACCEPTANCE_TEST' && project.acceptanceTestResult === 'PASSED')) && (
            <button
              type="button"
              disabled={busy}
              onClick={onConfirmProject}
              className="px-2.5 py-1 rounded font-medium text-white"
              style={{ backgroundColor: 'var(--color-accent)' }}
            >
              {project.confirmation ? '更新确认' : '确认'}
            </button>
          )}
        </td>
      )}
    </tr>
  );
}

export function IncomeAuditTable({
  projects,
  canManage,
  busy,
  onPickConfirm,
  onNavigate,
}: {
  projects: CheckDetailProject[];
  canManage: boolean;
  busy: boolean;
  onPickConfirm: (project: CheckDetailProject, result: 'MET' | 'NOT_MET') => void;
  onNavigate: (route: string) => void;
}) {
  return (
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
            <th className="p-3 font-medium">稽核结论</th>
            <th className="p-3 font-medium">依据资料与说明</th>
            {canManage && <th className="p-3 font-medium text-right">登记 / 更正</th>}
          </tr>
        </thead>
        <tbody>
          {projects.map((p) => (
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
                  {p.projectCode} · {p.progress.label}
                </div>
              </td>
              <td className="p-3">
                {p.confirmation ? (
                  <span
                    className="px-2 py-0.5 rounded font-medium"
                    style={{
                      backgroundColor:
                        p.confirmation.result === 'MET'
                          ? 'var(--color-success-bg)'
                          : 'var(--color-danger-bg)',
                      color:
                        p.confirmation.result === 'MET'
                          ? 'var(--color-success)'
                          : 'var(--color-danger)',
                    }}
                  >
                    {p.confirmation.result === 'MET' ? '达到约定' : '未达到约定'}
                  </span>
                ) : (
                  <span style={{ color: 'var(--color-text-tertiary)' }}>未登记</span>
                )}
              </td>
              <td className="p-3" style={{ color: 'var(--color-text-secondary)' }}>
                {p.confirmation ? (
                  <div className="space-y-0.5">
                    <div>登记时间：{formatDateTime(p.confirmation.registeredAt)}</div>
                    {p.confirmation.materials.length > 0 && (
                      <div>资料：{p.confirmation.materials.map((m) => m.title).join('、')}</div>
                    )}
                    {p.confirmation.note && <div>说明：{p.confirmation.note}</div>}
                  </div>
                ) : (
                  '—'
                )}
              </td>
              {canManage && (
                <td className="p-3 text-right space-x-2 whitespace-nowrap">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onPickConfirm(p, 'MET')}
                    className="px-2.5 py-1 rounded font-medium text-white"
                    style={{ backgroundColor: 'var(--color-success)' }}
                  >
                    达到约定
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onPickConfirm(p, 'NOT_MET')}
                    className="px-2.5 py-1 rounded font-medium text-white"
                    style={{ backgroundColor: 'var(--color-danger)' }}
                  >
                    未达到约定
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
