import { useState } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { type AuditLogEntry, listAuditLogs } from '../../../api/admin.ts';
import { formatDateTime } from '../../../lib/api.ts';
import { useLatestQuery } from '../../../lib/latest-query.ts';
import { AUDIT_ACTION_LABELS } from '../../../lib/labels.ts';
import { Modal } from '../../../components/Modal.tsx';
import { Notice } from '../../../components/Notice.tsx';

/** scoreBlind：当前登录者受分数盲视隔离，服务端已把评分字段遮盖，这里给出提示 */
export function AuditLogsTab({ scoreBlind }: { scoreBlind: boolean }) {
  const [actionFilter, setActionFilter] = useState('');
  const [selectedLog, setSelectedLog] = useState<AuditLogEntry | null>(null);

  // 切换操作类型时只认最后一次请求
  const logList = useLatestQuery(
    async (signal) => {
      const data = await listAuditLogs({ pageSize: 50, action: actionFilter }, { signal });
      return data.items;
    },
    [actionFilter],
    { initial: [] as AuditLogEntry[], errorText: '加载审计日志失败' },
  );
  const { data: logs, reload: loadLogs } = logList;

  return (
    <div className="space-y-4">
      <div className="card p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3">
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="rounded border border-slate-300 px-3 py-1.5 bg-white"
          >
            <option value="">全部操作类型</option>
            {Object.entries(AUDIT_ACTION_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void loadLogs()}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            刷新
          </button>
        </div>
        {scoreBlind && (
          <div className="inline-flex items-center gap-1.5 text-amber-700">
            <ShieldAlert className="w-3.5 h-3.5" />
            三权分立保护：评审分值字段对系统管理员自动脱敏。
          </div>
        )}
      </div>

      {logList.error && <Notice>{logList.error}</Notice>}

      <section className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="table text-xs">
            <thead>
              <tr>
                <th className="px-4 py-3.5">时间</th>
                <th className="px-4 py-3.5">操作人</th>
                <th className="px-4 py-3.5">动作</th>
                <th className="px-4 py-3.5">目标对象</th>
                <th className="px-4 py-3.5">原因说明</th>
                <th className="px-5 py-3 text-right">变更快照</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3 font-mono tabular-nums text-slate-500">
                    {formatDateTime(l.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-slate-900">{l.actorName}</td>
                  <td className="px-4 py-3 font-medium text-slate-800">
                    {AUDIT_ACTION_LABELS[l.action] ?? l.action}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-600">
                    {l.targetType}:{l.targetId.slice(0, 12)}
                  </td>
                  <td className="px-4 py-3 text-slate-600 max-w-xs truncate">{l.reason || '—'}</td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelectedLog(l)}
                      className="px-2.5 py-1 rounded border border-slate-200 text-blue-700 hover:bg-blue-50 whitespace-nowrap"
                    >
                      查看 JSON
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {selectedLog && (
        <Modal
          title={
            <>
              审计快照 #{selectedLog.id} ·{' '}
              {AUDIT_ACTION_LABELS[selectedLog.action] ?? selectedLog.action}
            </>
          }
          size="xl"
          onClose={() => setSelectedLog(null)}
        >
          <div className="text-[11px] font-mono text-slate-500">traceId: {selectedLog.traceId}</div>
          <pre className="bg-slate-900 text-slate-100 rounded-lg p-4 text-xs font-mono overflow-x-auto max-h-96">
            {JSON.stringify(selectedLog.diffSnapshot, null, 2)}
          </pre>
        </Modal>
      )}
    </div>
  );
}
