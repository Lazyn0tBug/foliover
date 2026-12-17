import { ExternalLink, FileText } from 'lucide-react';
import type { MaterialRef } from '../../../../packages/domain/src/skeleton/types.ts';
import type { ProjectActivity, ProjectMember } from '../../../api/projects.ts';
import { activityMaterials, hasAnyMaterials } from './project-detail.ts';

/** 全部活动的材料清单 */
export function MaterialsOverview({ activities }: { activities: ProjectActivity[] }) {
  return (
    <section className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200">
        <h2 className="text-sm font-semibold text-slate-900">活动材料清单总览</h2>
        <p className="text-[11px] text-slate-500 mt-0.5">
          支持登记「线下交付材料说明（isOnline=false）」或「线上链接材料（isOnline=true）」，随执行节点冻结快照
        </p>
      </div>
      {!hasAnyMaterials(activities) ? (
        <div className="p-6 text-center text-xs text-slate-500">当前各活动尚未登记评审材料</div>
      ) : (
        <div className="divide-y divide-slate-100">
          {activities.flatMap((act) =>
            activityMaterials(act).map((mat: MaterialRef) => (
              <div
                key={`${act.id}_${mat.id}`}
                className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">
                      {mat.title}{' '}
                      {mat.versionTag && (
                        <span className="font-mono text-slate-400">({mat.versionTag})</span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      所属活动：{act.title} · {mat.isOnline ? '线上材料链接' : '线下传阅材料'}
                      {mat.description ? ` · ${mat.description}` : ''}
                    </div>
                  </div>
                </div>
                {mat.isOnline && mat.onlineUrl ? (
                  <a
                    href={mat.onlineUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-200 text-blue-700 hover:bg-blue-50 shrink-0"
                  >
                    <ExternalLink className="w-3 h-3" /> 打开链接
                  </a>
                ) : (
                  <span className="text-[11px] text-slate-500 shrink-0">线下材料</span>
                )}
              </div>
            )),
          )}
        </div>
      )}
    </section>
  );
}

/** 项目成员列表 */
export function MembersPanel({ members }: { members: ProjectMember[] }) {
  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200">
        <h2 className="text-sm font-semibold text-slate-900">项目成员列表</h2>
      </div>
      <div className="divide-y divide-slate-100">
        {members.map((m) => (
          <div key={m.userId} className="px-5 py-3 flex items-center justify-between gap-2 text-xs">
            <div>
              <div className="font-medium text-slate-900">{m.displayName}</div>
              <div className="text-[11px] text-slate-500 font-mono">
                {m.deptCode} · {m.industryCode}
              </div>
            </div>
            <span className={m.role === 'OWNER' ? 'font-medium text-blue-700' : 'text-slate-500'}>
              {m.role === 'OWNER' ? '负责人' : '成员'}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
