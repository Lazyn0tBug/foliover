import { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, ExternalLink, FileText, Send } from 'lucide-react';
import type { MaterialRef } from '../../../packages/domain/src/skeleton/types.ts';
import type {
  ItemScoreDTO,
  ObjectiveEntryItemDTO,
} from '../../../packages/rubric-core/src/index.ts';
import { RubricFormRenderer } from '../../components/sdui/RubricFormRenderer.tsx';
import { apiFetch } from '../../lib/api.ts';
import { EXECUTION_LIFECYCLE_META } from '../../lib/labels.ts';
import { errorMessage } from '../../../packages/domain/src/common/errors.ts';

interface ExecutionScoringViewProps {
  execId: string;
  onBack: () => void;
  onNavigate?: (route: string) => void;
}

export function ExecutionScoringView({ execId, onBack, onNavigate }: ExecutionScoringViewProps) {
  const [execution, setExecution] = useState<any | null>(null);
  const [activity, setActivity] = useState<any | null>(null);
  const [project, setProject] = useState<any | null>(null);
  const [submission, setSubmission] = useState<any | null>(null);
  const [scoreItems, setScoreItems] = useState<ItemScoreDTO[]>([]);
  const [objectiveItems, setObjectiveItems] = useState<ObjectiveEntryItemDTO[]>([]);
  const [overallComment, setOverallComment] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    apiFetch<any>(`/executions/${execId}/submissions/me`)
      .then((res) => {
        setExecution(res.execution);
        setActivity(res.activity);
        setProject(res.project);
        setSubmission(res.submission);
        setScoreItems(res.submission?.score?.items ?? []);
        setOverallComment(res.submission?.overallComment ?? '');
        setObjectiveItems(Array.isArray(res.objectiveItems) ? res.objectiveItems : []);
      })
      .catch((err) => setError(errorMessage(err, '加载评分表失败')))
      .finally(() => setLoading(false));
  }, [execId]);

  const handleSubmit = async () => {
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const resubmit = Boolean(submission);
      const submitted = await apiFetch<any>(`/executions/${execId}/submissions/me/submit`, {
        method: 'POST',
        body: JSON.stringify({ items: scoreItems, overallComment }),
      });
      setSubmission(submitted);
      setSuccessMsg(
        resubmit
          ? '已重新提交，本人上次的评分已被覆盖。'
          : '评分已提交。出分前如需修改，可改完后重新提交。',
      );
    } catch (err) {
      setError(errorMessage(err, '提交评分失败'));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <div className="p-8 text-xs text-slate-400">正在加载活动材料与异构评分表单...</div>;
  }

  if (!execution || !execution.rubricSnapshot) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 text-xs text-slate-600"
        >
          <ArrowLeft className="w-4 h-4" /> 返回
        </button>
        <div className="p-4 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
          {error ?? '无权访问'}
        </div>
      </div>
    );
  }

  // v7：出分前可重新提交覆盖；出分或撤回后只读
  const isReadOnly = execution.isRevoked || execution.lifecycleStatus !== 'SCORING';
  const submittedAtText = submission?.submittedAt
    ? new Date(submission.submittedAt).toLocaleString('zh-CN', { hour12: false })
    : null;
  const materials: MaterialRef[] = Array.isArray(execution.materialsSnapshot)
    ? execution.materialsSnapshot
    : [];
  const lifeMeta = EXECUTION_LIFECYCLE_META[execution.lifecycleStatus] ?? {
    label: execution.lifecycleStatus,
    tone: 'text-slate-600',
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> 返回工作台
            </button>
            {activity && onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate(`/activities/${activity.id}`)}
                className="text-xs text-blue-600 hover:underline"
              >
                查看活动时间线
              </button>
            )}
          </div>
          <h1 className="text-xl font-semibold text-slate-900">
            {project?.name} · {activity?.title}（D{execution.depth}#{execution.sequenceNo}）
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
            <span>阶段 {activity?.stageName}</span>
            <span aria-hidden="true">·</span>
            <span className={lifeMeta.tone}>
              {execution.isRevoked ? '已撤回作废' : lifeMeta.label}
            </span>
            <span aria-hidden="true">·</span>
            <span>本轮上限 {execution.scoreCap ?? '不设上限'}</span>
            {execution.rubricSnapshot.verdictRule.passScore !== undefined && (
              <>
                <span aria-hidden="true">·</span>
                <span>及格线 {execution.rubricSnapshot.verdictRule.passScore}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {submission && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-700 tabular-nums">
              <CheckCircle2 className="w-4 h-4" /> 已提交
              {submittedAtText ? `（${submittedAtText}）` : ''}
            </div>
          )}
          {!isReadOnly && (
            <button
              type="button"
              onClick={handleSubmit}
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />{' '}
              {submitting ? '正在提交...' : submission ? '重新提交' : '提交评分'}
            </button>
          )}
        </div>
      </div>

      {!isReadOnly && !submission && (
        <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">
          评分不会自动保存，请填完后提交。出分前可以修改后重新提交。
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50 text-xs text-emerald-700">
          {successMsg}
        </div>
      )}

      {/* Frozen Materials Snapshot */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-900">
            本次固化评审材料（{materials.length} 份）
          </h2>
          <span className="text-[11px] text-slate-500">
            支持线下会议交付材料与线上外链文档混合评审
          </span>
        </div>
        {materials.length === 0 ? (
          <div className="text-xs text-slate-500">
            本活动未绑定额外材料条目，请依据会议汇报与评分细则独立裁决。
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {materials.map((m) => (
              <div
                key={m.id}
                className="p-3 rounded border border-slate-200 bg-slate-50/50 flex items-start justify-between gap-3 text-xs"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-medium text-slate-900 truncate">
                      {m.title}
                      {m.versionTag && (
                        <span className="ml-2 font-mono text-slate-400">{m.versionTag}</span>
                      )}
                    </div>
                    {m.description && (
                      <div className="text-[11px] text-slate-500">{m.description}</div>
                    )}
                  </div>
                </div>
                {m.isOnline && m.onlineUrl ? (
                  <a
                    href={m.onlineUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-blue-200 bg-white text-blue-700 hover:bg-blue-50 shrink-0"
                  >
                    <ExternalLink className="w-3 h-3" /> 打开线上材料
                  </a>
                ) : (
                  <span className="text-[11px] text-slate-500 shrink-0">线下材料</span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Heterogeneous Scoring Form */}
      <RubricFormRenderer
        rubric={execution.rubricSnapshot}
        sopMarkdown={execution.sopSnapshot ?? ''}
        scoreItems={scoreItems}
        overallComment={overallComment}
        objectiveItems={objectiveItems}
        readOnly={isReadOnly}
        onChangeScoreItems={setScoreItems}
        onChangeOverallComment={setOverallComment}
      />
    </div>
  );
}
