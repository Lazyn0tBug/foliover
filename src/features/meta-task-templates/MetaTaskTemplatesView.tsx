import { useEffect, useMemo, useState } from 'react';
import { Info } from 'lucide-react';
import {
  listCommonFlows,
  listMetaTaskTemplates,
  listTaskTemplates,
  type CommonFlow,
  type MetaTaskTemplate,
  type TaskTemplate,
} from '../../api/templates.ts';
import { errorMessage } from '../../lib/errors.ts';
import { useCurrentUser } from '../../app/session.tsx';
import { can } from '../../app/permissions.ts';
import { FeedbackNotice, type Feedback } from '../../components/Notice.tsx';
import { PageHeader } from '../../components/ui/page-header.tsx';
import { MetaTaskTemplateEditModal } from './MetaTaskTemplateEditModal.tsx';
import {
  META_TASK_ACTOR_LABELS,
  META_TASK_CONDITION_LABELS,
  completionSummary,
  usageByMetaTask,
} from './meta-task-form.ts';

/**
 * 元任务维护页（业务管理员）：定义好的一项工作及其执行人员、资料、完成条件与通知。
 * 只停用不删除；修改只影响之后新建的任务。各任务预设哪些元任务在任务模板页维护。
 */
export function MetaTaskTemplatesView() {
  const [metaTasks, setMetaTasks] = useState<MetaTaskTemplate[]>([]);
  const [templates, setTemplates] = useState<TaskTemplate[]>([]);
  const [flows, setFlows] = useState<CommonFlow[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<Feedback | null>(null);
  /** undefined 为未打开，null 为新增 */
  const [editing, setEditing] = useState<MetaTaskTemplate | null | undefined>(undefined);
  const canManage = can(useCurrentUser(), 'TEMPLATE_MANAGE');

  const load = async () => {
    setLoading(true);
    try {
      const [m, t, f] = await Promise.all([
        listMetaTaskTemplates(),
        listTaskTemplates(),
        listCommonFlows(),
      ]);
      setMetaTasks(m.metaTaskTemplates);
      setTemplates(t.taskTemplates);
      setFlows(f.commonFlows);
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '加载元任务失败') });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const usage = useMemo(
    () =>
      usageByMetaTask(templates, flows.find((f) => f.taskKind === 'REVIEW')?.presetMetaTasks ?? []),
    [templates, flows],
  );
  const nextSort = Math.max(0, ...metaTasks.map((m) => m.sortOrder)) + 1;

  return (
    <div className="space-y-4">
      <PageHeader
        title="元任务"
        description="元任务是定义好的一项工作，例如立项通知、会议室准备、选择专家、评审签字。每个元任务写明执行人员、提供与引用的资料、适用条件、完成方式与通知；任务由元任务搭建。"
        actions={
          canManage
            ? [{ children: '新增元任务', variant: 'default', onClick: () => setEditing(null) }]
            : undefined
        }
      />

      <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-blue-900">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" />
        <div>
          元任务只停用不删除；修改与停用只影响模板与之后新建的任务，已经建立的任务保存的是建立时复制下来的元任务，不受影响。
          各任务预设哪些元任务、分在准备、实施、确认哪一段，在任务模板页维护；评审共用评审通用流程。
        </div>
      </div>

      <FeedbackNotice feedback={banner} />

      <section className="card overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">正在加载元任务...</div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left font-medium px-4 py-2">名称</th>
                <th className="text-left font-medium px-3 py-2">执行人员</th>
                <th className="text-left font-medium px-3 py-2">提供</th>
                <th className="text-left font-medium px-3 py-2">引用</th>
                <th className="text-left font-medium px-3 py-2">适用条件</th>
                <th className="text-left font-medium px-3 py-2">完成与通知</th>
                <th className="text-left font-medium px-3 py-2">说明</th>
                <th className="text-left font-medium px-3 py-2">预设于</th>
                <th className="text-left font-medium px-3 py-2">状态</th>
                {canManage && <th className="px-3 py-2" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {metaTasks.map((m) => (
                <tr key={m.code} className={m.isActive ? '' : 'bg-slate-50/70 opacity-75'}>
                  <td className="px-4 py-2">
                    <div className="font-medium text-slate-900">{m.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">{m.code}</div>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{META_TASK_ACTOR_LABELS[m.actor]}</td>
                  <td className="px-3 py-2">{m.provides.join('、') || '—'}</td>
                  <td className="px-3 py-2">{m.cites.join('、') || '—'}</td>
                  <td className="px-3 py-2 text-slate-600">
                    {m.condition ? META_TASK_CONDITION_LABELS[m.condition] : '总是适用'}
                  </td>
                  <td className="px-3 py-2 text-slate-600">{completionSummary(m)}</td>
                  <td className="px-3 py-2 text-slate-600">{m.note ?? '—'}</td>
                  <td className="px-3 py-2 text-slate-600">
                    {usage.get(m.code)?.join('、') ?? '—'}
                  </td>
                  <td className="px-3 py-2">{m.isActive ? '启用' : '停用'}</td>
                  {canManage && (
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => setEditing(m)}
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
        <MetaTaskTemplateEditModal
          metaTask={editing}
          nextSort={nextSort}
          onClose={() => setEditing(undefined)}
          onSaved={async () => {
            setBanner({ type: 'ok', text: editing ? '元任务已修改。' : '元任务已新增。' });
            setEditing(undefined);
            await load();
          }}
        />
      )}
    </div>
  );
}
