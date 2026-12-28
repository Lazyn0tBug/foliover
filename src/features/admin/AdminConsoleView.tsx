import { useState } from 'react';
import { RolesMatrixTab } from './console/RolesMatrixTab.tsx';
import { UsersAdminTab } from './console/UsersAdminTab.tsx';
import { AdminAccountsTab } from './console/AdminAccountsTab.tsx';
import { ModelsTab } from './console/ModelsTab.tsx';
import { ConfigsDictsTab } from './console/ConfigsDictsTab.tsx';
import { AuditLogsTab } from './console/AuditLogsTab.tsx';
import { HealthBackupTab } from './console/HealthBackupTab.tsx';
import { useCurrentUser } from '../../app/session.tsx';
import { can, isScoreBlind } from '../../app/permissions.ts';
import { PageHeader } from '../../components/ui/page-header.tsx';
import { Tabs } from '../../components/ui/tabs.tsx';

type ConsoleTab = 'users' | 'adminAccounts' | 'roles' | 'models' | 'configs' | 'audit' | 'health';

export function AdminConsoleView() {
  const currentUser = useCurrentUser();
  // 能管账号的就是系统管理台（全部标签页）；否则只是业务审计台。每个标签页另按各自的能力显示。
  const isSystemConsole = can(currentUser, 'ACCOUNT_MANAGE');
  const [tab, setTab] = useState<ConsoleTab>(isSystemConsole ? 'users' : 'audit');

  const tabs: Array<{ id: ConsoleTab; label: string }> = isSystemConsole
    ? [
        { id: 'users', label: '人员账号' },
        { id: 'adminAccounts', label: '管理账号' },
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
    <div className="space-y-4">
      <PageHeader
        title={isSystemConsole ? '平台管理与安全运维台' : '全链路业务审计日志与权限台'}
        description={
          isSystemConsole
            ? '启用与停用人员账号、重置口令、授权业务管理员，维护管理账号、OpenAI 兼容内部模型端点（AES-256-GCM 加密）、全局参数字典、操作审计及备份健康状态。'
            : '查阅项目治理、评分模型、分支链表执行与撤回等关键业务审计留痕（仅追加不可篡改）。'
        }
      />

      <Tabs defaultValue={tab} onValueChange={(v) => setTab(v as ConsoleTab)}>
        <div
          className="inline-flex h-9 items-center justify-start gap-1 rounded-lg p-1"
          style={{ backgroundColor: 'var(--color-surface-alt)' }}
        >
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`whitespace-nowrap rounded-md px-3 py-1 text-sm font-medium transition-colors ${
                tab === t.id ? '' : ''
              }`}
              style={
                tab === t.id
                  ? {
                      backgroundColor: 'var(--color-surface)',
                      color: 'var(--color-text)',
                      boxShadow: '0 1px 2px okl(0.2 0.02 260 / 0.06)',
                    }
                  : { color: 'var(--color-text-secondary)' }
              }
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'users' && <UsersAdminTab />}
        {tab === 'adminAccounts' && <AdminAccountsTab />}
        {tab === 'roles' && <RolesMatrixTab />}
        {tab === 'models' && <ModelsTab />}
        {tab === 'configs' && <ConfigsDictsTab />}
        {tab === 'audit' && <AuditLogsTab scoreBlind={isScoreBlind(currentUser)} />}
        {tab === 'health' && <HealthBackupTab />}
      </Tabs>
    </div>
  );
}
