import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bot,
  GitCompare,
  Play,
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
  describeItemRule,
  itemMaxScore,
  parseSopAnchors,
  removeSopAnchor,
  upsertSopAnchor,
  type FormulaIssueDTO,
  type HybridRubricDimensionDTO,
  type HybridRubricItemDTO,
  type HybridRubricSchemaDTO,
  type HybridSimulationCaseResult,
  type ItemScoreDTO,
  type ScoringMethodDTO,
  type ScoringMethodType,
} from '../../../packages/rubric-core/src/index.ts';
import { RubricFormRenderer } from '../../components/sdui/RubricFormRenderer.tsx';
import { ObjectiveItemEditor, defaultObjectiveScoring } from './ObjectiveItemEditor.tsx';
import { apiFetch, apiSsePost, apiUpload, formatDateTime } from '../../lib/api.ts';
import { confirmLeave, useUnsavedGuard } from '../../lib/unsaved.ts';
import {
  EXECUTION_OUTCOME_META,
  PASS_VOTE_RULE_LABELS,
  RUBRIC_SOURCE_LABELS,
  SCORING_METHOD_LABELS,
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

/** 切换计分方式时的默认设置；能沿用的旧设置尽量沿用 */
function defaultScoring(method: ScoringMethodType, old?: ScoringMethodDTO): ScoringMethodDTO {
  switch (method) {
    case 'EXPERT_SCORE':
      return {
        method,
        maxScore: old && 'maxScore' in old && old.maxScore && old.maxScore > 0 ? old.maxScore : 10,
        requireCommentBelowRatio: 0.8,
      };
    case 'EXPERT_PASS':
      return { method, voteRule: 'UNANIMOUS', requireCommentWhenFailed: true };
    case 'EXPERT_COMMENT':
      return { method };
    case 'OBJECTIVE':
      return defaultObjectiveScoring();
  }
}

function summarizeRubricItems(schema?: HybridRubricSchemaDTO): string {
  if (!schema) return '—';
  const items = schema.dimensions.flatMap((d) => d.items);
  const counts: Record<string, number> = {};
  let bonus = 0;
  for (const it of items) {
    counts[it.scoring.method] = (counts[it.scoring.method] ?? 0) + 1;
    if (it.bonus) bonus += 1;
  }
  const parts: string[] = [];
  for (const m of ['EXPERT_SCORE', 'EXPERT_PASS', 'EXPERT_COMMENT', 'OBJECTIVE']) {
    if (counts[m]) parts.push(`${counts[m]} ${SCORING_METHOD_LABELS[m]}`);
  }
  if (bonus) parts.push(`含 ${bonus} 加分项`);
  return parts.join(' · ') || '空结构';
}

function summarizeVerdictRule(schema?: HybridRubricSchemaDTO): string {
  if (!schema) return '—';
  const vr = schema.verdictRule;
  const passPart = vr.passScore !== undefined ? `及格线 ${vr.passScore}` : '只看通过项';
  const caps = schema.defaultRetryPolicy.attemptScoreCaps;
  const capPart = caps && caps.length > 0 ? ` · 各轮上限 [${caps.join('/')}]` : '';
  return `${passPart}${capPart}`;
}

/** 版本状态：完成的可被任何评审选用；编辑中的只属于产生它的评审 */
function versionStatus(v: { completed: boolean }) {
  return v.completed
    ? { label: '完成', tone: 'text-emerald-700' }
    : { label: '编辑中', tone: 'text-amber-700' };
}

/**
 * v7.3：评分模型目录（只看）。每个评分模型列出全部版本；修改、导入与确认都在评审页里进行。
 */
export function RubricsView({ currentUser: _currentUser }: { currentUser: any }) {
  const [models, setModels] = useState<RubricModelRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterKeyword, setFilterKeyword] = useState('');
  const [viewing, setViewing] = useState<any | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadRubrics = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ pageSize: '50' });
      if (filterKeyword.trim()) qs.set('keyword', filterKeyword.trim());
      const data = await apiFetch<{ items: RubricModelRow[] }>(`/rubrics?${qs.toString()}`);
      setModels(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载评分模型目录失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRubrics();
  }, []);

  const openViewer = async (rubricId: string) => {
    try {
      setViewing(await apiFetch<any>(`/rubrics/${rubricId}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取评分模型失败');
    }
  };

  const versionOptions = models.flatMap((m) =>
    m.versions.map((v) => ({
      id: v.id,
      label: `${m.name}（${m.code}）v${v.version} · ${versionStatus(v).label}`,
    })),
  );

  if (viewing) {
    return (
      <RubricWorkshop
        initialRubric={viewing}
        editable={false}
        closeLabel="返回目录"
        onClose={() => {
          setViewing(null);
          void loadRubrics();
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">评分模型</h1>
        <p className="text-xs text-slate-500 mt-1">
          评分模型只有内容和版本号。评审开评后它用的版本即为「完成」，之后可被其他评审选用；
          修改、从 Excel 导入与确认都在评审页里进行，修改时会生成同一模型的新版本。
        </p>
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

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={filterKeyword}
          onChange={(e) => setFilterKeyword(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void loadRubrics()}
          placeholder="搜索模型名称或编码..."
          className="rounded-md border border-slate-300 px-3 py-1.5 text-xs w-64"
        />
        <button
          type="button"
          onClick={() => void loadRubrics()}
          className="px-3 py-1.5 rounded-md border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
        >
          查询
        </button>
        <button
          type="button"
          onClick={() => setDiffOpen(true)}
          disabled={versionOptions.length < 2}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap ml-auto"
        >
          <GitCompare className="w-3.5 h-3.5" />
          版本对比
        </button>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">正在加载评分模型目录...</div>
        ) : models.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">暂无符合条件的评分模型。</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-5 py-3">模型名称 / 编码</th>
                  <th className="px-4 py-3">版本</th>
                  <th className="px-4 py-3">状态 · 来源</th>
                  <th className="px-4 py-3">在用评审</th>
                  <th className="px-4 py-3">完成 / 更新时间</th>
                  <th className="px-5 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {models.flatMap((m) =>
                  m.versions.map((v, idx) => {
                    const st = versionStatus(v);
                    return (
                      <tr key={v.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3">
                          {idx === 0 ? (
                            <>
                              <div className="font-medium text-slate-900">{m.name}</div>
                              <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                                {m.code}
                              </div>
                            </>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums font-medium text-slate-700">
                          v{v.version}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`font-medium ${st.tone}`}>{st.label}</span>
                          <span className="mx-1.5 text-slate-300">·</span>
                          <span className="text-slate-500">
                            {RUBRIC_SOURCE_LABELS[v.sourceType] ?? v.sourceType}
                          </span>
                        </td>
                        <td className="px-4 py-3 tabular-nums text-slate-600">
                          {v.usedByReviewCount}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-slate-500">
                          {formatDateTime(v.completedAt || v.updatedAt)}
                        </td>
                        <td className="px-5 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void openViewer(v.id)}
                            className="px-2.5 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            查看与试算
                          </button>
                        </td>
                      </tr>
                    );
                  }),
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {diffOpen && <VersionDiffModal options={versionOptions} onClose={() => setDiffOpen(false)} />}
    </div>
  );
}

export interface RubricModelRow {
  code: string;
  name: string;
  versions: Array<{
    id: string;
    version: number;
    completed: boolean;
    completedAt: string | null;
    ownerReviewId: string | null;
    sourceType: string;
    updatedAt: string;
    usedByReviewCount: number;
  }>;
}

export function CompileExcelModal({
  uploadUrl,
  onClose,
  onCompiled,
}: {
  uploadUrl: string;
  onClose: () => void;
  onCompiled: (result: { rubric: any; formulaErrors?: unknown[] }) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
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
      const res = await apiUpload<{
        rubric: any;
        aiInferences: string[];
        warnings: string[];
        degraded: boolean;
        formulaErrors?: unknown[];
      }>(uploadUrl, fd);
      onCompiled(res);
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
            <h3 className="text-sm font-semibold text-slate-900">从 Excel 评分表导入评分模型</h3>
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
            系统读取工作表、合并单元格与批注，识别打分、通过、客观项与意见项，生成一个新的评分模型（第
            1 版，编辑中，归本评审）。客观项由 AI
            选公式模型并写出公式，请逐项检查后确认。未配置大模型时使用本地规则解析。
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

          <div>
            <label className="block font-medium text-slate-700 mb-1">评分模型名称（选填）</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="默认取 Excel 文件名"
              className="w-full rounded-md border border-slate-300 px-3 py-1.5"
            />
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
              {compiling ? '正在解析...' : '导入并替换评审的评分模型'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export interface RubricSavePayload {
  name: string;
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
}

/**
 * 评分模型工作台：查看、试算；editable 时可修改（由所在评审保存）与使用 AI 调整。
 * AI 只给出建议并应用到页面上，保存才写入。
 */
export function RubricWorkshop({
  initialRubric,
  editable,
  onClose,
  closeLabel = '返回',
  onSave,
  copilotUrl,
  headerSlot,
}: {
  initialRubric: any;
  editable: boolean;
  onClose: () => void;
  closeLabel?: string;
  /** 保存：返回保存后的评分模型（第一次修改时是新版本） */
  onSave?: (payload: RubricSavePayload) => Promise<any>;
  copilotUrl?: string;
  /** 头部右侧附加内容（如评审的确认按钮） */
  headerSlot?: React.ReactNode;
}) {
  const [rubric, setRubric] = useState<any>(initialRubric);
  const [name, setName] = useState<string>(initialRubric.name);
  const [schemaJson, setSchemaJson] = useState<HybridRubricSchemaDTO>(initialRubric.schemaJson);
  const [sopMarkdown, setSopMarkdown] = useState<string>(initialRubric.sopMarkdown ?? '');
  const [rightTab, setRightTab] = useState<'editor' | 'preview' | 'verdict'>('editor');

  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Live Preview state
  const [previewItems, setPreviewItems] = useState<ItemScoreDTO[]>([]);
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
        '我是评分模型助手。可以用一句话调整及格线、通过项、客观项公式或增删评估项。客观项我会先选公式模型再写公式，公式不做自检，请在页面上逐项检查；我的修改只应用到页面，保存才写入。',
    },
  ]);
  const [chatInput, setChatInput] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStageText, setAiStageText] = useState<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  const isDraft = editable && !!onSave;
  // 与最近一次保存（或打开时）的内容不同即为未保存
  const dirty =
    isDraft &&
    (name !== rubric.name ||
      sopMarkdown !== (rubric.sopMarkdown ?? '') ||
      JSON.stringify(schemaJson) !== JSON.stringify(rubric.schemaJson));
  useUnsavedGuard(dirty);
  const sopMap = useMemo(() => parseSopAnchors(sopMarkdown), [sopMarkdown]);
  // 保存允许公式有错误：结构错误挡保存，公式错误在确认时挡。
  const schemaCheck = useMemo(
    () => HybridRubricSchema.safeParse(schemaJson, { allowFormulaErrors: true }),
    [schemaJson],
  );

  // 总满分 = 非加分计分项满分之和（加分项的满分不计入）
  const rawMaxScoreSum = useMemo(
    () =>
      schemaJson.dimensions.reduce(
        (acc, d) =>
          acc +
          d.items.filter((it) => !it.bonus).reduce((s, it) => s + Number(itemMaxScore(it) ?? 0), 0),
        0,
      ),
    [schemaJson],
  );
  const hasScoreItems = useMemo(
    () =>
      schemaJson.dimensions.some((d) =>
        d.items.some((it) => !it.bonus && itemMaxScore(it) !== undefined),
      ),
    [schemaJson],
  );

  const aiInferences: string[] = Array.isArray(rubric.sourceMetaJson?.aiInferences)
    ? rubric.sourceMetaJson.aiInferences
    : [];
  const compileDegraded = Boolean(rubric.sourceMetaJson?.degraded);

  const saveDraft = async (): Promise<any | null> => {
    if (!onSave) return null;
    setSaving(true);
    setBanner(null);
    try {
      const updated = await onSave({
        name,
        schemaJson,
        sopMarkdown,
      });
      setRubric(updated);
      setBanner({
        type: 'ok',
        text: `已保存为 v${updated.version}${
          schemaCheck.formulaErrors.length > 0
            ? `，还有 ${schemaCheck.formulaErrors.length} 个公式有错误，确认前须改正`
            : ''
        }`,
      });
      return updated;
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : '保存失败' });
      return null;
    } finally {
      setSaving(false);
    }
  };

  const runSimulation = async () => {
    setSimLoading(true);
    setBanner(null);
    try {
      const res = await apiFetch<{
        warnings: string[];
        formulaErrors: FormulaIssueDTO[];
        results: HybridSimulationCaseResult[];
      }>(`/rubrics/${rubric.id}/simulate`, {
        method: 'POST',
        body: JSON.stringify({ schemaJson }),
      });
      setSimResults(res.results);
      setSimWarnings([
        ...(res.warnings ?? []),
        ...(res.formulaErrors ?? []).map((f) => `「${f.title}」公式有错误：${f.message}`),
      ]);
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : '规则试算失败' });
    } finally {
      setSimLoading(false);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = chatInput.trim();
    if (!prompt || aiBusy || !copilotUrl) return;
    setChatInput('');
    setAiBusy(true);
    setAiStageText('正在调度规则校准助手...');
    const history = chatMessages.slice(-6).map((m) => ({ role: m.role, content: m.content }));
    setChatMessages((prev) => [...prev, { role: 'user', content: prompt }]);

    try {
      await apiSsePost(
        copilotUrl,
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
                content: `${payload.assistantMessage || '已按指令调整。'}（尚未保存，检查后点保存）`,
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
      const scored = d.items.filter((it) => !it.bonus && itemMaxScore(it) !== undefined);
      const scoreSum = scored.reduce((s, it) => s + Number(itemMaxScore(it) ?? 0), 0);
      return {
        ...d,
        maxScore: scored.length > 0 ? Math.round(scoreSum * 100) / 100 : undefined,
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
          title: '新增计分项',
          categoryTag: 'ARCHITECTURE',
          sopAnchor: itemId,
          scoring: defaultScoring('EXPERT_SCORE'),
        },
      ],
    };
    setSopMarkdown((prev) =>
      upsertSopAnchor(prev, itemId, '### 新增计分项（10分）\n- 请补充评分口径与扣分依据。'),
    );
    updateDimensions([...schemaJson.dimensions, nextDim]);
  };

  const NEW_ITEM_TITLES: Record<ScoringMethodType, string> = {
    EXPERT_SCORE: '新增主观计分项',
    EXPERT_PASS: '新增主观通过项',
    EXPERT_COMMENT: '新增主观意见项',
    OBJECTIVE: '新增客观比较项',
  };

  const addItem = (dimIdx: number, method: ScoringMethodType = 'EXPERT_SCORE', bonus = false) => {
    const itemId = `item_${Date.now().toString(36).toLowerCase()}`;
    const newItem: HybridRubricItemDTO = {
      itemId,
      title: bonus ? '新增加分项' : NEW_ITEM_TITLES[method],
      categoryTag: 'GENERAL',
      sopAnchor: itemId,
      ...(bonus ? { bonus: true } : {}),
      scoring: bonus
        ? { method: 'EXPERT_SCORE', maxScore: 5, requireCommentBelowRatio: 0 }
        : defaultScoring(method),
    };

    const next = schemaJson.dimensions.map((d, i) =>
      i === dimIdx ? { ...d, items: [...d.items, newItem] } : d,
    );
    setSopMarkdown((prev) =>
      upsertSopAnchor(prev, itemId, `### ${newItem.title}\n- 请填写评审细则与判定标准。`),
    );
    updateDimensions(next);
  };

  const switchScoringMethod = (dimIdx: number, itemIdx: number, method: ScoringMethodType) => {
    const old = schemaJson.dimensions[dimIdx].items[itemIdx];
    const nextItem: HybridRubricItemDTO = {
      ...old,
      scoring: defaultScoring(method, old.scoring),
    };
    // 加分项只能是计分项
    if (method !== 'EXPERT_SCORE') delete nextItem.bonus;
    const next = schemaJson.dimensions.map((d, i) =>
      i === dimIdx ? { ...d, items: d.items.map((it, j) => (j === itemIdx ? nextItem : it)) } : d,
    );
    updateDimensions(next);
  };

  const updateScoring = (dimIdx: number, itemIdx: number, scoring: ScoringMethodDTO) => {
    updateItemField(dimIdx, itemIdx, { scoring });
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

  const stMeta = rubric.completedAt
    ? { label: '完成', tone: 'text-emerald-700' }
    : { label: '编辑中', tone: 'text-amber-700' };

  return (
    <div className="space-y-5">
      {/* Top Action Header */}
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => {
              if (confirmLeave(dirty, '评分模型修改')) onClose();
            }}
            className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {closeLabel}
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
              <span>{summarizeVerdictRule(schemaJson)}</span>
              <span aria-hidden="true">·</span>
              <span>总满分 {rawMaxScoreSum} 分</span>
              <span aria-hidden="true">·</span>
              <span>{summarizeRubricItems(schemaJson)}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isDraft && (
            <button
              type="button"
              onClick={saveDraft}
              disabled={saving || !schemaCheck.valid}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? '保存中...' : '保存'}
            </button>
          )}
          {headerSlot}
        </div>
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
          结构有错误，改正后才能保存：{schemaCheck.errors.join('；')}
        </div>
      )}
      {schemaCheck.formulaErrors.length > 0 && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800 space-y-1">
          <div className="font-medium">
            有 {schemaCheck.formulaErrors.length} 个公式有错误（可以先保存，确认前须改正）：
          </div>
          <ul className="list-disc pl-5">
            {schemaCheck.formulaErrors.map((f) => (
              <li key={f.itemId}>
                「{f.title}」{f.message}
                {f.position !== undefined ? `（第 ${f.position + 1} 个字符）` : ''}
              </li>
            ))}
          </ul>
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
            {isDraft && copilotUrl ? (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    '将合格线设为 85 分且第 2 次封顶 85',
                    '新增安全合规一票否决项',
                    '新增客观项：完成率 100% 得 8 分，60% 得 5 分',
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
                {editable
                  ? '保存后可以继续用 AI 调整。'
                  : '只读：修改请到评审页，在开评前修改评审的评分模型。'}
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
              { id: 'verdict', label: '再评规则与确定性试算' },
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
                <div className="sm:col-span-4 text-[11px] text-slate-600 leading-relaxed">
                  总分 = 各计分项得分直接相加（主观项取专家打分的平均），不设权重、不折算；
                  加分项的满分不计入总满分。任一通过项不通过，本次评审即不通过。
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
                    及格线（总满分 {rawMaxScoreSum}）
                  </label>
                  <input
                    type="number"
                    disabled={!isDraft || !hasScoreItems}
                    placeholder={hasScoreItems ? '不设' : '无计分项'}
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
                    <span>提交时须填写总体评语</span>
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
                              计分方式
                            </label>
                            <select
                              disabled={!isDraft}
                              value={it.scoring.method}
                              onChange={(e) =>
                                switchScoringMethod(
                                  dimIdx,
                                  itemIdx,
                                  e.target.value as ScoringMethodType,
                                )
                              }
                              className="w-full rounded border border-slate-300 px-2 py-1.5 bg-white"
                            >
                              {(
                                [
                                  'EXPERT_SCORE',
                                  'EXPERT_PASS',
                                  'EXPERT_COMMENT',
                                  'OBJECTIVE',
                                ] as ScoringMethodType[]
                              ).map((m) => (
                                <option key={m} value={m}>
                                  {SCORING_METHOD_LABELS[m]}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="md:col-span-3 text-[11px] text-slate-500 pb-1.5">
                            {describeItemRule(it)}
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

                        {/* 计分方式的具体设置 */}
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center bg-slate-50/70 rounded-md p-2.5 border border-slate-100">
                          {it.scoring.method === 'EXPERT_SCORE' &&
                            (() => {
                              const sc = it.scoring;
                              return (
                                <>
                                  <div className="md:col-span-3">
                                    <label className="block text-[11px] text-slate-500 mb-1">
                                      满分
                                    </label>
                                    <input
                                      type="number"
                                      min={schemaJson.scoreStep}
                                      step={schemaJson.scoreStep}
                                      disabled={!isDraft}
                                      value={sc.maxScore}
                                      onChange={(e) =>
                                        updateScoring(dimIdx, itemIdx, {
                                          ...sc,
                                          maxScore: Number(e.target.value),
                                        })
                                      }
                                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono tabular-nums"
                                    />
                                  </div>
                                  <div className="md:col-span-3">
                                    <label className="block text-[11px] text-slate-500 mb-1">
                                      低于满分多少须写说明
                                    </label>
                                    <select
                                      disabled={!isDraft}
                                      value={sc.requireCommentBelowRatio ?? 0.8}
                                      onChange={(e) =>
                                        updateScoring(dimIdx, itemIdx, {
                                          ...sc,
                                          requireCommentBelowRatio: Number(e.target.value),
                                        })
                                      }
                                      className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                                    >
                                      <option value={0}>不要求</option>
                                      <option value={0.6}>&lt; 60%</option>
                                      <option value={0.7}>&lt; 70%</option>
                                      <option value={0.8}>&lt; 80%</option>
                                      <option value={0.9}>&lt; 90%</option>
                                      <option value={1}>&lt; 100%</option>
                                    </select>
                                  </div>
                                  <div className="md:col-span-6 pt-3">
                                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-violet-700 font-medium">
                                      <input
                                        type="checkbox"
                                        disabled={!isDraft}
                                        checked={Boolean(it.bonus)}
                                        onChange={(e) => {
                                          const { bonus: _drop, ...rest } = it;
                                          const nextItem: HybridRubricItemDTO = e.target.checked
                                            ? { ...rest, bonus: true }
                                            : rest;
                                          const next = schemaJson.dimensions.map((d, i) =>
                                            i === dimIdx
                                              ? {
                                                  ...d,
                                                  items: d.items.map((x, j) =>
                                                    j === itemIdx ? nextItem : x,
                                                  ),
                                                }
                                              : d,
                                          );
                                          updateDimensions(next);
                                        }}
                                      />
                                      <span>
                                        加分项（类似附加题：满分不计入总满分，总分可超过总满分）
                                      </span>
                                    </label>
                                  </div>
                                </>
                              );
                            })()}

                          {it.scoring.method === 'EXPERT_PASS' &&
                            (() => {
                              const sc = it.scoring;
                              return (
                                <>
                                  <div className="md:col-span-3">
                                    <label className="block text-[11px] text-slate-500 mb-1">
                                      多位专家如何判定
                                    </label>
                                    <select
                                      disabled={!isDraft}
                                      value={sc.voteRule}
                                      onChange={(e) =>
                                        updateScoring(dimIdx, itemIdx, {
                                          ...sc,
                                          voteRule: e.target.value as 'UNANIMOUS' | 'MAJORITY',
                                        })
                                      }
                                      className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                                    >
                                      {(['UNANIMOUS', 'MAJORITY'] as const).map((v) => (
                                        <option key={v} value={v}>
                                          {PASS_VOTE_RULE_LABELS[v]}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  {sc.voteRule === 'MAJORITY' && (
                                    <div className="md:col-span-3">
                                      <label className="block text-[11px] text-slate-500 mb-1">
                                        通过票占比至少
                                      </label>
                                      <select
                                        disabled={!isDraft}
                                        value={sc.majorityRatio ?? 0.5001}
                                        onChange={(e) =>
                                          updateScoring(dimIdx, itemIdx, {
                                            ...sc,
                                            majorityRatio: Number(e.target.value),
                                          })
                                        }
                                        className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                                      >
                                        <option value={0.5001}>过半</option>
                                        <option value={0.6667}>三分之二</option>
                                        <option value={0.75}>四分之三</option>
                                      </select>
                                    </div>
                                  )}
                                  <div className="md:col-span-6 pt-3">
                                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                                      <input
                                        type="checkbox"
                                        disabled={!isDraft}
                                        checked={sc.requireCommentWhenFailed !== false}
                                        onChange={(e) =>
                                          updateScoring(dimIdx, itemIdx, {
                                            ...sc,
                                            requireCommentWhenFailed: e.target.checked,
                                          })
                                        }
                                      />
                                      <span>判不通过时须写说明</span>
                                    </label>
                                  </div>
                                </>
                              );
                            })()}

                          {it.scoring.method === 'EXPERT_COMMENT' && (
                            <div className="md:col-span-12 text-slate-600">
                              专家必须填写意见；不计分，也不影响通过与否。
                            </div>
                          )}

                          {it.scoring.method === 'OBJECTIVE' && (
                            <ObjectiveItemEditor
                              scoring={it.scoring}
                              bonus={it.bonus === true}
                              disabled={!isDraft}
                              onChange={(next) => updateScoring(dimIdx, itemIdx, next)}
                            />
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
                        onClick={() => addItem(dimIdx, 'EXPERT_SCORE')}
                        className="text-blue-700 hover:underline font-medium"
                      >
                        + 主观计分项
                      </button>
                      <button
                        type="button"
                        onClick={() => addItem(dimIdx, 'EXPERT_PASS')}
                        className="text-amber-700 hover:underline font-medium"
                      >
                        + 主观通过项
                      </button>
                      <button
                        type="button"
                        onClick={() => addItem(dimIdx, 'EXPERT_COMMENT')}
                        className="text-slate-700 hover:underline font-medium"
                      >
                        + 主观意见项
                      </button>
                      <button
                        type="button"
                        onClick={() => addItem(dimIdx, 'OBJECTIVE')}
                        className="text-emerald-700 hover:underline font-medium"
                      >
                        + 客观比较项
                      </button>
                      <button
                        type="button"
                        onClick={() => addItem(dimIdx, 'EXPERT_SCORE', true)}
                        className="text-violet-700 hover:underline font-medium"
                      >
                        + 加分项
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
              scoreItems={previewItems}
              overallComment={previewComment}
              previewMode
              onChangeScoreItems={setPreviewItems}
              onChangeOverallComment={setPreviewComment}
            />
          )}

          {rightTab === 'verdict' && (
            <div className="space-y-4">
              {/* 再评规则：只存在评分模型里，选用它的评审按此执行（v7.4） */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">再评规则与各次满分封顶</h3>
                  <p className="text-[11px] text-slate-500 mt-1">
                    再评规则是评分模型的一部分，选用这个版本的评审都按它执行；在评审里修改即产生新版本。
                  </p>
                </div>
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
                    试算几种典型情形（全部通过、通过项不通过、低分再评与最后一次评审）。
                  </span>
                  <button
                    type="button"
                    disabled={
                      simLoading || !schemaCheck.valid || schemaCheck.formulaErrors.length > 0
                    }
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
                          <th className="px-3 py-2.5">通过项</th>
                          <th className="px-3 py-2.5">总分 / 最终得分</th>
                          <th className="px-4 py-2.5">结论</th>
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
                                  s.verdict.failedPassItemIds.length === 0
                                    ? 'text-emerald-700'
                                    : 'text-red-700 font-medium'
                                }
                              >
                                {s.verdict.failedPassItemIds.length === 0
                                  ? '全部通过'
                                  : `${s.verdict.failedPassItemIds.length} 项不通过`}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 font-mono tabular-nums">
                              {s.verdict.finalScore !== null
                                ? `${s.verdict.totalScore} -> ${s.verdict.finalScore}${s.verdict.capped ? '（按本轮上限截断）' : ''}`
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
                                {EXECUTION_OUTCOME_META[s.verdict.outcome]?.label ??
                                  s.verdict.outcome}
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

function VersionDiffModal({
  options,
  onClose,
}: {
  options: Array<{ id: string; label: string }>;
  onClose: () => void;
}) {
  const [leftId, setLeftId] = useState(options[0]?.id ?? '');
  const [rightId, setRightId] = useState(options[1]?.id ?? options[0]?.id ?? '');
  const [details, setDetails] = useState<Record<string, any>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    for (const id of [leftId, rightId]) {
      if (!id || details[id]) continue;
      apiFetch<any>(`/rubrics/${id}`)
        .then((r) => setDetails((prev) => ({ ...prev, [id]: r })))
        .catch((err) => setError(err instanceof Error ? err.message : '读取评分模型失败'));
    }
  }, [leftId, rightId]);

  const left = details[leftId];
  const right = details[rightId];

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">评分模型版本对比</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {error && <div className="text-red-600">{error}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {[[leftId, setLeftId] as const, [rightId, setRightId] as const].map(
              ([value, setter], idx) => (
                <select
                  key={idx}
                  value={value}
                  onChange={(e) => setter(e.target.value)}
                  className="rounded-md border border-slate-300 px-3 py-2 bg-white"
                >
                  {options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ),
            )}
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
                                {it.bonus ? ' [加分]' : ''}
                              </span>
                              <span className="tabular-nums shrink-0">{describeItemRule(it)}</span>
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
