import { useState } from 'react';
import { X } from 'lucide-react';
import * as admin from '../../../api/admin.ts';
import type { DictItem } from '../../../api/account.ts';
import { errorMessage } from '../../../lib/errors.ts';

export function EditUserModal({
  user,
  isSelf,
  depts,
  industries,
  onClose,
  onSaved,
}: {
  user: admin.AdminUser;
  isSelf: boolean;
  depts: DictItem[];
  industries: DictItem[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [deptCode, setDeptCode] = useState(user.deptCode);
  const [industryCode, setIndustryCode] = useState(user.industryCode);
  const [jobGrade, setJobGrade] = useState<string>(user.jobGrade ?? '');
  const [platformRole, setPlatformRole] = useState(user.platformRole);
  const [isExpert, setIsExpert] = useState(Boolean(user.isExpert));
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await admin.updateUser(user.id, {
        displayName,
        deptCode,
        industryCode,
        jobGrade: jobGrade.trim() || null,
        ...(isSelf ? {} : { platformRole }),
        isExpert,
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '更新失败'));
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">编辑账号属性 ({user.username})</h3>
          <button type="button" onClick={onClose} className="text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 space-y-3 text-xs">
          {error && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700">
              {error}
            </div>
          )}
          <div>
            <label className="block text-slate-600 mb-1">姓名 *</label>
            <input
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">
              平台角色 {isSelf ? '（本人角色受保护不可改）' : ''}
            </label>
            <select
              disabled={isSelf}
              value={platformRole}
              onChange={(e) => setPlatformRole(e.target.value as admin.AdminUser['platformRole'])}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white disabled:bg-slate-100"
            >
              <option value="USER">普通员工 / 专家</option>
              <option value="BIZ_ADMIN">业务管理员 (PMO)</option>
              <option value="SYS_ADMIN">系统管理员</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-600 mb-1">所属部门 *</label>
              <select
                value={deptCode}
                onChange={(e) => setDeptCode(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                {depts.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">所属行业 *</label>
              <select
                value={industryCode}
                onChange={(e) => setIndustryCode(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                {industries.map((i) => (
                  <option key={i.code} value={i.code}>
                    {i.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-slate-600 mb-1">职级（只记录，不参与回避）</label>
            <input
              value={jobGrade}
              onChange={(e) => setJobGrade(e.target.value)}
              placeholder="如 P7"
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={isExpert}
              onChange={(e) => setIsExpert(e.target.checked)}
            />
            纳入评审专家库
          </label>
          <div className="flex justify-end gap-2 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded border border-slate-200 text-slate-600"
            >
              取消
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded bg-blue-600 text-white font-medium"
            >
              保存属性
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function CreateUserModal({
  depts,
  industries,
  onClose,
  onCreated,
}: {
  depts: DictItem[];
  industries: DictItem[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [empNo, setEmpNo] = useState('');
  const [deptCode, setDeptCode] = useState(depts[0]?.code ?? 'DEPT_ARCH');
  const [industryCode, setIndustryCode] = useState(industries[0]?.code ?? 'IND_FIN');
  const [jobGrade, setJobGrade] = useState('');
  const [platformRole, setPlatformRole] = useState<admin.AdminUser['platformRole']>('USER');
  const [isExpert, setIsExpert] = useState(false);
  const [initPassword, setInitPassword] = useState('Foliover@2026');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await admin.createUser({
        username,
        displayName,
        empNo,
        deptCode,
        industryCode,
        jobGrade: jobGrade.trim() || null,
        platformRole,
        isExpert,
        initPassword,
      });
      onCreated();
    } catch (err) {
      setError(errorMessage(err, '创建用户失败'));
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">新增企业人员账号</h3>
          <button type="button" onClick={onClose} className="text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 space-y-3 text-xs">
          {error && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700">
              {error}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-600 mb-1">登录账号 *</label>
              <input
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">姓名 *</label>
              <input
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-600 mb-1">工号</label>
              <input
                value={empNo}
                onChange={(e) => setEmpNo(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">平台角色 *</label>
              <select
                value={platformRole}
                onChange={(e) => setPlatformRole(e.target.value as admin.AdminUser['platformRole'])}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                <option value="USER">普通员工 / 专家</option>
                <option value="BIZ_ADMIN">业务管理员 (PMO)</option>
                <option value="SYS_ADMIN">系统管理员</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-600 mb-1">所属部门 *</label>
              <select
                value={deptCode}
                onChange={(e) => setDeptCode(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                {depts.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">所属行业 *</label>
              <select
                value={industryCode}
                onChange={(e) => setIndustryCode(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                {industries.map((i) => (
                  <option key={i.code} value={i.code}>
                    {i.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-slate-600 mb-1">职级（只记录，不参与回避）</label>
            <input
              value={jobGrade}
              onChange={(e) => setJobGrade(e.target.value)}
              placeholder="如 P7"
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">初始密码 *（首次登录将强制改密）</label>
            <input
              required
              value={initPassword}
              onChange={(e) => setInitPassword(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={isExpert}
              onChange={(e) => setIsExpert(e.target.checked)}
            />
            同时纳入评审专家库
          </label>
          <div className="flex justify-end gap-2 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded border border-slate-200 text-slate-600"
            >
              取消
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded bg-blue-600 text-white font-medium"
            >
              确认创建
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
