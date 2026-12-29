import { useEffect, useMemo, useState } from 'react';
import { Info } from 'lucide-react';
import {
  listCommonFlows,
  listMaterialSets,
  listMetaTaskTemplates,
  listReviewModels,
  listTaskTemplates,
  type CommonFlow,
  type MaterialSet,
  type MetaTaskTemplate,
  type ReviewModel,
  type TaskTemplate,
} from '../../api/templates.ts';
import { listRubrics, type RubricModel } from '../../api/rubrics.ts';
import { errorMessage } from '../../lib/errors.ts';
import { useCurrentUser } from '../../app/session.tsx';
import { can } from '../../app/permissions.ts';
import { FeedbackNotice, type Feedback } from '../../components/Notice.tsx';
import { PageHeader } from '../../components/ui/page-header.tsx';
import { CommonFlowEditModal } from './CommonFlowEditModal.tsx';
import { PresetMetaTasksEditor } from './PresetMetaTasksEditor.tsx';
import { TaskTemplateEditModal } from './TaskTemplateEditModal.tsx';
import {
  TASK_KIND_LABELS,
  isFixedTemplate,
  presetDraftsOf,
  templateSummary,
  treeRows,
} from './task-template-form.ts';

/** 打开中的编辑：修改某个模板，或在某个上级之下新增 */
type Editing = { template: TaskTemplate } | { parentCode: string };

/**
 * 任务模板维护页（业务管理员）：研发管理的任务层次。评审种类即评审类的任务模板。
 * 只停用不删除；修改只影响之后新建的项目集。
 */
export function TaskTemplatesView() {
  const [templates, setTemplates] = useState<TaskTemplate[]>([]);
  const [reviewModels, setReviewModels] = useState<ReviewModel[]>([]);
  const [rubrics, setRubrics] = useState<RubricModel[]>([]);
  const [metaTasks, setMetaTasks] = useState<MetaTaskTemplate[]>([]);
  const [flows, setFlows] = useState<CommonFlow[]>([]);
  const [materialSets, setMaterialSets] = useState<MaterialSet[]>([]);
  const [editingFlow, setEditingFlow] = useState(false);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<Feedback | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const canManage = can(useCurrentUser(), 'TEMPLATE_MANAGE');

  const load = async () => {
    setLoading(true);
    try {
      const [t, m, r, mt, f, ms] = await Promise.all([
        listTaskTemplates(),
        listReviewModels({ includeInactive: true }),
        listRubrics({ pageSize: 100 }),
        listMetaTaskTemplates(),
        listCommonFlows(),
        listMaterialSets(),
      ]);
      setMaterialSets(ms.materialSets);
      setMetaTasks(mt.metaTaskTemplates);
      setFlows(f.commonFlows);
      setTemplates(t.taskTemplates);
      setReviewModels(m.reviewModels);
      setRubrics(r.items);
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '加载任务模板失败') });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const rows = useMemo(() => treeRows(templates), [templates]);
  const reviewFlow = flows.find((f) => f.taskKind === 'REVIEW')?.presetMetaTasks ?? [];
  const names = useMemo(
    () => ({
      templates: new Map(templates.map((t) => [t.code, t.name])),
      reviewModels: new Map(reviewModels.map((m) => [m.id, m.name])),
      materialSets: new Map(materialSets.map((m) => [m.code, m.name])),
    }),
    [templates, reviewModels, materialSets],
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="任务模板"
        description="任务模板组成研发管理的任务层次：研发管理之下是五个环节，环节之下是评审、检查、确认等任务。新建评审时可选的评审种类，就是这里评审类的任务模板。"
      />

      <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-blue-900">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" />
        <div>
          研发管理与五个环节随系统提供，种类与上级固定，不能停用；其他模板只停用不删除。
          环节的结束点都完成，环节即完成。次序相同的任务同时进行，次序只作提示，不拦截。
          各任务可以选一个默认材料集，材料集在「材料集」页维护。修改只影响之后新建的项目集。
        </div>
      </div>

      <FeedbackNotice feedback={banner} />

      <section className="card p-4">
        <div className="flex items-center justify-between mb-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">评审通用流程</h2>
            <p className="text-xs text-slate-500">
              各评审共用的元任务，分准备、实施、确认三段；评审模板默认沿用。会议室准备、评审签字、录入客观数据按评审所选的评审模型与评分模型决定是否适用。
            </p>
          </div>
          {canManage && (
            <button
              type="button"
              onClick={() => setEditingFlow(true)}
              className="shrink-0 text-xs font-medium text-blue-600 hover:text-blue-700"
            >
              修改
            </button>
          )}
        </div>
        <PresetMetaTasksEditor
          presets={presetDraftsOf(reviewFlow)}
          phased
          metaTasks={metaTasks}
          readOnly
        />
      </section>

      <section className="card overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">正在加载任务模板...</div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left font-medium px-4 py-2">名称</th>
                <th className="text-left font-medium px-3 py-2">种类</th>
                <th className="text-left font-medium px-3 py-2">次序</th>
                <th className="text-left font-medium px-3 py-2">说明</th>
                <th className="text-left font-medium px-3 py-2">状态</th>
                {canManage && <th className="px-3 py-2" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(({ template: t, depth }) => (
                <tr key={t.code} className={t.isActive ? '' : 'bg-slate-50/70 opacity-75'}>
                  <td className="px-4 py-2">
                    <div className={indentClass(depth)}>
                      <div
                        className={
                          isFixedTemplate(t)
                            ? 'font-semibold text-slate-900'
                            : 'font-medium text-slate-800'
                        }
                      >
                        {t.name}
                      </div>
                      <div className="font-mono text-[11px] text-slate-400">{t.code}</div>
                    </div>
                  </td>
                  <td className="px-3 py-2">{TASK_KIND_LABELS[t.taskKind]}</td>
                  <td className="px-3 py-2">{t.taskKind === 'MANAGEMENT' ? '—' : t.sortOrder}</td>
                  <td className="px-3 py-2 text-slate-600">{templateSummary(t, names) || '—'}</td>
                  <td className="px-3 py-2">{t.isActive ? '启用' : '停用'}</td>
                  {canManage && (
                    <td className="px-3 py-2 text-right whitespace-nowrap space-x-3">
                      <button
                        type="button"
                        onClick={() => setEditing({ parentCode: t.code })}
                        className="text-xs font-medium text-slate-600 hover:text-slate-800"
                      >
                        加下级
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditing({ template: t })}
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

      {editingFlow && (
        <CommonFlowEditModal
          presets={reviewFlow}
          metaTasks={metaTasks}
          onClose={() => setEditingFlow(false)}
          onSaved={async () => {
            setBanner({ type: 'ok', text: '评审通用流程已修改，沿用它的评审随之改变。' });
            setEditingFlow(false);
            await load();
          }}
        />
      )}

      {editing && (
        <TaskTemplateEditModal
          template={'template' in editing ? editing.template : null}
          parentCode={'parentCode' in editing ? editing.parentCode : null}
          templates={templates}
          reviewModels={reviewModels}
          rubrics={rubrics}
          materialSets={materialSets}
          metaTasks={metaTasks}
          commonFlow={reviewFlow}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setBanner({
              type: 'ok',
              text: 'template' in editing ? '任务模板已修改。' : '任务模板已新增。',
            });
            setEditing(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

const INDENTS = ['', 'pl-5', 'pl-10', 'pl-14', 'pl-18', 'pl-22'];
function indentClass(depth: number): string {
  return INDENTS[Math.min(depth, INDENTS.length - 1)]!;
}
