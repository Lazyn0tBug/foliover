import { useEffect, useMemo, useState } from 'react';
import { Info } from 'lucide-react';
import {
  listMaterialKinds,
  listMaterialSets,
  type MaterialKind,
  type MaterialSet,
} from '../../api/templates.ts';
import { errorMessage } from '../../lib/errors.ts';
import { useCurrentUser } from '../../app/session.tsx';
import { can } from '../../app/permissions.ts';
import { FeedbackNotice, type Feedback } from '../../components/Notice.tsx';
import { PageHeader } from '../../components/ui/page-header.tsx';
import { MaterialKindEditModal } from './MaterialKindEditModal.tsx';
import {
  MATERIAL_SUBMITTER_LABELS,
  META_TASK_CONDITION_LABELS,
  kindUsage,
  nextSortOrder,
  suggestionText,
} from './material-form.ts';

/**
 * 材料名录维护页（业务管理员）：要求提交的各种材料。材料天然归属项目，按材料归类；
 * 适用建议只作提示。只停用不删除。
 */
export function MaterialKindsView() {
  const [kinds, setKinds] = useState<MaterialKind[]>([]);
  const [sets, setSets] = useState<MaterialSet[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<Feedback | null>(null);
  /** undefined 为未打开，null 为新增 */
  const [editing, setEditing] = useState<MaterialKind | null | undefined>(undefined);
  const canManage = can(useCurrentUser(), 'TEMPLATE_MANAGE');

  const load = async () => {
    setLoading(true);
    try {
      const [k, s] = await Promise.all([listMaterialKinds(), listMaterialSets()]);
      setKinds(k.materialKinds);
      setSets(s.materialSets);
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '加载材料名录失败') });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const usage = useMemo(() => kindUsage(sets), [sets]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="材料名录"
        description="要求提交的各种材料，例如系统设计文档、测试报告、签字材料。材料归属项目，按材料归类；评审要哪些材料由材料清单给出。"
        actions={
          canManage
            ? [{ children: '新增材料', variant: 'default', onClick: () => setEditing(null) }]
            : undefined
        }
      />

      <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-blue-900">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" />
        <div>
          默认提交方提示材料由谁提供；适用建议只作提示，不限制选用；适用条件与元任务的相同，例如签字材料只在评审的确认依据为签字材料时要求。
          名录改了对全部项目集生效；只停用不删除，停用后不能再加入材料集，已在集里的照旧。
        </div>
      </div>

      <FeedbackNotice feedback={banner} />

      <section className="card overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">正在加载材料名录...</div>
        ) : kinds.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">名录里还没有材料</div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left font-medium px-4 py-2">名称</th>
                <th className="text-left font-medium px-3 py-2">标签</th>
                <th className="text-left font-medium px-3 py-2">默认提交方</th>
                <th className="text-left font-medium px-3 py-2">适用建议</th>
                <th className="text-left font-medium px-3 py-2">适用条件</th>
                <th className="text-left font-medium px-3 py-2">用在哪些材料集</th>
                <th className="text-left font-medium px-3 py-2">状态</th>
                {canManage && <th className="px-3 py-2" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {kinds.map((k) => (
                <tr key={k.code} className={k.isActive ? '' : 'bg-slate-50/70 opacity-75'}>
                  <td className="px-4 py-2">
                    <div className="font-medium text-slate-900">{k.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">{k.code}</div>
                  </td>
                  <td className="px-3 py-2">{k.tags.join('、') || '—'}</td>
                  <td className="px-3 py-2">{MATERIAL_SUBMITTER_LABELS[k.defaultSubmitter]}</td>
                  <td className="px-3 py-2 text-slate-600">{suggestionText(k)}</td>
                  <td className="px-3 py-2 text-slate-600">
                    {k.condition ? META_TASK_CONDITION_LABELS[k.condition] : '总是适用'}
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    {(usage.get(k.code) ?? []).join('、') || '—'}
                  </td>
                  <td className="px-3 py-2">{k.isActive ? '启用' : '停用'}</td>
                  {canManage && (
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => setEditing(k)}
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
        <MaterialKindEditModal
          kind={editing}
          nextSort={nextSortOrder(kinds)}
          onClose={() => setEditing(undefined)}
          onSaved={async () => {
            setBanner({ type: 'ok', text: editing ? '材料已修改。' : '材料已加入名录。' });
            setEditing(undefined);
            await load();
          }}
        />
      )}
    </div>
  );
}
