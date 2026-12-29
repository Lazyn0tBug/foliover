import { useEffect, useState } from 'react';
import { Info } from 'lucide-react';
import { listReviewModels, type ReviewModel } from '../../api/templates.ts';
import { errorMessage } from '../../lib/errors.ts';
import { useCurrentUser } from '../../app/session.tsx';
import { can } from '../../app/permissions.ts';
import { FeedbackNotice, type Feedback } from '../../components/Notice.tsx';
import { PageHeader } from '../../components/ui/page-header.tsx';
import { ReviewModelEditModal } from './ReviewModelEditModal.tsx';
import {
  CONFIRM_BASIS_LABELS,
  REVIEW_MODE_LABELS,
  REVIEW_NATURE_LABELS,
  roundsSummary,
} from './review-model-form.ts';

/**
 * 评审模型维护页（业务管理员）：评审怎样进行。与评分模型分开，可以自由组合。
 * 只停用不删除；修改只影响之后选用它的评审。
 */
export function ReviewModelsView() {
  const [models, setModels] = useState<ReviewModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<Feedback | null>(null);
  /** undefined 为未打开，null 为新增 */
  const [editing, setEditing] = useState<ReviewModel | null | undefined>(undefined);
  const canManage = can(useCurrentUser(), 'TEMPLATE_MANAGE');

  const load = async () => {
    setLoading(true);
    try {
      setModels((await listReviewModels({ includeInactive: true })).reviewModels);
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '加载评审模型失败') });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-4">
      <PageHeader
        title="评审模型"
        description="评审模型规定评审怎样进行：性质、组织方式、专家人数、次数与分数上限、能否撤回、确认依据。评分模型规定怎样打分，两者分开、可以自由组合。"
        actions={
          canManage
            ? [{ children: '新增评审模型', variant: 'default', onClick: () => setEditing(null) }]
            : undefined
        }
      />

      <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-blue-900">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" />
        <div>
          评审模型只停用不删除；修改只影响之后选用它的评审，已开评的评审按开评时的规则进行。
          次数用尽仍未通过的结局由评审所在的环节决定：立项环节为未立项，其他环节为研发中止。
        </div>
      </div>

      <FeedbackNotice feedback={banner} />

      <section className="card overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">正在加载评审模型...</div>
        ) : models.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">还没有评审模型</div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left font-medium px-4 py-2">名称</th>
                <th className="text-left font-medium px-3 py-2">性质</th>
                <th className="text-left font-medium px-3 py-2">组织方式</th>
                <th className="text-left font-medium px-3 py-2">专家人数</th>
                <th className="text-left font-medium px-3 py-2">次数与分数上限</th>
                <th className="text-left font-medium px-3 py-2">能否撤回</th>
                <th className="text-left font-medium px-3 py-2">确认依据</th>
                <th className="text-left font-medium px-3 py-2">状态</th>
                {canManage && <th className="px-3 py-2" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {models.map((m) => (
                <tr key={m.id} className={m.isActive ? '' : 'bg-slate-50/70 opacity-75'}>
                  <td className="px-4 py-2">
                    <div className="font-medium text-slate-900">{m.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">{m.code}</div>
                  </td>
                  <td className="px-3 py-2">{REVIEW_NATURE_LABELS[m.nature]}</td>
                  <td className="px-3 py-2">{REVIEW_MODE_LABELS[m.reviewMode]}</td>
                  <td className="px-3 py-2">{m.requiredExperts ?? '—'}</td>
                  <td className="px-3 py-2">{roundsSummary(m)}</td>
                  <td className="px-3 py-2">{m.allowRevoke ? '能' : '不能'}</td>
                  <td className="px-3 py-2">{CONFIRM_BASIS_LABELS[m.confirmBasis]}</td>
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
        <ReviewModelEditModal
          model={editing}
          onClose={() => setEditing(undefined)}
          onSaved={async () => {
            setBanner({ type: 'ok', text: editing ? '评审模型已修改。' : '评审模型已新增。' });
            setEditing(undefined);
            await load();
          }}
        />
      )}
    </div>
  );
}
