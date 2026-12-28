import { useState } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import * as account from '../../api/account.ts';
import type { CurrentUser } from '../../app/permissions.ts';
import { setMemorySessionToken } from '../../lib/api.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Notice } from '../../components/Notice.tsx';
import { PASSWORD_MIN_LENGTH } from '../../../packages/domain/src/common/password.ts';

interface LoginViewProps {
  onSuccess: (payload: { user: CurrentUser; mustChangePwd: boolean }) => void;
  /** 因登录失效回到登录页时的说明 */
  notice?: string | null;
  /** 登录失效前的账号：预填账号、密码留空 */
  presetUsername?: string | null;
}

const DEMO_ACCOUNTS = [
  { username: 'pmo', label: '业务管理员 (PMO)', role: '配置流程/模板 · 发起评审 · 出分与撤回' },
  { username: 'zhang_arch', label: '金融专家 (张志远)', role: '可评审非金融行业项目' },
  { username: 'li_sec', label: '能源专家 (李雪梅)', role: '当前有设计评审待打分' },
  { username: 'chen_dev', label: '项目负责人 (陈晨)', role: '查看项目节点 · 上传材料' },
  { username: 'zhou_lead', label: '领导 (周卫东)', role: '观测全部项目与结果看板 · 只看不改' },
  { username: 'admin', label: '系统管理员', role: '用户/字典/模型配置/健康探针' },
];

export function LoginView({ onSuccess, notice, presetUsername }: LoginViewProps) {
  // 演示账号与默认口令的预填按约定留到版本发布时再改（审查 S1）；登录失效时预填原账号、密码留空
  const [username, setUsername] = useState(presetUsername ?? 'pmo');
  const [password, setPassword] = useState(presetUsername ? '' : 'Foliover@2026');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await account.login({ username, password });
      setMemorySessionToken(data.sessionToken);
      onSuccess({ user: data.user, mustChangePwd: data.mustChangePwd });
    } catch (err) {
      setError(errorMessage(err, '登录失败'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Left Context Panel */}
        <div className="md:col-span-2 bg-slate-900 text-slate-100 p-8 flex flex-col justify-between space-y-8">
          <div className="space-y-4">
            <div className="text-xl font-bold tracking-tight text-white">foliover</div>
            <h1 className="text-lg font-semibold leading-snug text-slate-100 text-balance">
              企业研发项目全生命周期治理与评审平台
            </h1>
            <p className="text-xs text-slate-400 leading-relaxed">
              面向内网私有化环境构建，实现项目流程推进与评审模板解耦、专家按回避规则独立打分、可配置满分截断及全链路审计留痕。
            </p>
          </div>

          <div className="space-y-2 border-t border-slate-800 pt-6">
            <div className="text-xs font-medium text-slate-300">
              预置体验账号（默认口令 Foliover@2026）
            </div>
            <div className="space-y-1.5">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.username}
                  type="button"
                  onClick={() => {
                    setUsername(acc.username);
                    setPassword('Foliover@2026');
                    setError(null);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-md border text-xs transition-colors ${
                    username === acc.username
                      ? 'bg-slate-800 border-blue-500 text-white'
                      : 'bg-slate-900/50 border-slate-800 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <div className="font-medium flex items-center justify-between">
                    <span>{acc.label}</span>
                    <span className="font-mono text-[11px] text-slate-400">{acc.username}</span>
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{acc.role}</div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right Sign-in Form */}
        <div className="md:col-span-3 p-8 md:p-10 flex flex-col justify-center">
          <div className="max-w-sm w-full mx-auto space-y-6">
            <div>
              <h2 className="text-xl font-semibold text-slate-900">登录工作台</h2>
              <p className="text-xs text-slate-500 mt-1">连续输错 5 次将自动锁定账号 15 分钟</p>
            </div>

            {notice && !error && <Notice tone="warning">{notice}</Notice>}
            {error && <Notice>{error}</Notice>}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  工号 / 账号
                </label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-100 focus:border-blue-500"
                  placeholder="请输入账号"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">登录密码</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-100 focus:border-blue-500"
                  placeholder="请输入密码"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60 transition-colors"
              >
                <Lock className="w-4 h-4" />
                {loading ? '正在验证凭证...' : '登录'}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ForceChangePasswordView({
  username,
  onCompleted,
  onLogout,
}: {
  username: string;
  onCompleted: () => void;
  onLogout: () => void;
}) {
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < PASSWORD_MIN_LENGTH) {
      setError(`新密码长度至少 ${PASSWORD_MIN_LENGTH} 位`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致');
      return;
    }
    setLoading(true);
    try {
      await account.changePassword({ oldPassword, newPassword });
      onCompleted();
    } catch (err) {
      setError(errorMessage(err, '修改密码失败'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8 space-y-6">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-700">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-slate-900">首次登录或重置后强制改密</h2>
            <p className="text-xs text-slate-500 mt-1">
              账号 <span className="font-mono text-slate-800">{username}</span>{' '}
              必须修改初始密码后才能访问业务功能。
            </p>
          </div>
        </div>

        {error && <Notice>{error}</Notice>}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">原密码</label>
            <input
              type="password"
              required
              value={oldPassword}
              onChange={(e) => setOldPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              新密码（至少 {PASSWORD_MIN_LENGTH} 位）
            </label>
            <input
              type="password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">确认新密码</label>
            <input
              type="password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={onLogout}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              退出登录
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2 rounded-lg bg-blue-600 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {loading ? '正在保存...' : '确认修改并进入系统'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
