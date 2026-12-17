import { useEffect, useState } from 'react';
import { Activity, DatabaseBackup } from 'lucide-react';
import { apiFetch, formatDateTime } from '../../../lib/api.ts';
import { errorMessage } from '../../../lib/errors.ts';

export function HealthBackupTab() {
  const [health, setHealth] = useState<any | null>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [backingUp, setBackingUp] = useState(false);

  const loadHealth = async () => {
    const data = await apiFetch<any>('/admin/health');
    setHealth(data);
  };

  useEffect(() => {
    void loadHealth();
  }, []);

  const triggerBackup = async () => {
    setBackingUp(true);
    setBackupMsg('正在执行数据库冷备份...');
    try {
      const res = await apiFetch<{ backupFile: string; createdAt: string }>(
        '/admin/backups/trigger',
        {
          method: 'POST',
          body: JSON.stringify({}),
        },
      );
      setBackupMsg(`备份完成：${res.backupFile}（${formatDateTime(res.createdAt)}）`);
      await loadHealth();
    } catch (err) {
      setBackupMsg(`备份失败：${errorMessage(err, '未知错误')}`);
    } finally {
      setBackingUp(false);
    }
  };

  if (!health) {
    return <div className="p-8 text-xs text-slate-400">正在采集运行健康探针...</div>;
  }

  return (
    <div className="space-y-6">
      {backupMsg && (
        <div className="p-3 rounded-lg border border-blue-200 bg-blue-50 text-xs text-blue-800">
          {backupMsg}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">数据库探活</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-emerald-700 mt-1">
            {health.dbStatus} · {health.dbLatencyMs}ms
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">磁盘剩余空间</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {health.diskFreePct}%
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">已配置模型端点</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {(health.modelEndpoints ?? []).filter((m: any) => m.isActive).length} /{' '}
            {(health.modelEndpoints ?? []).length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">最近一次数据库备份</div>
          <div className="text-sm font-mono tabular-nums text-slate-900 mt-1">
            {formatDateTime(health.lastBackupAt)}
          </div>
        </div>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Activity className="w-5 h-5 text-blue-600" />
          <div>
            <div className="text-sm font-semibold text-slate-900">存储引擎与手工备份触发</div>
            <div className="text-xs text-slate-500 mt-0.5">{health.storageEngine}</div>
          </div>
        </div>
        <button
          type="button"
          disabled={backingUp}
          onClick={triggerBackup}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap disabled:opacity-50"
        >
          <DatabaseBackup className="w-3.5 h-3.5" />
          {backingUp ? '正在备份...' : '立即触发数据库备份'}
        </button>
      </section>
    </div>
  );
}
