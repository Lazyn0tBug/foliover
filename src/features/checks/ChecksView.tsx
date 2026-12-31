import { useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { listChecks, type CheckListItem, type EffectiveCheckKind } from '../../api/checks.ts';
import { listProjectSets } from '../../api/catalog.ts';
import { Notice } from '../../components/Notice.tsx';
import { useLatestQuery } from '../../lib/latest-query.ts';

const KIND_LABELS: Record<EffectiveCheckKind, string> = {
  MONTHLY: '月报检查',
  ACCEPTANCE_TEST: '初验测试',
  OUTCOME: '成果检查',
  INCOME_AUDIT: '收入稽核',
};

export function ChecksView({ onNavigate }: { onNavigate: (route: string) => void }) {
  const [projectSetId, setProjectSetId] = useState('');
  const [checkKind, setCheckKind] = useState('');

  const setsQuery = useLatestQuery((signal) => listProjectSets({ signal }), [], {
    initial: { projectSets: [] as Array<{ id: string; name: string }> },
    errorText: '加载项目集失败',
  });
  const checksQuery = useLatestQuery(
    (signal) =>
      listChecks(
        {
          projectSetId: projectSetId || undefined,
          checkKind: checkKind || undefined,
        },
        { signal },
      ),
    [projectSetId, checkKind],
    { initial: { checks: [] as CheckListItem[] }, errorText: '加载检查任务失败' },
  );

  const checks: CheckListItem[] = checksQuery.data.checks;
  const sets = setsQuery.data.projectSets;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">检查与稽核</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--color-text-secondary)' }}>
            管理各项目集的月报检查、初验测试、成果检查与收入稽核；检查在线下开展，系统负责记录与确认。
          </p>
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
          {sets.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <select
          className="px-3 py-1.5 rounded-lg border text-sm"
          style={{ backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)' }}
          value={checkKind}
          onChange={(e) => setCheckKind(e.target.value)}
        >
          <option value="">全部种类</option>
          <option value="MONTHLY">月报检查</option>
          <option value="ACCEPTANCE_TEST">初验测试</option>
          <option value="OUTCOME">成果检查</option>
          <option value="INCOME_AUDIT">收入稽核</option>
        </select>
      </div>

      {checksQuery.error && <Notice tone="error">{checksQuery.error}</Notice>}

      {checksQuery.loading && checks.length === 0 ? (
        <div className="py-12 text-center text-sm" style={{ color: 'var(--color-text-tertiary)' }}>
          正在加载检查任务…
        </div>
      ) : checks.length === 0 ? (
        <div
          className="rounded-xl border p-10 text-center text-sm"
          style={{
            backgroundColor: 'var(--color-surface)',
            borderColor: 'var(--color-border)',
            color: 'var(--color-text-tertiary)',
          }}
        >
          暂无符合条件的检查任务
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {checks.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(`/checks/${item.id}`)}
              className="text-left rounded-xl border p-4 transition-shadow hover:shadow-sm space-y-2.5"
              style={{
                backgroundColor: 'var(--color-surface)',
                borderColor: 'var(--color-border)',
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <ClipboardCheck
                    className="w-4 h-4 shrink-0"
                    style={{ color: 'var(--color-accent)' }}
                  />
                  <span className="font-semibold truncate">{item.name}</span>
                </div>
                <span
                  className="text-xs px-2 py-0.5 rounded shrink-0"
                  style={{
                    backgroundColor: 'var(--color-surface-alt)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  {KIND_LABELS[item.checkKind]}
                </span>
              </div>

              <div className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                项目集：{item.projectSetName}
              </div>

              <div
                className="flex items-center justify-between text-xs pt-2 border-t"
                style={{ borderColor: 'var(--color-border)', color: 'var(--color-text-tertiary)' }}
              >
                {item.checkKind === 'MONTHLY' ? (
                  <span>
                    已开展 {item.roundCount} 期
                    {item.latestMonth ? `（最新 ${item.latestMonth}）` : ''}
                  </span>
                ) : item.checkKind === 'INCOME_AUDIT' ? (
                  <span>
                    已登记 {item.completedProjects} / {item.totalProjects} 个项目
                  </span>
                ) : (
                  <span>
                    {item.roundCount} 轮 · 已确认 {item.completedProjects} / {item.totalProjects}
                  </span>
                )}
                <span style={{ color: 'var(--color-accent)' }}>进入处理 →</span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
