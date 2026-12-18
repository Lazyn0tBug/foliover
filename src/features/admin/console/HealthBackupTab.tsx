import { useEffect, useRef, useState } from 'react';
import { Activity, DatabaseBackup } from 'lucide-react';
import * as admin from '../../../api/admin.ts';
import { findJobToResume, markJobSeen, waitForJob, type LongJob } from '../../../api/jobs.ts';
import { formatDateTime } from '../../../lib/api.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { Notice } from '../../../components/Notice.tsx';

/** 手动备份任务的对象：整个数据库（与服务端 startBackupJob 一致）。 */
const BACKUP_TARGET = 'DATABASE';

/**
 * 运行健康与手动备份。备份以长任务在服务端执行，页面轮询结果；
 * 备份中离开或刷新页面，回来时接着等；离开期间完成或失败的，回来补一次结果。
 */
export function HealthBackupTab() {
  const [health, setHealth] = useState<admin.SystemHealth | null>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const pollRef = useRef<AbortController | null>(null);

  const loadHealth = async () => {
    setHealth(await admin.getSystemHealth());
  };

  /** 跟进备份任务直到结束，给出结果或失败原因。 */
  const follow = async (job: LongJob) => {
    pollRef.current?.abort();
    const controller = new AbortController();
    pollRef.current = controller;
    setBackingUp(true);
    setBackupMsg('正在执行数据库冷备份...');
    try {
      const res = await waitForJob<admin.BackupResult>(job, {
        signal: controller.signal,
        onConnectionChange: (lost) =>
          setBackupMsg(lost ? '连接中断，正在重试...' : '正在执行数据库冷备份...'),
      });
      markJobSeen(job.id);
      setBackupMsg(`备份完成：${res.backupFile}（${formatDateTime(res.createdAt)}）`);
      await loadHealth();
    } catch (err) {
      if (controller.signal.aborted) return;
      markJobSeen(job.id);
      setBackupMsg(`备份失败：${errorMessage(err, '未知错误')}`);
    } finally {
      if (pollRef.current === controller) {
        pollRef.current = null;
        setBackingUp(false);
      }
    }
  };

  useEffect(() => {
    void loadHealth();
    // 找回自己最近一次手动备份：还在执行的接着等，离开期间结束且没看过的补一次结果
    findJobToResume('SYSTEM_BACKUP', BACKUP_TARGET)
      .then((job) => (job ? follow(job) : undefined))
      .catch(() => undefined);
    return () => {
      pollRef.current?.abort();
      pollRef.current = null;
    };
  }, []);

  const triggerBackup = async () => {
    setBackingUp(true);
    setBackupMsg('正在执行数据库冷备份...');
    try {
      const { job } = await admin.startBackup();
      await follow(job);
    } catch (err) {
      setBackupMsg(`备份失败：${errorMessage(err, '未知错误')}`);
      setBackingUp(false);
    }
  };

  if (!health) {
    return <div className="p-8 text-xs text-slate-400">正在采集运行健康探针...</div>;
  }

  return (
    <div className="space-y-6">
      {backupMsg && <Notice tone="info">{backupMsg}</Notice>}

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
            {(health.modelEndpoints ?? []).filter((m) => m.isActive).length} /{' '}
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
