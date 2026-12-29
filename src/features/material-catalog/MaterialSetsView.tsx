import { useEffect, useMemo, useState } from 'react';
import { Info } from 'lucide-react';
import {
  listMaterialKinds,
  listMaterialSets,
  listTaskTemplates,
  type MaterialKind,
  type MaterialSet,
  type TaskTemplate,
} from '../../api/templates.ts';
import { errorMessage } from '../../lib/errors.ts';
import { useCurrentUser } from '../../app/session.tsx';
import { can } from '../../app/permissions.ts';
import { FeedbackNotice, type Feedback } from '../../components/Notice.tsx';
import { PageHeader } from '../../components/ui/page-header.tsx';
import { MaterialSetEditModal } from './MaterialSetEditModal.tsx';
import { entriesText, nextSortOrder, setUsage } from './material-form.ts';

/**
 * 材料集维护页（业务管理员）：一组要求提交的材料，作为模板预设、可以修改与新增。
 * 任务模板选一个默认材料集；只停用不删除，修改只影响之后新建的项目集。
 */
export function MaterialSetsView() {
  const [sets, setSets] = useState<MaterialSet[]>([]);
  const [kinds, setKinds] = useState<MaterialKind[]>([]);
  const [templates, setTemplates] = useState<TaskTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<Feedback | null>(null);
  /** undefined 为未打开，null 为新增 */
  const [editing, setEditing] = useState<MaterialSet | null | undefined>(undefined);
  const canManage = can(useCurrentUser(), 'TEMPLATE_MANAGE');

  const load = async () => {
    setLoading(true);
    try {
      const [s, k, t] = await Promise.all([
        listMaterialSets(),
        listMaterialKinds(),
        listTaskTemplates(),
      ]);
      setSets(s.materialSets);
      setKinds(k.materialKinds);
      setTemplates(t.taskTemplates);
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '加载材料集失败') });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const kindNames = useMemo(() => new Map(kinds.map((k) => [k.code, k.name])), [kinds]);
  const usage = useMemo(() => setUsage(templates), [templates]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="材料集"
        description="一组要求提交的材料，例如系统设计评审材料集、初验测试材料集。任务模板选一个默认材料集，创建项目集时按它复制出任务的材料清单。"
        actions={
          canManage
            ? [{ children: '新增材料集', variant: 'default', onClick: () => setEditing(null) }]
            : undefined
        }
      />

      <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-blue-900">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" />
        <div>
          材料集只引用名录里的材料，可以改是否必需与说明；几个任务可以共用一个材料集。提交的份数不限，分册与新旧版本可以并存。
          只停用不删除；修改只影响之后新建的项目集，已建的项目集各自保存复制下来的清单。
        </div>
      </div>

      <FeedbackNotice feedback={banner} />

      <section className="card overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">正在加载材料集...</div>
        ) : sets.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">还没有材料集</div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left font-medium px-4 py-2">名称</th>
                <th className="text-left font-medium px-3 py-2">材料</th>
                <th className="text-left font-medium px-3 py-2">默认用于</th>
                <th className="text-left font-medium px-3 py-2">状态</th>
                {canManage && <th className="px-3 py-2" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sets.map((s) => (
                <tr key={s.code} className={s.isActive ? '' : 'bg-slate-50/70 opacity-75'}>
                  <td className="px-4 py-2">
                    <div className="font-medium text-slate-900">{s.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">{s.code}</div>
                  </td>
                  <td className="px-3 py-2 text-slate-600">{entriesText(s, kindNames) || '—'}</td>
                  <td className="px-3 py-2 text-slate-600">
                    {(usage.get(s.code) ?? []).join('、') || '—'}
                  </td>
                  <td className="px-3 py-2">{s.isActive ? '启用' : '停用'}</td>
                  {canManage && (
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => setEditing(s)}
                        className="text-xs font-medium text-blue-600 hover:text-blue-700"
                      >
                        修改
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {editing !== undefined && (
        <MaterialSetEditModal
          set={editing}
          kinds={kinds}
          nextSort={nextSortOrder(sets)}
          onClose={() => setEditing(undefined)}
          onSaved={async () => {
            setBanner({ type: 'ok', text: editing ? '材料集已修改。' : '材料集已新增。' });
            setEditing(undefined);
            await load();
          }}
        />
      )}
    </div>
  );
}
