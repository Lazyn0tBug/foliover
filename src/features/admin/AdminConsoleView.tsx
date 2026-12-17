import { useState } from 'react';
import { RolesMatrixTab } from './console/RolesMatrixTab.tsx';
import { UsersAdminTab } from './console/UsersAdminTab.tsx';
import { ModelsTab } from './console/ModelsTab.tsx';
import { ConfigsDictsTab } from './console/ConfigsDictsTab.tsx';
import { AuditLogsTab } from './console/AuditLogsTab.tsx';
import { HealthBackupTab } from './console/HealthBackupTab.tsx';
import { useCurrentUser } from '../../app/session.tsx';
import { can, isScoreBlind } from '../../app/permissions.ts';

type ConsoleTab = 'users' | 'roles' | 'models' | 'configs' | 'audit' | 'health';

export function AdminConsoleView() {
  const currentUser = useCurrentUser();
  // 能管账号的就是系统管理台（全部标签页）；否则只是业务审计台。每个标签页另按各自的能力显示。
  const isSystemConsole = can(currentUser, 'USER_MANAGE');
  const [tab, setTab] = useState<ConsoleTab>(isSystemConsole ? 'users' : 'audit');

  const tabs: Array<{ id: ConsoleTab; label: string }> = isSystemConsole
    ? [
        { id: 'users', label: '人员与账号' },
        { id: 'roles', label: '角色与权限矩阵' },
        { id: 'models', label: '模型' },
        { id: 'configs', label: '系统参数与字典' },
        { id: 'audit', label: '全链路审计日志' },
        { id: 'health', label: '系统健康与备份' },
      ]
    : [
        { id: 'audit', label: '全链路审计日志' },
        { id: 'roles', label: '平台角色权限说明' },
      ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">
          {isSystemConsole ? '平台管理与安全运维台' : '全链路业务审计日志与权限台'}
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          {isSystemConsole
            ? '管理系统用户、角色权限边界、OpenAI 兼容内部模型端点（AES-256-GCM 加密）、全局参数字典、操作审计及备份健康状态。'
            : '查阅项目治理、评分模型、分支链表执行与撤回等关键业务审计留痕（仅追加不可篡改）。'}
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-1.5 inline-flex flex-wrap gap-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              tab === t.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'users' && can(currentUser, 'USER_MANAGE') && <UsersAdminTab />}
      {tab === 'roles' && can(currentUser, 'ROLE_VIEW') && <RolesMatrixTab />}
      {tab === 'models' && can(currentUser, 'MODEL_MANAGE') && <ModelsTab />}
      {tab === 'configs' && can(currentUser, 'SYSTEM_CONFIG') && <ConfigsDictsTab />}
      {tab === 'audit' && can(currentUser, 'AUDIT_VIEW') && (
        <AuditLogsTab scoreBlind={isScoreBlind(currentUser)} />
      )}
      {tab === 'health' && can(currentUser, 'SYSTEM_MONITOR') && <HealthBackupTab />}
    </div>
  );
}
