import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bot,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  GitCompare,
  Play,
  Plus,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  HybridRubricSchema,
  parseSopAnchors,
  removeSopAnchor,
  upsertSopAnchor,
  type AggregationRule,
  type CompareOperator,
  type EvaluationMode,
  type HybridRubricDimensionDTO,
  type HybridRubricItemDTO,
  type HybridRubricSchemaDTO,
  type HybridSimulationCaseResult,
  type RubricItemType,
  type SubmissionResponsesDTO,
} from '../../../packages/rubric-core/src/index.ts';
import { RubricFormRenderer } from '../../components/sdui/RubricFormRenderer.tsx';
import { apiFetch, apiSsePost, apiUpload, formatDateTime } from '../../lib/api.ts';
import {
  AGGREGATION_RULE_LABELS,
  EVALUATION_MODE_LABELS,
  ITEM_TYPE_LABELS,
  RUBRIC_SOURCE_LABELS,
  RUBRIC_STATUS_META,
} from '../../lib/labels.ts';

interface ChatMsg {
  role: 'user' | 'assistant';
  content: string;
  appliedTools?: string[];
  errors?: string[];
}

interface Snapshot {
  name: string;
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
}

const AGGREGATIONS_BY_TYPE: Record<RubricItemType, AggregationRule[]> = {
  SCORE: ['MEAN'],
  PASS_FAIL: ['UNANIMOUS_PASS', 'MAJORITY_PASS'],
  THRESHOLD: ['AVG_THEN_COMPARE', 'UNANIMOUS_PASS', 'MAJORITY_PASS'],
  TEXT: ['COLLECT_COMMENTS'],
};

function summarizeRubricItems(schema?: HybridRubricSchemaDTO): string {
  if (!schema) return '—';
  const items = schema.dimensions.flatMap((d) => d.items);
  const counts = { SCORE: 0, PASS_FAIL: 0, THRESHOLD: 0, TEXT: 0 };
  for (const it of items) {
    counts[it.itemType] = (counts[it.itemType] ?? 0) + 1;
  }
  const parts: string[] = [];
  if (counts.SCORE) parts.push(`${counts.SCORE} 打分`);
  if (counts.PASS_FAIL) parts.push(`${counts.PASS_FAIL} 否决/通过`);
  if (counts.THRESHOLD) parts.push(`${counts.THRESHOLD} 阈值`);
  if (counts.TEXT) parts.push(`${counts.TEXT} 定性`);
  return parts.join(' · ') || '空结构';
}

function summarizeVerdictRule(schema?: HybridRubricSchemaDTO): string {
  if (!schema) return '—';
  const vr = schema.verdictRule;
  if (vr.evaluationMode === 'GATE_ONLY') return '纯红线门禁准出';
  const passPart = vr.passScore !== undefined ? `合格线 ${vr.passScore}` : '无分值线';
  const caps = schema.defaultRetryPolicy.attemptScoreCaps;
  const capPart = caps && caps.length > 0 ? ` · 封顶 [${caps.join('/')}]` : '';
  return `${vr.evaluationMode === 'HYBRID' ? '门禁+打分' : '纯打分'} · ${passPart}${capPart}`;
}

