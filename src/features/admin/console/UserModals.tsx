import { useState } from 'react';
import * as admin from '../../../api/admin.ts';
import type { DictItem } from '../../../api/account.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { Modal } from '../../../components/Modal.tsx';
import { Notice } from '../../../components/Notice.tsx';

export function EditUserModal({
  user,
  depts,
  industries,
  onClose,
  onSaved,
}: {
  user: admin.AdminUser;
  depts: DictItem[];
  industries: DictItem[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [deptCode, setDeptCode] = useState(user.deptCode);
  const [industryCode, setIndustryCode] = useState(user.industryCode);
  const [jobGrade, setJobGrade] = useState<string>(user.jobGrade ?? '');
  const [roles, setRoles] = useState({ isLeader: user.isLeader, isExpert: user.isExpert });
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
        ...roles,
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '更新失败'));
    }
  };

  return (
    <Modal title={<>编辑人员 ({user.username})</>} size="md" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        {error && <Notice>{error}</Notice>}
        <div>
          <label className="block text-slate-600 mb-1">姓名 *</label>
          <input
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="input w-full px-2.5 py-1.5"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-slate-600 mb-1">所属部门 *</label>
            <select
              value={deptCode}
              onChange={(e) => setDeptCode(e.target.value)}
              className="input w-full px-2.5 py-1.5 bg-white"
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
              className="input w-full px-2.5 py-1.5 bg-white"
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
            className="input w-full px-2.5 py-1.5"
          />
        </div>
        <PersonRoleFields
          isLeader={roles.isLeader}
          isExpert={roles.isExpert}
          isBizAdmin={user.isBizAdmin}
          onChange={setRoles}
        />
        <div className="flex justify-end gap-2 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded border border-slate-200 text-slate-600"
          >
            取消
          </button>
          <button type="submit" className="px-4 py-1.5 rounded btn-primary font-medium">
            保存
          </button>
        </div>
      </form>
    </Modal>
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
  const [roles, setRoles] = useState({ isLeader: false, isExpert: false });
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
        ...roles,
        initPassword,
      });
      onCreated();
    } catch (err) {
      setError(errorMessage(err, '新增人员失败'));
    }
  };

  return (
    <Modal title="新增人员" size="md" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        {error && <Notice>{error}</Notice>}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-slate-600 mb-1">登录账号 *</label>
            <input
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="input w-full px-2.5 py-1.5 font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">姓名 *</label>
            <input
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="input w-full px-2.5 py-1.5"
            />
          </div>
        </div>
        <div>
          <label className="block text-slate-600 mb-1">工号</label>
          <input
            value={empNo}
            onChange={(e) => setEmpNo(e.target.value)}
            className="input w-full px-2.5 py-1.5 font-mono"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-slate-600 mb-1">所属部门 *</label>
            <select
              value={deptCode}
              onChange={(e) => setDeptCode(e.target.value)}
              className="input w-full px-2.5 py-1.5 bg-white"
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
              className="input w-full px-2.5 py-1.5 bg-white"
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
            className="input w-full px-2.5 py-1.5"
          />
        </div>
        <div>
          <label className="block text-slate-600 mb-1">初始密码 *（首次登录将强制改密）</label>
          <input
            required
            value={initPassword}
            onChange={(e) => setInitPassword(e.target.value)}
            className="input w-full px-2.5 py-1.5 font-mono"
          />
        </div>
        <PersonRoleFields
          isLeader={roles.isLeader}
          isExpert={roles.isExpert}
          isBizAdmin={false}
          onChange={setRoles}
        />
        <div className="flex justify-end gap-2 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded border border-slate-200 text-slate-600"
          >
            取消
          </button>
          <button type="submit" className="px-4 py-1.5 rounded btn-primary font-medium">
            确认创建
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** 领导与专家两个角色的勾选（业务管理员由系统管理员另行授权）；领导不兼任其他业务角色。 */
function PersonRoleFields({
  isLeader,
  isExpert,
  isBizAdmin,
  onChange,
}: {
  isLeader: boolean;
  isExpert: boolean;
  isBizAdmin: boolean;
  onChange: (next: { isLeader: boolean; isExpert: boolean }) => void;
}) {
  return (
    <fieldset className="space-y-1.5 pt-1">
      <legend className="block text-slate-600 mb-1">
        角色（每位人员都可以查看自己可见的项目）
      </legend>
      <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
        <input
          type="checkbox"
          checked={isLeader}
          disabled={isBizAdmin}
          onChange={(e) =>
            onChange({ isLeader: e.target.checked, isExpert: e.target.checked ? false : isExpert })
          }
        />
        领导（观测各项目的进展与结果，不兼任业务管理员与专家）
      </label>
      <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
        <input
          type="checkbox"
          checked={isExpert}
          disabled={isLeader}
          onChange={(e) => onChange({ isLeader, isExpert: e.target.checked })}
        />
        专家（纳入评审专家库）
      </label>
      {isBizAdmin && (
        <p className="text-[11px] text-slate-500">
          该人员是业务管理员（由系统管理员授权），不能同时担任领导。
        </p>
      )}
    </fieldset>
  );
}
