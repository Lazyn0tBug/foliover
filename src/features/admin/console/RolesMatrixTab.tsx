import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { listRoles, type RoleSummary } from '../../../api/admin.ts';
import { CAPABILITY_LABELS } from '../../../lib/labels.ts';

export function RolesMatrixTab() {
  const [roles, setRoles] = useState<RoleSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void listRoles()
      .then((d) => setRoles(Array.isArray(d) ? d : []))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <div className="p-8 text-xs text-slate-400">正在加载角色与权限矩阵...</div>;
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {roles.map((r) => (
        <section key={r.role} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-semibold text-slate-900">{r.label}</h3>
              </div>
              <div className="font-mono text-[11px] text-slate-400 mt-0.5">{r.role}</div>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-600">{r.userCount} 人</span>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">{r.description}</p>

          <div className="text-xs">
            <span
              className={
                r.scoreBlind ? 'font-semibold text-amber-700' : 'text-emerald-700 font-medium'
              }
            >
              {r.scoreBlind
                ? '盲评分数隔离：禁止查看/导出任何评审分值'
                : '分数可见性：按业务职责与出分阶段受控访问'}
            </span>
          </div>

          <div className="border-t border-slate-100 pt-3 space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              具备能力边界
            </div>
            <ul className="space-y-1 text-xs text-slate-700">
              {(r.capabilities ?? []).map((cap: string) => (
                <li key={cap} className="flex items-center justify-between gap-2">
                  <span>{CAPABILITY_LABELS[cap] ?? cap}</span>
                  <span className="font-mono text-[10px] text-slate-400">{cap}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ))}
    </div>
  );
}