export function RubricsView({ currentUser }: { currentUser: any }) {
  const [rubrics, setRubrics] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterKeyword, setFilterKeyword] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [editingRubric, setEditingRubric] = useState<any | null>(null);
  const [showCreateModal, setShowCreateModal] = useState<{ open: boolean; cloneFrom?: any }>({
    open: false,
  });
  const [showExcelModal, setShowExcelModal] = useState(false);
  const [diffModal, setDiffModal] = useState<{ open: boolean; left?: any; right?: any }>({
    open: false,
  });
  const [error, setError] = useState<string | null>(null);

  const isBizAdmin = currentUser.platformRole === 'BIZ_ADMIN';

  const loadRubrics = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ pageSize: '100' });
      if (filterKeyword.trim()) qs.set('keyword', filterKeyword.trim());
      if (filterStatus) qs.set('status', filterStatus);
      const data = await apiFetch<{ items: any[] }>(`/rubrics?${qs.toString()}`);
      setRubrics(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载评分体系目录失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRubrics();
  }, [filterStatus]);

  const openEditor = async (rubricId: string) => {
    try {
      const detail = await apiFetch<any>(`/rubrics/${rubricId}`);
      setEditingRubric(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取评分体系详情失败');
    }
  };

  const handleArchive = async (rubricId: string) => {
    try {
      await apiFetch(`/rubrics/${rubricId}/archive`, { method: 'POST', body: JSON.stringify({}) });
      await loadRubrics();
    } catch (err) {
      setError(err instanceof Error ? err.message : '归档失败');
    }
  };

  if (editingRubric) {
    return (
      <RubricWorkshopEditor
        initialRubric={editingRubric}
        isBizAdmin={isBizAdmin}
        onClose={() => {
          setEditingRubric(null);
          void loadRubrics();
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">异构评分体系工坊</h1>
          <p className="text-xs text-slate-500 mt-1">
            支持上传旧版 Excel 评审表由 AI 自动识别 SCORE / PASS_FAIL（一票否决）/ THRESHOLD /
            TEXT，人工校准后一键生成动态评分表与确定性汇总规则。
          </p>
        </div>

        {isBizAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowExcelModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4" />
              上传 Excel AI 编译生成
            </button>
            <button
              type="button"
              onClick={() => setShowCreateModal({ open: true })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              新建手工体系草稿
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700 flex items-center justify-between">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-red-600 hover:text-red-800"
          >
            关闭
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={filterKeyword}
          onChange={(e) => setFilterKeyword(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void loadRubrics()}
          placeholder="搜索体系名称或编码..."
          className="rounded-md border border-slate-300 px-3 py-1.5 text-xs w-64"
        />
        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-xs bg-white"
        >
          <option value="">全部状态</option>
          <option value="DRAFT">草稿</option>
          <option value="PUBLISHED">已发布</option>
          <option value="ARCHIVED">已归档</option>
        </select>
        <button
          type="button"
          onClick={() => void loadRubrics()}
          className="px-3 py-1.5 rounded-md border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
        >
          查询
        </button>

        <button
          type="button"
          onClick={() =>
            setDiffModal({ open: true, left: rubrics[0], right: rubrics[1] ?? rubrics[0] })
          }
          disabled={rubrics.length < 2}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap ml-auto"
        >
          <GitCompare className="w-3.5 h-3.5" />
          版本对比
        </button>
      </div>

      {/* Directory Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">正在加载评分体系目录...</div>
        ) : rubrics.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">暂无符合条件的评分体系。</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-5 py-3">体系名称 / 编码</th>
                  <th className="px-4 py-3">版本 · 来源</th>
                  <th className="px-4 py-3">状态</th>
                  <th className="px-4 py-3">异构条目组成</th>
                  <th className="px-4 py-3">裁决与再评规则</th>
                  <th className="px-4 py-3">更新 / 发布时间</th>
                  <th className="px-5 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {rubrics.map((r) => {
                  const st = RUBRIC_STATUS_META[r.status] ?? {
                    label: r.status,
                    tone: 'text-slate-600',
                  };
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-slate-900">{r.name}</div>
                        <div className="font-mono text-[11px] text-slate-500 mt-0.5">{r.code}</div>
                      </td>
                      <td className="px-4 py-3.5 text-slate-700">
                        <span className="font-mono tabular-nums font-medium">v{r.version}</span>
                        <span className="mx-1.5 text-slate-300">·</span>
                        <span className="text-slate-500">
                          {RUBRIC_SOURCE_LABELS[r.sourceType] ?? r.sourceType}
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className={`font-medium ${st.tone}`}>{st.label}</span>
                      </td>
                      <td className="px-4 py-3.5 text-slate-600 tabular-nums">
                        {summarizeRubricItems(r.schemaJson)}
                      </td>
                      <td className="px-4 py-3.5 text-slate-600 tabular-nums">
                        {summarizeVerdictRule(r.schemaJson)}
                      </td>
                      <td className="px-4 py-3.5 font-mono tabular-nums text-slate-500">
                        {formatDateTime(r.publishedAt || r.updatedAt)}
                      </td>
                      <td className="px-5 py-3.5 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditor(r.id)}
                          className="px-2.5 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          {r.status === 'DRAFT' && isBizAdmin ? '校准与发布' : '预览与试算'}
                        </button>
                        {isBizAdmin && (
                          <button
                            type="button"
                            onClick={() => setShowCreateModal({ open: true, cloneFrom: r })}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 text-blue-700 hover:bg-blue-50 whitespace-nowrap"
                          >
                            <Copy className="w-3 h-3" />
                            克隆新草稿
                          </button>
                        )}
                        {isBizAdmin && r.status === 'PUBLISHED' && (
                          <button
                            type="button"
                            onClick={() => handleArchive(r.id)}
                            className="px-2.5 py-1 rounded border border-slate-200 text-slate-500 hover:text-red-700 hover:border-red-200 whitespace-nowrap"
                          >
                            归档
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showExcelModal && (
        <CompileExcelModal
          onClose={() => setShowExcelModal(false)}
          onCompiled={async (compiledRubric) => {
            setShowExcelModal(false);
            await loadRubrics();
            setEditingRubric(compiledRubric);
          }}
        />
      )}

      {showCreateModal.open && (
        <CreateRubricDraftModal
          cloneFrom={showCreateModal.cloneFrom}
          onClose={() => setShowCreateModal({ open: false })}
          onCreated={async (created) => {
            setShowCreateModal({ open: false });
            await loadRubrics();
            setEditingRubric(created);
          }}
        />
      )}

      {diffModal.open && (
        <VersionDiffModal
          rubrics={rubrics}
          initialLeft={diffModal.left}
          initialRight={diffModal.right}
          onClose={() => setDiffModal({ open: false })}
        />
      )}
    </div>
  );
}

function CompileExcelModal({
  onClose,
  onCompiled,
}: {
  onClose: () => void;
  onCompiled: (rubric: any) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [compiling, setCompiling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('请选择 .xlsx 评审表文件');
      return;
    }
    setCompiling(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (name.trim()) fd.append('name', name.trim());
      if (code.trim()) fd.append('code', code.trim());
      const res = await apiUpload<{
        rubric: any;
        aiInferences: string[];
        warnings: string[];
        degraded: boolean;
      }>('/rubrics/compile-excel', fd);
      onCompiled(res.rubric);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Excel AI 编译失败');
    } finally {
      setCompiling(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-600" />
            <h3 className="text-sm font-semibold text-slate-900">上传 Excel 评审表 AI 编译生成</h3>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          {error && (
            <div className="p-3 rounded border border-red-200 bg-red-50 text-red-700">{error}</div>
          )}

          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-600 leading-relaxed">
            系统将读取工作表、合并单元格与批注，自动识别数值打分、通过/一票否决、阈值比较及定性意见条目并生成初版草稿（未配置外部大模型时自动切换至确定性启发式降级编译器）。
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1.5">
              选择 Excel 评审表 (.xlsx) *
            </label>
            <label className="flex items-center justify-center gap-2 w-full rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-4 py-6 cursor-pointer hover:bg-slate-100/70">
              <Upload className="w-4 h-4 text-slate-500" />
              <span className="text-slate-700 font-medium">
                {file
                  ? `${file.name} (${(file.size / 1024).toFixed(1)} KB)`
                  : '点击选择本地 .xlsx 文件'}
              </span>
              <input
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setFile(f);
                  if (f && !name) {
                    setName(f.name.replace(/\.xlsx$/i, ''));
                  }
                }}
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">评分体系名称（选填）</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="默认取 Excel 文件名"
                className="w-full rounded-md border border-slate-300 px-3 py-1.5"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">体系编码（选填）</label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="留空自动生成编码"
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-md border border-slate-200 text-slate-600"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={compiling || !file}
              className="px-4 py-2 rounded-md bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-60"
            >
              {compiling ? '正在 AI 解析编译...' : '同步编译并进入工坊校准'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function RubricWorkshopEditor({
  initialRubric,
  isBizAdmin,
  onClose,
}: {
  initialRubric: any;
  isBizAdmin: boolean;
  onClose: () => void;
}) {
  const [rubric, setRubric] = useState<any>(initialRubric);
  const [name, setName] = useState<string>(initialRubric.name);
  const [schemaJson, setSchemaJson] = useState<HybridRubricSchemaDTO>(initialRubric.schemaJson);
  const [sopMarkdown, setSopMarkdown] = useState<string>(initialRubric.sopMarkdown ?? '');
  const [rightTab, setRightTab] = useState<'editor' | 'preview' | 'verdict'>('editor');

  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Live Preview state
  const [previewResponses, setPreviewResponses] = useState<SubmissionResponsesDTO>({ items: [] });
  const [previewComment, setPreviewComment] = useState('');

  // Simulation state
  const [simResults, setSimResults] = useState<HybridSimulationCaseResult[]>([]);
  const [simWarnings, setSimWarnings] = useState<string[]>([]);
  const [simLoading, setSimLoading] = useState(false);

  // AI Copilot state + Undo stack
  const [undoStack, setUndoStack] = useState<Snapshot[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMsg[]>([
    {
      role: 'assistant',
      content:
        '我是异构评分体系规则助手（RUBRIC_COPILOT）。您可以用自然语言直接调整合格线、一票否决门禁、阈值比较条款或增删评分条目，我会输出合法的确定性 Schema 与 SOP。',
    },
  ]);
  const [chatInput, setChatInput] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStageText, setAiStageText] = useState<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  const isDraft = rubric.status === 'DRAFT' && isBizAdmin;
  const sopMap = useMemo(() => parseSopAnchors(sopMarkdown), [sopMarkdown]);
  const schemaCheck = useMemo(() => HybridRubricSchema.safeParse(schemaJson), [schemaJson]);

  const rawMaxScoreSum = useMemo(
    () =>
      schemaJson.dimensions.reduce(
        (acc, d) =>
          acc +
          d.items
            .filter((it) => it.itemType === 'SCORE')
            .reduce((s, it) => s + Number(it.maxScore || 0), 0),
        0,
      ),
    [schemaJson],
  );

  const aiInferences: string[] = Array.isArray(rubric.sourceMetaJson?.aiInferences)
    ? rubric.sourceMetaJson.aiInferences
    : [];
  const compileDegraded = Boolean(rubric.sourceMetaJson?.degraded);

  const saveDraft = async (): Promise<any | null> => {
    setSaving(true);
    setBanner(null);
    try {
      const updated = await apiFetch<any>(`/rubrics/${rubric.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          revision: rubric.revision,
          name,
          schemaJson,
          sopMarkdown,
        }),
      });
      setRubric(updated);
      setBanner({ type: 'ok', text: `草稿已保存（修订号 r${updated.revision}）` });
      return updated;
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : '保存草稿失败' });
      return null;
    } finally {
      setSaving(false);
    }
  };

  const publishRubric = async () => {
    if (!schemaCheck.valid) {
      setBanner({
        type: 'err',
        text: `发布前请修复结构校验错误：${schemaCheck.errors.join('；')}`,
      });
      return;
    }
    setPublishing(true);
    setBanner(null);
    try {
      const saved = await apiFetch<any>(`/rubrics/${rubric.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          revision: rubric.revision,
          name,
          schemaJson,
          sopMarkdown,
        }),
      });
      const published = await apiFetch<any>(`/rubrics/${saved.id}/publish`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setRubric(published);
      setBanner({
        type: 'ok',
        text: `评分体系 v${published.version} 已正式发布，可在评审活动中选用！`,
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : '发布失败' });
    } finally {
      setPublishing(false);
    }
  };

  const runSimulation = async () => {
    setSimLoading(true);
    setBanner(null);
    try {
      const res = await apiFetch<{ warnings: string[]; results: HybridSimulationCaseResult[] }>(
        `/rubrics/${rubric.id}/simulate`,
        {
          method: 'POST',
          body: JSON.stringify({ schemaJson }),
        },
      );
      setSimResults(res.results);
      setSimWarnings(res.warnings ?? []);
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : '规则试算失败' });
    } finally {
      setSimLoading(false);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = chatInput.trim();
    if (!prompt || aiBusy) return;
    setChatInput('');
    setAiBusy(true);
    setAiStageText('正在调度规则校准助手...');
    const history = chatMessages.slice(-6).map((m) => ({ role: m.role, content: m.content }));
    setChatMessages((prev) => [...prev, { role: 'user', content: prompt }]);

    try {
      await apiSsePost(
        `/rubrics/${rubric.id}/copilot/chat`,
        {
          message: prompt,
          historyMessages: history,
          currentSchemaJson: schemaJson,
          currentSopMarkdown: sopMarkdown,
        },
        {
          onStage: (st) => {
            setAiStageText(st.detail || st.stage);
          },
          onDone: (payload) => {
            if (payload.schemaJson) {
              setUndoStack((prev) => [...prev, { name, schemaJson, sopMarkdown }]);
              setSchemaJson(payload.schemaJson);
              if (typeof payload.sopMarkdown === 'string') {
                setSopMarkdown(payload.sopMarkdown);
              }
            }
            setChatMessages((prev) => [
              ...prev,
              {
                role: 'assistant',
                content: payload.assistantMessage || '已应用规则调整。',
                appliedTools: payload.appliedTools,
                errors: payload.errors,
              },
            ]);
          },
          onError: (msg) => {
            setChatMessages((prev) => [
              ...prev,
              { role: 'assistant', content: `处理失败：${msg}` },
            ]);
          },
        },
      );
    } catch (err) {
      setChatMessages((prev) => [
        ...prev,
        { role: 'assistant', content: err instanceof Error ? err.message : '对话请求异常' },
      ]);
    } finally {
      setAiBusy(false);
      setAiStageText(null);
      window.setTimeout(() => {
        chatScrollRef.current?.scrollTo({
          top: chatScrollRef.current.scrollHeight,
          behavior: 'smooth',
        });
      }, 60);
    }
  };

  const undoLastAi = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setName(prev.name);
    setSchemaJson(prev.schemaJson);
    setSopMarkdown(prev.sopMarkdown);
    setBanner({ type: 'ok', text: '已撤销上一步 AI 修改，恢复至上一草稿快照。' });
  };

  // Visual Schema Helpers
  const updateDimensions = (nextDims: HybridRubricDimensionDTO[]) => {
    const normalized = nextDims.map((d) => {
      const scoreSum = d.items
        .filter((it) => it.itemType === 'SCORE')
        .reduce((s, it) => s + Number(it.maxScore || 0), 0);
      const hasScore = d.items.some((it) => it.itemType === 'SCORE');
      return {
        ...d,
        maxScore: hasScore ? Math.round(scoreSum * 100) / 100 : undefined,
      };
    });
    setSchemaJson({ ...schemaJson, dimensions: normalized });
  };

  const addDimension = () => {
    const idx = schemaJson.dimensions.length + 1;
    const suffix = Date.now().toString(36).toLowerCase();
    const dimId = `dim_${suffix}`;
    const itemId = `item_${suffix}`;
    const nextDim: HybridRubricDimensionDTO = {
      dimensionId: dimId,
      title: `${idx}. 新增评估维度`,
      maxScore: 10,
      items: [
        {
          itemId,
          title: '新增打分条目',
          itemType: 'SCORE',
          categoryTag: 'ARCHITECTURE',
          sopAnchor: itemId,
          aggregationRule: 'MEAN',
          maxScore: 10,
          requireCommentBelowRatio: 0.8,
        },
      ],
    };
    setSopMarkdown((prev) =>
      upsertSopAnchor(prev, itemId, '### 新增打分条目（10分）\n- 请补充评分口径与扣分依据。'),
    );
    updateDimensions([...schemaJson.dimensions, nextDim]);
  };

  const addItem = (dimIdx: number, itemType: RubricItemType = 'SCORE') => {
    const itemId = `item_${Date.now().toString(36).toLowerCase()}`;
    const newItem: HybridRubricItemDTO =
      itemType === 'PASS_FAIL'
        ? {
            itemId,
            title: '新增红线检查项',
            itemType: 'PASS_FAIL',
            categoryTag: 'SECURITY',
            sopAnchor: itemId,
            isGate: true,
            isVeto: true,
            requireCommentWhenFailed: true,
            aggregationRule: 'UNANIMOUS_PASS',
          }
        : itemType === 'THRESHOLD'
          ? {
              itemId,
              title: '新增阈值比较项',
              itemType: 'THRESHOLD',
              categoryTag: 'DELIVERY',
              sopAnchor: itemId,
              isGate: true,
              requireCommentWhenFailed: true,
              aggregationRule: 'AVG_THEN_COMPARE',
              operator: '>=',
              targetValue: 80,
              unit: '%',
            }
          : itemType === 'TEXT'
            ? {
                itemId,
                title: '新增定性评议项',
                itemType: 'TEXT',
                categoryTag: 'VALUE',
                sopAnchor: itemId,
                required: false,
                aggregationRule: 'COLLECT_COMMENTS',
              }
            : {
                itemId,
                title: '新增数值打分项',
                itemType: 'SCORE',
                categoryTag: 'ARCHITECTURE',
                sopAnchor: itemId,
                aggregationRule: 'MEAN',
                maxScore: 10,
                requireCommentBelowRatio: 0.8,
              };

    const next = schemaJson.dimensions.map((d, i) =>
      i === dimIdx ? { ...d, items: [...d.items, newItem] } : d,
    );
    setSopMarkdown((prev) =>
      upsertSopAnchor(prev, itemId, `### ${newItem.title}\n- 请填写评审细则与判定标准。`),
    );
    updateDimensions(next);
  };

  const switchItemType = (dimIdx: number, itemIdx: number, nextType: RubricItemType) => {
    const dim = schemaJson.dimensions[dimIdx];
    const old = dim.items[itemIdx];
    const base: HybridRubricItemDTO = {
      itemId: old.itemId,
      title: old.title,
      itemType: nextType,
      categoryTag: old.categoryTag,
      sopAnchor: old.sopAnchor,
      aggregationRule: AGGREGATIONS_BY_TYPE[nextType][0],
    };

    if (nextType === 'SCORE') {
      base.maxScore = old.maxScore && old.maxScore > 0 ? old.maxScore : 10;
      base.requireCommentBelowRatio = old.requireCommentBelowRatio ?? 0.8;
    } else if (nextType === 'PASS_FAIL') {
      base.isGate = old.isGate ?? true;
      base.isVeto = old.isVeto ?? false;
      base.requireCommentWhenFailed = old.requireCommentWhenFailed ?? true;
    } else if (nextType === 'THRESHOLD') {
      base.isGate = old.isGate ?? true;
      base.requireCommentWhenFailed = old.requireCommentWhenFailed ?? true;
      base.operator = old.operator ?? '>=';
      base.targetValue = old.targetValue ?? 80;
      base.unit = old.unit ?? '%';
    } else {
      base.required = old.required ?? true;
    }

    const next = schemaJson.dimensions.map((d, i) =>
      i === dimIdx ? { ...d, items: d.items.map((it, j) => (j === itemIdx ? base : it)) } : d,
    );
    updateDimensions(next);
  };

  const updateItemField = (
    dimIdx: number,
    itemIdx: number,
    patch: Partial<HybridRubricItemDTO>,
  ) => {
    const next = schemaJson.dimensions.map((d, i) =>
      i === dimIdx
        ? { ...d, items: d.items.map((it, j) => (j === itemIdx ? { ...it, ...patch } : it)) }
        : d,
    );
    updateDimensions(next);
  };

  const removeItem = (dimIdx: number, itemIdx: number) => {
    const dim = schemaJson.dimensions[dimIdx];
    if (dim.items.length <= 1) return;
    const removed = dim.items[itemIdx];
    setSopMarkdown((prev) => removeSopAnchor(prev, removed.itemId));
    const next = schemaJson.dimensions.map((d, i) =>
      i === dimIdx ? { ...d, items: d.items.filter((_, j) => j !== itemIdx) } : d,
    );
    updateDimensions(next);
  };

  const moveDimension = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= schemaJson.dimensions.length) return;
    const next = [...schemaJson.dimensions];
    [next[idx], next[target]] = [next[target], next[idx]];
    updateDimensions(next);
  };

  const removeDimension = (dimIdx: number) => {
    if (schemaJson.dimensions.length <= 1) return;
    const removed = schemaJson.dimensions[dimIdx];
    let nextSop = sopMarkdown;
    for (const it of removed.items) {
      nextSop = removeSopAnchor(nextSop, it.itemId);
    }
    setSopMarkdown(nextSop);
    updateDimensions(schemaJson.dimensions.filter((_, i) => i !== dimIdx));
  };

  const stMeta = RUBRIC_STATUS_META[rubric.status] ?? {
    label: rubric.status,
    tone: 'text-slate-600',
  };

  return (
    <div className="space-y-5">
      {/* Top Action Header */}
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回目录
          </button>
          <span className="text-slate-300">|</span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-semibold text-slate-900 truncate">{name}</span>
              <span className="font-mono text-xs text-slate-500">
                {rubric.code} · v{rubric.version}
              </span>
              <span className={`text-xs font-medium ${stMeta.tone}`}>{stMeta.label}</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums flex flex-wrap items-center gap-2">
              <span>{EVALUATION_MODE_LABELS[schemaJson.verdictRule.evaluationMode]}</span>
              <span aria-hidden="true">·</span>
              <span>数值原始满分 {rawMaxScoreSum} 分</span>
              <span aria-hidden="true">·</span>
              <span>{summarizeRubricItems(schemaJson)}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">r{rubric.revision}</span>
            </div>
          </div>
        </div>

        {isDraft && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={saveDraft}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? '保存中...' : '保存草稿'}
            </button>
            <button
              type="button"
              onClick={publishRubric}
              disabled={publishing || !schemaCheck.valid}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-emerald-600 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {publishing ? '发布中...' : '发布正式版'}
            </button>
          </div>
        )}
      </div>

      {/* AI Compilation Trace Banner (for Excel compiled rubrics) */}
      {(aiInferences.length > 0 || compileDegraded) && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-slate-900 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-blue-600" />
              Excel AI 编译推断说明
              {rubric.sourceMetaJson?.fileName
                ? `（来源：${String(rubric.sourceMetaJson.fileName)}）`
                : ''}
            </div>
            {compileDegraded && (
              <span className="text-amber-700 font-medium inline-flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                未接入外部大模型，已使用本地确定性规则引擎降级解析，请人工复核项类型与聚合策略
              </span>
            )}
          </div>
          {aiInferences.length > 0 && (
            <ul className="list-disc pl-5 text-slate-600 space-y-1">
              {aiInferences.map((inf, idx) => (
                <li key={idx}>{inf}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {banner && (
        <div
          className={`p-3 rounded-lg border text-xs ${
            banner.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {banner.text}
        </div>
      )}

      {!schemaCheck.valid && (
        <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900">
          当前草稿尚未满足发布校验：{schemaCheck.errors.join('；')}
        </div>
      )}

      {/* Two-Column Workshop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Copilot SSE Chat */}
        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-blue-600" />
              <span className="text-xs font-semibold text-slate-900">规则校准助手</span>
            </div>
            {undoStack.length > 0 && isDraft && (
              <button
                type="button"
                onClick={undoLastAi}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-300 bg-amber-50 text-[11px] font-medium text-amber-800 hover:bg-amber-100 whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                撤销上一步
              </button>
            )}
          </div>

          <div
            ref={chatScrollRef}
            className="p-4 space-y-3 max-h-[500px] overflow-y-auto bg-slate-50/40"
          >
            {chatMessages.map((m, idx) => (
              <div
                key={idx}
                className={`rounded-lg p-3 text-xs leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-blue-600 text-white ml-6'
                    : 'bg-white border border-slate-200 text-slate-800 mr-2'
                }`}
              >
                <div className="whitespace-pre-wrap">{m.content}</div>
                {m.appliedTools && m.appliedTools.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-slate-100 text-[11px] font-mono text-slate-500">
                    工具执行：{m.appliedTools.join(' -> ')}
                  </div>
                )}
                {m.errors && m.errors.length > 0 && (
                  <div className="mt-1.5 text-[11px] text-amber-800 bg-amber-50 px-2 py-1 rounded">
                    校准提醒：{m.errors.join('；')}
                  </div>
                )}
              </div>
            ))}

            {aiStageText && (
              <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-700">
                {aiStageText}
              </div>
            )}
          </div>

          <form
            onSubmit={handleSendChat}
            className="p-3 border-t border-slate-200 bg-white space-y-2"
          >
            {isDraft ? (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    '将合格线设为 85 分且第 2 次封顶 85',
                    '新增安全合规一票否决项',
                    '新增单测覆盖率 >= 85% 阈值项',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setChatInput(preset)}
                      className="text-[11px] px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    disabled={aiBusy}
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="输入修改指令，如：新增安全一票否决项..."
                    className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-100"
                  />
                  <button
                    type="submit"
                    disabled={aiBusy || !chatInput.trim()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    发送
                  </button>
                </div>
              </>
            ) : (
              <div className="text-xs text-slate-500 text-center py-1">
                当前为只读/已发布版本，请回到目录「克隆新草稿」后再通过助手编辑。
              </div>
            )}
          </form>
        </section>

        {/* Right: Visual Calibration / Live Form Preview / Verdict & Retry Simulation */}
        <section className="lg:col-span-8 space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-1.5 inline-flex gap-1">
            {[
              { id: 'editor', label: '结构与聚合规则校准' },
              { id: 'preview', label: '评分表实时预览' },
              { id: 'verdict', label: '再评政策与确定性试算' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRightTab(tab.id as any)}
                className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  rightTab === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {rightTab === 'editor' && (
            <div className="space-y-4">
              {/* General Verdict Mode Bar */}
              <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end text-xs">
                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    体系名称
                  </label>
                  <input
                    type="text"
                    disabled={!isDraft}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    评价汇总模式 (evaluationMode)
                  </label>
                  <select
                    disabled={!isDraft}
                    value={schemaJson.verdictRule.evaluationMode}
                    onChange={(e) => {
                      const mode = e.target.value as EvaluationMode;
                      setSchemaJson({
                        ...schemaJson,
                        verdictRule: {
                          ...schemaJson.verdictRule,
                          evaluationMode: mode,
                          passScore:
                            mode === 'GATE_ONLY'
                              ? undefined
                              : (schemaJson.verdictRule.passScore ?? 80),
                        },
                      });
                    }}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
                  >
                    {(['HYBRID', 'SCORE_ONLY', 'GATE_ONLY'] as EvaluationMode[]).map((m) => (
                      <option key={m} value={m}>
                        {EVALUATION_MODE_LABELS[m]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    打分步长
                  </label>
                  <select
                    disabled={!isDraft}
                    value={schemaJson.scoreStep}
                    onChange={(e) =>
                      setSchemaJson({ ...schemaJson, scoreStep: Number(e.target.value) })
                    }
                    className="w-full rounded border border-slate-300 px-2 py-1.5 bg-white"
                  >
                    <option value={0.5}>0.5</option>
                    <option value={1}>1.0</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    合格分数线
                  </label>
                  <input
                    type="number"
                    disabled={!isDraft || schemaJson.verdictRule.evaluationMode === 'GATE_ONLY'}
                    value={schemaJson.verdictRule.passScore ?? ''}
                    onChange={(e) =>
                      setSchemaJson({
                        ...schemaJson,
                        verdictRule: {
                          ...schemaJson.verdictRule,
                          passScore: e.target.value === '' ? undefined : Number(e.target.value),
                        },
                      })
                    }
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums disabled:bg-slate-50"
                  />
                </div>

                <div className="sm:col-span-12 flex flex-wrap items-center gap-5 pt-1 text-slate-700">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isDraft}
                      checked={schemaJson.requireOverallComment}
                      onChange={(e) =>
                        setSchemaJson({ ...schemaJson, requireOverallComment: e.target.checked })
                      }
                    />
                    <span>提交时强制填写综合评审意见</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isDraft}
                      checked={Boolean(schemaJson.verdictRule.normalizeToTarget)}
                      onChange={(e) =>
                        setSchemaJson({
                          ...schemaJson,
                          verdictRule: {
                            ...schemaJson.verdictRule,
                            normalizeToTarget: e.target.checked,
                            totalTargetScore: e.target.checked
                              ? (schemaJson.verdictRule.totalTargetScore ?? 100)
                              : schemaJson.verdictRule.totalTargetScore,
                          },
                        })
                      }
                    />
                    <span>折算标准化总分至 100 分（当原始打分项满分为非 100 时推荐启用）</span>
                  </label>
                </div>
              </div>

              {/* Dimensions & Heterogeneous Items */}
              {schemaJson.dimensions.map((dim, dimIdx) => (
                <div
                  key={dim.dimensionId}
                  className="bg-white border border-slate-200 rounded-lg overflow-hidden"
                >
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <input
                        type="text"
                        disabled={!isDraft}
                        value={dim.title}
                        onChange={(e) => {
                          const next = schemaJson.dimensions.map((d, i) =>
                            i === dimIdx ? { ...d, title: e.target.value } : d,
                          );
                          setSchemaJson({ ...schemaJson, dimensions: next });
                        }}
                        className="flex-1 min-w-0 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900"
                      />
                      {dim.maxScore !== undefined && (
                        <span className="text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          小计 {dim.maxScore} 分
                        </span>
                      )}
                    </div>
                    {isDraft && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => moveDimension(dimIdx, -1)}
                          className="p-1 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                          title="上移"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveDimension(dimIdx, 1)}
                          className="p-1 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                          title="下移"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={schemaJson.dimensions.length <= 1}
                          onClick={() => removeDimension(dimIdx)}
                          className="p-1 rounded border border-slate-200 bg-white text-red-600 hover:bg-red-50 disabled:opacity-40"
                          title="删除维度"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="divide-y divide-slate-100">
                    {dim.items.map((it, itemIdx) => (
                      <div key={it.itemId} className="p-4 space-y-3 text-xs">
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                          <div className="md:col-span-5">
                            <label className="block text-[11px] text-slate-500 mb-1">
                              条目名称
                            </label>
                            <input
                              type="text"
                              disabled={!isDraft}
                              value={it.title}
                              onChange={(e) =>
                                updateItemField(dimIdx, itemIdx, { title: e.target.value })
                              }
                              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                            />
                          </div>

                          <div className="md:col-span-3">
                            <label className="block text-[11px] text-slate-500 mb-1">
                              条目类型 (itemType)
                            </label>
                            <select
                              disabled={!isDraft}
                              value={it.itemType}
                              onChange={(e) =>
                                switchItemType(dimIdx, itemIdx, e.target.value as RubricItemType)
                              }
                              className="w-full rounded border border-slate-300 px-2 py-1.5 bg-white"
                            >
                              {(
                                ['SCORE', 'PASS_FAIL', 'THRESHOLD', 'TEXT'] as RubricItemType[]
                              ).map((tp) => (
                                <option key={tp} value={tp}>
                                  {ITEM_TYPE_LABELS[tp]}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="md:col-span-3">
                            <label className="block text-[11px] text-slate-500 mb-1">
                              多专家聚合策略
                            </label>
                            <select
                              disabled={!isDraft}
                              value={it.aggregationRule}
                              onChange={(e) =>
                                updateItemField(dimIdx, itemIdx, {
                                  aggregationRule: e.target.value as AggregationRule,
                                })
                              }
                              className="w-full rounded border border-slate-300 px-2 py-1.5 bg-white"
                            >
                              {AGGREGATIONS_BY_TYPE[it.itemType].map((rule) => (
                                <option key={rule} value={rule}>
                                  {AGGREGATION_RULE_LABELS[rule]}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="md:col-span-1 flex justify-end">
                            {isDraft && (
                              <button
                                type="button"
                                disabled={dim.items.length <= 1}
                                onClick={() => removeItem(dimIdx, itemIdx)}
                                className="p-1.5 rounded border border-slate-200 text-red-600 hover:bg-red-50 disabled:opacity-40"
                                title="删除条目"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Type-Specific Settings */}
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center bg-slate-50/70 rounded-md p-2.5 border border-slate-100">
                          {it.itemType === 'SCORE' && (
                            <>
                              <div className="md:col-span-3">
                                <label className="block text-[11px] text-slate-500 mb-1">
                                  满分分值
                                </label>
                                <input
                                  type="number"
                                  min={0.5}
                                  step={schemaJson.scoreStep}
                                  disabled={!isDraft}
                                  value={it.maxScore ?? 10}
                                  onChange={(e) =>
                                    updateItemField(dimIdx, itemIdx, {
                                      maxScore: Number(e.target.value),
                                    })
                                  }
                                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono tabular-nums"
                                />
                              </div>
                              <div className="md:col-span-3">
                                <label className="block text-[11px] text-slate-500 mb-1">
                                  扣分必填理由阈值
                                </label>
                                <select
                                  disabled={!isDraft}
                                  value={it.requireCommentBelowRatio ?? 0.8}
                                  onChange={(e) =>
                                    updateItemField(dimIdx, itemIdx, {
                                      requireCommentBelowRatio: Number(e.target.value),
                                    })
                                  }
                                  className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                                >
                                  <option value={0.6}>&lt; 60%</option>
                                  <option value={0.7}>&lt; 70%</option>
                                  <option value={0.8}>&lt; 80%</option>
                                  <option value={0.9}>&lt; 90%</option>
                                  <option value={1}>&lt; 100%</option>
                                </select>
                              </div>
                            </>
                          )}

                          {it.itemType === 'THRESHOLD' && (
                            <>
                              <div className="md:col-span-2">
                                <label className="block text-[11px] text-slate-500 mb-1">
                                  比较算子
                                </label>
                                <select
                                  disabled={!isDraft}
                                  value={it.operator ?? '>='}
                                  onChange={(e) =>
                                    updateItemField(dimIdx, itemIdx, {
                                      operator: e.target.value as CompareOperator,
                                    })
                                  }
                                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                                >
                                  {['>=', '>', '<=', '<', '=='].map((op) => (
                                    <option key={op} value={op}>
                                      {op}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div className="md:col-span-3">
                                <label className="block text-[11px] text-slate-500 mb-1">
                                  目标阈值
                                </label>
                                <input
                                  type="number"
                                  step="any"
                                  disabled={!isDraft}
                                  value={it.targetValue ?? 0}
                                  onChange={(e) =>
                                    updateItemField(dimIdx, itemIdx, {
                                      targetValue: Number(e.target.value),
                                    })
                                  }
                                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono tabular-nums"
                                />
                              </div>
                              <div className="md:col-span-2">
                                <label className="block text-[11px] text-slate-500 mb-1">
                                  计量单位
                                </label>
                                <input
                                  type="text"
                                  disabled={!isDraft}
                                  value={it.unit ?? ''}
                                  onChange={(e) =>
                                    updateItemField(dimIdx, itemIdx, { unit: e.target.value })
                                  }
                                  placeholder="如 ms / %"
                                  className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                                />
                              </div>
                            </>
                          )}

                          {(it.itemType === 'PASS_FAIL' || it.itemType === 'THRESHOLD') && (
                            <div className="md:col-span-5 flex flex-wrap items-center gap-4 pt-3">
                              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                                <input
                                  type="checkbox"
                                  disabled={!isDraft}
                                  checked={Boolean(it.isGate)}
                                  onChange={(e) =>
                                    updateItemField(dimIdx, itemIdx, { isGate: e.target.checked })
                                  }
                                />
                                <span>硬门禁项 (isGate)</span>
                              </label>
                              <label className="inline-flex items-center gap-1.5 cursor-pointer text-red-700 font-medium">
                                <input
                                  type="checkbox"
                                  disabled={!isDraft}
                                  checked={Boolean(it.isVeto)}
                                  onChange={(e) =>
                                    updateItemField(dimIdx, itemIdx, {
                                      isVeto: e.target.checked,
                                      isGate: e.target.checked ? true : it.isGate,
                                    })
                                  }
                                />
                                <span>一票否决 (isVeto)</span>
                              </label>
                            </div>
                          )}

                          {it.itemType === 'TEXT' && (
                            <div className="md:col-span-6 flex items-center gap-4">
                              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                                <input
                                  type="checkbox"
                                  disabled={!isDraft}
                                  checked={it.required !== false}
                                  onChange={(e) =>
                                    updateItemField(dimIdx, itemIdx, { required: e.target.checked })
                                  }
                                />
                                <span>专家提交时必填该定性意见</span>
                              </label>
                            </div>
                          )}
                        </div>

                        {/* SOP Editor */}
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">
                            评分口径说明 SOP（锚点 <span className="font-mono">{it.sopAnchor}</span>
                            ）
                          </label>
                          <textarea
                            rows={2}
                            disabled={!isDraft}
                            value={sopMap[it.sopAnchor] ?? ''}
                            onChange={(e) =>
                              setSopMarkdown((prev) =>
                                upsertSopAnchor(prev, it.sopAnchor, e.target.value),
                              )
                            }
                            placeholder="填写专家评阅时的参考标准与扣分/否决依据..."
                            className="w-full rounded border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700"
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  {isDraft && (
                    <div className="px-4 py-2.5 bg-slate-50/70 border-t border-slate-100 flex flex-wrap items-center gap-3 text-xs">
                      <span className="text-slate-500">新增评估项：</span>
                      <button
                        type="button"
                        onClick={() => addItem(dimIdx, 'SCORE')}
                        className="text-blue-700 hover:underline font-medium"
                      >
                        + 打分项 (SCORE)
                      </button>
                      <button
                        type="button"
                        onClick={() => addItem(dimIdx, 'PASS_FAIL')}
                        className="text-red-700 hover:underline font-medium"
                      >
                        + 一票否决 / 通过项 (PASS_FAIL)
                      </button>
                      <button
                        type="button"
                        onClick={() => addItem(dimIdx, 'THRESHOLD')}
                        className="text-amber-700 hover:underline font-medium"
                      >
                        + 数值阈值项 (THRESHOLD)
                      </button>
                      <button
                        type="button"
                        onClick={() => addItem(dimIdx, 'TEXT')}
                        className="text-slate-700 hover:underline font-medium"
                      >
                        + 定性意见项 (TEXT)
                      </button>
                    </div>
                  )}
                </div>
              ))}

              {isDraft && (
                <button
                  type="button"
                  onClick={addDimension}
                  className="w-full py-2.5 rounded-lg border border-dashed border-slate-300 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                >
                  + 新增一级评估维度
                </button>
              )}
            </div>
          )}

          {rightTab === 'preview' && (
            <RubricFormRenderer
              rubric={schemaJson}
              sopMarkdown={sopMarkdown}
              responses={previewResponses}
              overallComment={previewComment}
              previewMode
              onChangeResponses={setPreviewResponses}
              onChangeOverallComment={setPreviewComment}
            />
          )}

          {rightTab === 'verdict' && (
            <div className="space-y-4">
              {/* Default Retry Policy Editor */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
                <h3 className="text-sm font-semibold text-slate-900">
                  默认再评政策与满分封顶 (defaultRetryPolicy)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
                  <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isDraft}
                      checked={schemaJson.defaultRetryPolicy.allowRetry}
                      onChange={(e) =>
                        setSchemaJson({
                          ...schemaJson,
                          defaultRetryPolicy: {
                            ...schemaJson.defaultRetryPolicy,
                            allowRetry: e.target.checked,
                          },
                        })
                      }
                    />
                    <span>未通过后允许发起再评</span>
                  </label>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      最大尝试次数（留空则不限次数）
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      disabled={!isDraft || !schemaJson.defaultRetryPolicy.allowRetry}
                      value={schemaJson.defaultRetryPolicy.maxAttempts ?? ''}
                      onChange={(e) => {
                        const val = e.target.value.trim();
                        setSchemaJson({
                          ...schemaJson,
                          defaultRetryPolicy: {
                            ...schemaJson.defaultRetryPolicy,
                            maxAttempts: val === '' ? null : Number(val),
                          },
                        });
                      }}
                      placeholder="不限制"
                      className="w-full rounded border border-slate-300 px-3 py-1.5 font-mono disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      各次满分封顶（逗号分隔，如 100, 90, 85）
                    </label>
                    <input
                      type="text"
                      disabled={!isDraft}
                      value={(schemaJson.defaultRetryPolicy.attemptScoreCaps ?? []).join(', ')}
                      onChange={(e) => {
                        const nums = e.target.value
                          .split(/[,，\s]+/)
                          .map((s) => Number(s.trim()))
                          .filter((n) => Number.isFinite(n) && n > 0);
                        setSchemaJson({
                          ...schemaJson,
                          defaultRetryPolicy: {
                            ...schemaJson.defaultRetryPolicy,
                            attemptScoreCaps: nums,
                          },
                        });
                      }}
                      placeholder="例如 100, 90, 85"
                      className="w-full rounded border border-slate-300 px-3 py-1.5 font-mono"
                    />
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-slate-500">
                    基于当前编辑态 Schema
                    运行多场景确定性模拟（覆盖全项通过、一票否决/阈值拦截、低分再评与终局状态）。
                  </span>
                  <button
                    type="button"
                    disabled={simLoading || !schemaCheck.valid}
                    onClick={runSimulation}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {simLoading ? '试算中...' : '运行确定性沙箱试算'}
                  </button>
                </div>
              </div>

              {simWarnings.length > 0 && (
                <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-800">
                  校验提示：{simWarnings.join('；')}
                </div>
              )}

              {simResults.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-5 py-3 border-b border-slate-200 text-xs font-semibold text-slate-900">
                    确定性沙箱试算报告
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                          <th className="px-4 py-2.5">试算场景</th>
                          <th className="px-3 py-2.5">尝试深度</th>
                          <th className="px-3 py-2.5">门禁检查</th>
                          <th className="px-3 py-2.5">折算 / 封顶得分</th>
                          <th className="px-4 py-2.5">三态判定 (Outcome)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {simResults.map((s, idx) => (
                          <tr key={idx}>
                            <td className="px-4 py-2.5 text-slate-900 font-medium">{s.label}</td>
                            <td className="px-3 py-2.5 font-mono tabular-nums">第 {s.depth} 次</td>
                            <td className="px-3 py-2.5">
                              <span
                                className={
                                  s.verdict.gatePassed
                                    ? 'text-emerald-700'
                                    : 'text-red-700 font-medium'
                                }
                              >
                                {s.verdict.gatePassed
                                  ? '门禁全通过'
                                  : `未过 ${s.verdict.failedGateItemIds.length} 项`}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 font-mono tabular-nums">
                              {s.verdict.finalScore !== null
                                ? `${s.verdict.normalizedScore} -> ${s.verdict.finalScore}${s.verdict.capped ? ' (封顶)' : ''}`
                                : '不计总分'}
                            </td>
                            <td className="px-4 py-2.5 font-semibold">
                              <span
                                className={
                                  s.verdict.outcome === 'PASSED'
                                    ? 'text-emerald-700'
                                    : s.verdict.outcome === 'FAILED_RETRYABLE'
                                      ? 'text-amber-700'
                                      : 'text-red-700'
                                }
                              >
                                {s.verdict.outcome}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function CreateRubricDraftModal({
  cloneFrom,
  onClose,
  onCreated,
}: {
  cloneFrom?: any;
  onClose: () => void;
  onCreated: (created: any) => void;
}) {
  const [code, setCode] = useState(cloneFrom?.code ?? '');
  const [name, setName] = useState(
    cloneFrom ? `${cloneFrom.name}（新修订）` : '自定义混合评审体系',
  );
  const [version, setVersion] = useState(cloneFrom ? suggestNextVersion(cloneFrom.version) : '1.0');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const created = await apiFetch<any>('/rubrics', {
        method: 'POST',
        body: JSON.stringify({
          code: code.trim() ? code.trim().toUpperCase() : undefined,
          name: name.trim(),
          version: version.trim(),
          cloneFromId: cloneFrom?.id,
        }),
      });
      onCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建草稿失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            {cloneFrom
              ? `基于 ${cloneFrom.code} v${cloneFrom.version} 克隆新草稿`
              : '新建手工评分体系草稿'}
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          {error && (
            <div className="p-3 rounded border border-red-200 bg-red-50 text-red-700">{error}</div>
          )}
          <div>
            <label className="block font-medium text-slate-700 mb-1">体系名称 *</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">体系编码</label>
              <input
                type="text"
                disabled={Boolean(cloneFrom)}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="留空自动生成"
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">版本号 *</label>
              <input
                type="text"
                required
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-md border border-slate-200 text-slate-600"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2 rounded-md bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-60"
            >
              {loading ? '创建中...' : '创建并进入工坊'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function VersionDiffModal({
  rubrics,
  initialLeft,
  initialRight,
  onClose,
}: {
  rubrics: any[];
  initialLeft?: any;
  initialRight?: any;
  onClose: () => void;
}) {
  const [leftId, setLeftId] = useState(initialLeft?.id ?? '');
  const [rightId, setRightId] = useState(initialRight?.id ?? '');
  const left = rubrics.find((s) => s.id === leftId);
  const right = rubrics.find((s) => s.id === rightId);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">评分体系版本对比</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <select
              value={leftId}
              onChange={(e) => setLeftId(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-2 bg-white"
            >
              {rubrics.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · v{s.version} ({RUBRIC_STATUS_META[s.status]?.label ?? s.status})
                </option>
              ))}
            </select>
            <select
              value={rightId}
              onChange={(e) => setRightId(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-2 bg-white"
            >
              {rubrics.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · v{s.version} ({RUBRIC_STATUS_META[s.status]?.label ?? s.status})
                </option>
              ))}
            </select>
          </div>

          {left && right && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[left, right].map((s, idx) => (
                <div
                  key={s.id + idx}
                  className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/50"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      {s.name} (v{s.version})
                    </span>
                    <span className="font-mono text-slate-500">{s.code}</span>
                  </div>
                  <div className="text-slate-600 tabular-nums">
                    {summarizeVerdictRule(s.schemaJson)}
                  </div>
                  <div className="space-y-2">
                    {(s.schemaJson?.dimensions ?? []).map((d: HybridRubricDimensionDTO) => (
                      <div
                        key={d.dimensionId}
                        className="bg-white border border-slate-200 rounded p-2.5"
                      >
                        <div className="font-medium text-slate-900 flex justify-between">
                          <span>{d.title}</span>
                          {d.maxScore !== undefined && (
                            <span className="font-mono">{d.maxScore}分</span>
                          )}
                        </div>
                        <ul className="mt-1.5 space-y-1 text-slate-600">
                          {d.items.map((it) => (
                            <li key={it.itemId} className="flex justify-between gap-2">
                              <span className="truncate">
                                {it.title}
                                {it.isVeto ? ' [否决]' : it.isGate ? ' [门禁]' : ''}
                              </span>
                              <span className="font-mono tabular-nums shrink-0">
                                {it.itemType === 'SCORE'
                                  ? `${it.maxScore}分`
                                  : it.itemType === 'THRESHOLD'
                                    ? `${it.operator}${it.targetValue}${it.unit ?? ''}`
                                    : it.itemType}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function suggestNextVersion(v: string): string {
  const parts = v.split('.').map((n) => Number(n));
  if (parts.length >= 2 && parts.every((n) => !Number.isNaN(n))) {
    parts[1] += 1;
    return parts.join('.');
  }
  return `${v}-next`;
}
