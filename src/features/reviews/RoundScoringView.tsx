import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Download, FileText, Save, Send } from 'lucide-react';
import {
  AiSuggestionSlot,
  DocumentPreviewSlot,
  RubricFormRenderer,
} from '../../components/sdui/RubricFormRenderer.tsx';
import { apiFetch, formatBytes } from '../../lib/api.ts';
import type { SubmissionScoresDTO } from '../../../packages/rubric-core/src/index.ts';

interface RoundScoringViewProps {
  roundId: string;
  onBack: () => void;
}

export function RoundScoringView({ roundId, onBack }: RoundScoringViewProps) {
  const [roundInfo, setRoundInfo] = useState<any | null>(null);
  const [submission, setSubmission] = useState<any | null>(null);
  const [rubric, setRubric] = useState<any | null>(null);
  const [scores, setScores] = useState<SubmissionScoresDTO>({ dimensions: [] });
  const [overallComment, setOverallComment] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingDraft, setSavingDraft] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const debounceRef = useRef<number | null>(null);
  const hydratedRef = useRef(false);

  useEffect(() => {
    setLoading(true);
    setError(null);
    Promise.all([
      apiFetch<any>(`/rounds/${roundId}`),
      apiFetch<any>(`/rounds/${roundId}/submissions/me`),
    ])
      .then(([rInfo, mySub]) => {
        setRoundInfo(rInfo);
        setSubmission(mySub.submission);
        setRubric(mySub.rubric);
        setScores(mySub.submission.scoresJson);
        setOverallComment(mySub.submission.overallComment ?? '');
        hydratedRef.current = true;
      })
      .catch((err) => setError(err instanceof Error ? err.message : '加载评分表失败'))
      .finally(() => setLoading(false));
  }, [roundId]);

  // 1.5s debounced auto-save draft while DRAFT and SCORING
  useEffect(() => {
    if (!hydratedRef.current || !submission || submission.status !== 'DRAFT' || roundInfo?.status !== 'SCORING') {
      return;
    }
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      void saveDraft(scores, overallComment, true);
    }, 1500);

    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [scores, overallComment]);

  const saveDraft = async (nextScores: SubmissionScoresDTO, nextComment: string, silent = false) => {
    setSavingDraft(true);
    try {
      const updated = await apiFetch<any>(`/rounds/${roundId}/submissions/me/draft`, {
        method: 'PUT',
        body: JSON.stringify({ scores: nextScores, overallComment: nextComment }),
      });
      setSubmission(updated);
      setLastSavedAt(new Date().toLocaleTimeString('zh-CN'));
      if (!silent) setSuccessMsg('草稿已保存');
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : '保存草稿失败');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleSubmit = async () => {
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const submitted = await apiFetch<any>(`/rounds/${roundId}/submissions/me/submit`, {
        method: 'POST',
        body: JSON.stringify({ scores, overallComment }),
      });
      setSubmission(submitted);
      setSuccessMsg('评分已正式提交！业务管理员出分后结果将对项目组公开。');
    } catch (err) {
      setError(err instanceof Error ? err.message : '提交评分失败');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <div className="p-8 text-xs text-slate-400">正在加载评审材料与评分表...</div>;
  }

  if (!roundInfo || !rubric) {
    return (
      <div className="space-y-4">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-xs text-slate-600">
          <ArrowLeft className="w-4 h-4" /> 返回
        </button>
        <div className="p-4 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">{error ?? '无权访问'}</div>
      </div>
    );
  }

  const isReadOnly = roundInfo.status !== 'SCORING' || submission?.status === 'SUBMITTED';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900">
            <ArrowLeft className="w-3.5 h-3.5" /> 返回工作台
          </button>
          <h1 className="text-xl font-semibold text-slate-900">
            {roundInfo.projectName} · {roundInfo.taskTitle}（第 {roundInfo.roundNo} 次评审）
          </h1>
          <div className="text-xs text-slate-500 tabular-nums">
            节点 {roundInfo.stageName} · 模板 {rubric.name} ({rubric.version}) · 本次满分阈值 {roundInfo.scoreCap} 分 · 合格线 {roundInfo.passScore} 分
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isReadOnly && (
            <>
              <span className="text-[11px] text-slate-400 tabular-nums">
                {savingDraft ? '正在自动保存...' : lastSavedAt ? `草稿已于 ${lastSavedAt} 保存` : '支持自动保存'}
              </span>
              <button
                type="button"
                onClick={() => saveDraft(scores, overallComment, false)}
                disabled={savingDraft}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Save className="w-3.5 h-3.5" /> 暂存草稿
              </button>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" /> {submitting ? '正在提交...' : '提交评分'}
              </button>
            </>
          )}
          {submission?.status === 'SUBMITTED' && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="w-4 h-4" /> 已提交（总分 {submission.totalScore}）
            </div>
          )}
        </div>
      </div>

      {submission?.lastReturnReason && submission?.status === 'DRAFT' && (
        <div className="p-4 rounded-lg border border-amber-300 bg-amber-50 text-xs text-amber-900">
          <span className="font-semibold">本评分曾被业务管理员退回修改：</span>
          {submission.lastReturnReason}
        </div>
      )}

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">{error}</div>}
      {successMsg && <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50 text-xs text-emerald-700">{successMsg}</div>}

      {/* Round Artifacts & V2 Slots */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="text-xs font-semibold text-slate-900">本次锁定评审材料（{roundInfo.artifacts.length} 份）</div>
          <div className="space-y-2">
            {roundInfo.artifacts.map((a: any) => (
              <div key={a.artifactId} className="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-slate-100 last:border-0">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate text-slate-800">{a.fileName}</span>
                </div>
                <a
                  href={`/api/v1/artifacts/${a.artifactId}/download`}
                  className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-800 shrink-0"
                >
                  <Download className="w-3.5 h-3.5" /> {formatBytes(a.fileSizeBytes)}
                </a>
              </div>
            ))}
          </div>
        </div>
        <DocumentPreviewSlot />
        <AiSuggestionSlot />
      </div>

      {/* SDUI Scoring Form */}
      <RubricFormRenderer
        rubric={rubric.schemaJson}
        sopMarkdown={rubric.sopMarkdown}
        scores={scores}
        overallComment={overallComment}
        readOnly={isReadOnly}
        onChangeScores={setScores}
        onChangeOverallComment={setOverallComment}
      />
    </div>
  );
}
