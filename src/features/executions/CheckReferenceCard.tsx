import { useEffect, useState } from 'react';
import { getProjectCheckSummary, type ProjectCheckSummaryResponse } from '../../api/checks.ts';
import { formatDateTime } from '../../lib/api.ts';

/**
 * 客观数据录入参考卡：在评审筹备期的客观数据录入旁展示本项目的初验测试、成果检查与收入稽核结果，
 * 供业务管理员对照录入客观项。
 */
export function CheckReferenceCard({ projectId }: { projectId: string }) {
  const [summary, setSummary] = useState<ProjectCheckSummaryResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    getProjectCheckSummary(projectId)
      .then((res) => {
        if (!cancelled) setSummary(res);
      })
      .catch(() => {
        if (!cancelled) setSummary(null);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  if (!summary) return null;
  const hasTest = Boolean(
    summary.initialTest &&
    (summary.initialTest.rounds.length > 0 || summary.initialTest.confirmation),
  );
  const hasOutcome = Boolean(
    summary.outcomeCheck &&
    (summary.outcomeCheck.entries.length > 0 || summary.outcomeCheck.confirmation),
  );
  const hasIncome = Boolean(summary.incomeAudit.confirmation);
  if (!hasTest && !hasOutcome && !hasIncome) return null;

  return (
    <div
      className="rounded-lg border p-3.5 space-y-2.5 text-xs"
      style={{ backgroundColor: 'var(--color-surface-alt)', borderColor: 'var(--color-border)' }}
    >
      <div className="font-semibold" style={{ color: 'var(--color-text)' }}>
        检查结果参考（客观数据依据）
      </div>

      {hasTest && summary.initialTest && (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{summary.initialTest.taskName}：</span>
            <span
              className="px-1.5 py-0.5 rounded font-medium"
              style={{
                backgroundColor:
                  summary.initialTest.currentResult === 'PASSED'
                    ? 'var(--color-success-bg)'
                    : 'var(--color-warning-bg)',
                color:
                  summary.initialTest.currentResult === 'PASSED'
                    ? 'var(--color-success)'
                    : 'var(--color-warning)',
              }}
            >
              {summary.initialTest.currentResult === 'PASSED' ? '当前全部通过' : '当前未全部通过'}
            </span>
            {summary.initialTest.confirmation && (
              <span style={{ color: 'var(--color-success)' }}>
                已确认（{formatDateTime(summary.initialTest.confirmation.registeredAt)}）
              </span>
            )}
          </div>
          {summary.initialTest.rounds.length > 0 && (
            <div style={{ color: 'var(--color-text-secondary)' }}>
              最新第 {summary.initialTest.rounds.at(-1)!.seq} 轮：
              {summary.initialTest.evaluationItems
                .map(
                  (e) =>
                    `${e.name}=${summary.initialTest!.rounds.at(-1)!.results[e.code] ?? '未评'}`,
                )
                .join('，')}
            </div>
          )}
        </div>
      )}

      {hasOutcome && summary.outcomeCheck && (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{summary.outcomeCheck.taskName}：</span>
            {summary.outcomeCheck.confirmation ? (
              <span style={{ color: 'var(--color-success)' }}>
                已确认（{formatDateTime(summary.outcomeCheck.confirmation.registeredAt)}）
              </span>
            ) : (
              <span style={{ color: 'var(--color-text-tertiary)' }}>未确认</span>
            )}
          </div>
          {summary.outcomeCheck.entries.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {summary.outcomeCheck.entries.map((e, idx) => (
                <span
                  key={idx}
                  className="px-2 py-0.5 rounded border"
                  style={{
                    backgroundColor: 'var(--color-surface)',
                    borderColor: 'var(--color-border)',
                  }}
                >
                  {e.category}：完成 {e.completedCount} / 约定 {e.agreedCount}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {hasIncome && summary.incomeAudit.confirmation && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">收入稽核：</span>
          <span
            className="px-1.5 py-0.5 rounded font-medium"
            style={{
              backgroundColor:
                summary.incomeAudit.confirmation.result === 'MET'
                  ? 'var(--color-success-bg)'
                  : 'var(--color-danger-bg)',
              color:
                summary.incomeAudit.confirmation.result === 'MET'
                  ? 'var(--color-success)'
                  : 'var(--color-danger)',
            }}
          >
            {summary.incomeAudit.confirmation.result === 'MET' ? '达到约定' : '未达到约定'}
          </span>
          {summary.incomeAudit.confirmation.note && (
            <span style={{ color: 'var(--color-text-secondary)' }}>
              {summary.incomeAudit.confirmation.note}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
