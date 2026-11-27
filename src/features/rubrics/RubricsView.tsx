import { useEffect, useMemo, useRef, useState } from 'react';
import {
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
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  parseSopAnchors,
  removeSopAnchor,
  RubricSchema,
  type RubricDimensionDTO,
  type RubricItemDTO,
  type ScoringRubricSchemaDTO,
  type SubmissionScoresDTO,
  upsertSopAnchor,
} from '../../../packages/rubric-core/src/index.ts';
import { RubricFormRenderer } from '../../components/sdui/RubricFormRenderer.tsx';
import { apiFetch, apiSsePost, apiUpload, formatDateTime } from '../../lib/api.ts';
import { SKILL_STATUS_META } from '../../lib/labels.ts';

interface ChatMsg {
  role: 'user' | 'assistant';
  content: string;
  appliedTools?: string[];
  fallbackUsed?: boolean;
  unsupportedNotice?: string;
}

interface Snapshot {
  name: string;
  schemaJson: ScoringRubricSchemaDTO;
  sopMarkdown: string;
}

export function RubricsView({ currentUser }: { currentUser: any }) {
  const [skills, setSkills] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterCode, setFilterCode] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [editingSkill, setEditingSkill] = useState<any | null>(null);
  const [showCreateModal, setShowCreateModal] = useState<{ open: boolean; cloneFrom?: any }>({ open: false });
  const [diffModal, setDiffModal] = useState<{ open: boolean; left?: any; right?: any }>({ open: false });
  const [error, setError] = useState<string | null>(null);

  const isBizAdmin = currentUser.platformRole === 'BIZ_ADMIN';

  const loadSkills = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ pageSize: '100' });
      if (filterCode) qs.set('packageCode', filterCode);
      if (filterStatus) qs.set('status', filterStatus);
      const data = await apiFetch<{ items: any[] }>(`/skills?${qs.toString()}`);
      setSkills(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载模板列表失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSkills();
  }, [filterCode, filterStatus]);

  const packageCodes = useMemo(() => {
    return Array.from(new Set(skills.map((s) => s.packageCode))).sort();
  }, [skills]);

  const openEditor = async (skillId: string) => {
    try {
      const detail = await apiFetch<any>(`/skills/${skillId}`);
      setEditingSkill(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取模板详情失败');
    }
  };

  const handleArchive = async (skillId: string) => {
    try {
      await apiFetch(`/skills/${skillId}/archive`, { method: 'POST' });
      await loadSkills();
    } catch (err) {
      setError(err instanceof Error ? err.message : '停用失败');
    }
  };

  if (editingSkill) {
    return (
      <RubricDraftEditor
        initialSkill={editingSkill}
        isBizAdmin={isBizAdmin}
        onClose={() => {
          setEditingSkill(null);
          void loadSkills();
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">评审模板与规则库</h1>
          <p className="text-xs text-slate-500 mt-1">
            管理各环节标准化百分制评分表、评分细则（SOP）及重评封顶/合格线规则；已发布版本不可篡改。
          </p>
        </div>
        {isBizAdmin && (
          <button
            type="button"
            onClick={() => setShowCreateModal({ open: true })}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            新建评审模板草稿
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-red-500 hover:text-red-700">
            关闭
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <select
          value={filterCode}
          onChange={(e) => setFilterCode(e.target.value)}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-xs bg-white"
        >
          <option value="">全部模板编码</option>
          {packageCodes.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-xs bg-white"
        >
          <option value="">全部状态</option>
          <option value="DRAFT">草稿</option>
          <option value="PUBLISHED">已发布</option>
          <option value="ARCHIVED">已停用</option>
        </select>

        <button
          type="button"
          onClick={() => setDiffModal({ open: true, left: skills[0], right: skills[1] ?? skills[0] })}
          disabled={skills.length < 2}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap ml-auto"
        >
          <GitCompare className="w-3.5 h-3.5" />
          版本对比
        </button>
      </div>

      {/* Skills Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">正在加载评审模板...</div>
        ) : skills.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">暂无符合条件的评审模板。</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-5 py-3">模板编码 / 名称</th>
                  <th className="px-4 py-3">版本</th>
                  <th className="px-4 py-3">状态</th>
                  <th className="px-4 py-3">计分规则</th>
                  <th className="px-4 py-3">发布 / 更新时间</th>
                  <th className="px-5 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {skills.map((s) => {
                  const st = SKILL_STATUS_META[s.status] ?? { label: s.status, tone: 'text-slate-600' };
                  const rule = s.schemaJson?.scoringRule;
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-slate-900">{s.name}</div>
                        <div className="font-mono text-[11px] text-slate-500 mt-0.5">{s.packageCode}</div>
                      </td>
                      <td className="px-4 py-3.5 font-mono tabular-nums text-slate-700">v{s.version}</td>
                      <td className="px-4 py-3.5">
                        <span className={`font-medium ${st.tone}`}>{st.label}</span>
                      </td>
                      <td className="px-4 py-3.5 text-slate-600 tabular-nums">
                        {rule
                          ? `最多 ${rule.maxRounds} 次 · 合格线 ${rule.passScore} · 封顶 [${rule.roundScoreCaps.join('/')}]`
                          : '—'}
                      </td>
                      <td className="px-4 py-3.5 font-mono tabular-nums text-slate-500">
                        {formatDateTime(s.publishedAt || s.updatedAt)}
                      </td>
                      <td className="px-5 py-3.5 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditor(s.id)}
                          className="px-2.5 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          {s.status === 'DRAFT' && isBizAdmin ? '进入工作台编辑' : '查看 / 试算'}
                        </button>
                        {isBizAdmin && (
                          <button
                            type="button"
                            onClick={() => setShowCreateModal({ open: true, cloneFrom: s })}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 text-blue-700 hover:bg-blue-50 whitespace-nowrap"
                          >
                            <Copy className="w-3 h-3" />
                            克隆新草稿
                          </button>
                        )}
                        {isBizAdmin && s.status === 'PUBLISHED' && (
                          <button
                            type="button"
                            onClick={() => handleArchive(s.id)}
                            className="px-2.5 py-1 rounded border border-slate-200 text-slate-500 hover:text-red-700 hover:border-red-200 whitespace-nowrap"
                          >
                            停用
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

      {showCreateModal.open && (
        <CreateDraftModal
          cloneFrom={showCreateModal.cloneFrom}
          onClose={() => setShowCreateModal({ open: false })}
          onCreated={async (created) => {
            setShowCreateModal({ open: false });
            await loadSkills();
            setEditingSkill(created);
          }}
        />
      )}

      {diffModal.open && (
        <VersionDiffModal
          skills={skills}
          initialLeft={diffModal.left}
          initialRight={diffModal.right}
          onClose={() => setDiffModal({ open: false })}
        />
      )}
    </div>
  );
}

function RubricDraftEditor({
  initialSkill,
  isBizAdmin,
  onClose,
}: {
  initialSkill: any;
  isBizAdmin: boolean;
  onClose: () => void;
}) {
  const [skill, setSkill] = useState<any>(initialSkill);
  const [name, setName] = useState<string>(initialSkill.name);
  const [schemaJson, setSchemaJson] = useState<ScoringRubricSchemaDTO>(initialSkill.schemaJson);
  const [sopMarkdown, setSopMarkdown] = useState<string>(initialSkill.sopMarkdown ?? '');
  const [rightTab, setRightTab] = useState<'editor' | 'preview' | 'rule'>('editor');

  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [changeSummary, setChangeSummary] = useState('');
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Preview state
  const [previewScores, setPreviewScores] = useState<SubmissionScoresDTO>({ dimensions: [] });
  const [previewComment, setPreviewComment] = useState('');

  // Scoring rule simulation state
  const [simResults, setSimResults] = useState<any[]>([]);
  const [simLoading, setSimLoading] = useState(false);
  const [customRoundNo, setCustomRoundNo] = useState(1);
  const [customTotalsText, setCustomTotalsText] = useState('88, 90, 92');

  // AI Copilot state + Undo stack
  const [undoStack, setUndoStack] = useState<Snapshot[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMsg[]>([
    {
      role: 'assistant',
      content:
        '我是评审规则助手。您可以上传旧版 .xlsx / .docx 评审表自动转换，或直接告诉我如何调整维度、分值（自动校验 100 分总和）、扣分理由阈值与评分说明。',
    },
  ]);
  const [chatInput, setChatInput] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStageText, setAiStageText] = useState<string | null>(null);
  const [importJobId, setImportJobId] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isDraft = skill.status === 'DRAFT' && isBizAdmin;
  const sopMap = useMemo(() => parseSopAnchors(sopMarkdown), [sopMarkdown]);
  const schemaCheck = useMemo(() => RubricSchema.safeParse(schemaJson), [schemaJson]);

  const totalScoreSum = useMemo(
    () =>
      schemaJson.dimensions.reduce(
        (acc, d) => acc + d.items.reduce((s, it) => s + Number(it.maxScore || 0), 0),
        0,
      ),
    [schemaJson],
  );

  // Poll RUBRIC_IMPORT async job
  useEffect(() => {
    if (!importJobId) return;
    const timer = window.setInterval(async () => {
      try {
        const job = await apiFetch<any>(`/jobs/${importJobId}`);
        if (job.status === 'SUCCEEDED') {
          window.clearInterval(timer);
          setImportJobId(null);
          setAiBusy(false);
          setAiStageText(null);
          if (job.result?.schemaJson) {
            setUndoStack((prev) => [...prev, { name, schemaJson, sopMarkdown }]);
            setSchemaJson(job.result.schemaJson);
            if (job.result.sopMarkdown) setSopMarkdown(job.result.sopMarkdown);
            setChatMessages((prev) => [
              ...prev,
              {
                role: 'assistant',
                content: job.result.assistantMessage || '已从上传文档解析并生成标准化百分制评分表草稿。',
                appliedTools: job.result.appliedTools,
                fallbackUsed: job.result.fallbackUsed,
              },
            ]);
            setBanner({ type: 'ok', text: '旧评审表已解析并写入当前草稿（可点击“撤销上一步 AI 修改”恢复）。' });
          }
        } else if (job.status === 'FAILED') {
          window.clearInterval(timer);
          setImportJobId(null);
          setAiBusy(false);
          setAiStageText(null);
          setBanner({ type: 'err', text: `文档导入解析失败：${job.errorMessage ?? '未知错误'}` });
        }
      } catch (err) {
        window.clearInterval(timer);
        setImportJobId(null);
        setAiBusy(false);
        setBanner({ type: 'err', text: err instanceof Error ? err.message : '查询导入任务失败' });
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [importJobId, name, schemaJson, sopMarkdown]);

  const saveDraft = async () => {
    setSaving(true);
    setBanner(null);
    try {
      const res = await apiFetch<{ skill: any; validationErrors: string[]; validationWarnings: string[] }>(
        `/skills/${skill.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            revision: skill.revision,
            name,
            schemaJson,
            sopMarkdown,
            changeSummary: changeSummary || undefined,
          }),
        },
      );
      setSkill(res.skill);
      setBanner({
        type: res.validationErrors.length > 0 ? 'err' : 'ok',
        text:
          res.validationErrors.length > 0
            ? `草稿已保存，但存在校验告警（发布前须修复）：${res.validationErrors.join('；')}`
            : `草稿已保存（修订号 r${res.skill.revision}）`,
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : '保存草稿失败' });
    } finally {
      setSaving(false);
    }
  };

  const publishSkill = async () => {
    if (!schemaCheck.valid) {
      setBanner({ type: 'err', text: `发布前请修复评分表校验错误：${schemaCheck.errors.join('；')}` });
      return;
    }
    setPublishing(true);
    setBanner(null);
    try {
      // Save latest changes first
      const saved = await apiFetch<{ skill: any }>(`/skills/${skill.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          revision: skill.revision,
          name,
          schemaJson,
          sopMarkdown,
          changeSummary: changeSummary || '发布正式版本',
        }),
      });
      const published = await apiFetch<any>(`/skills/${skill.id}/publish`, {
        method: 'POST',
        body: JSON.stringify({ changeSummary: changeSummary || '发布正式版本' }),
      });
      setSkill(published);
      setBanner({ type: 'ok', text: `模板 v${published.version} 已正式发布！（修订号 r${saved.skill.revision}）` });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : '发布失败' });
    } finally {
      setPublishing(false);
    }
  };

  const runSimulation = async (withCustomCase = false) => {
    setSimLoading(true);
    setBanner(null);
    try {
      const cases = withCustomCase
        ? [
            {
              label: `自定义试算（第 ${customRoundNo} 次）`,
              roundNo: Number(customRoundNo),
              totals: customTotalsText
                .split(/[,，\s]+/)
                .map((v) => Number(v.trim()))
                .filter((n) => !Number.isNaN(n)),
            },
          ]
        : undefined;
      const res = await apiFetch<{ samples: any[] }>(`/skills/${skill.id}/scoring-rule/simulate`, {
        method: 'POST',
        body: JSON.stringify({ scoringRule: schemaJson.scoringRule, cases }),
      });
      setSimResults(res.samples);
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : '规则试算失败' });
    } finally {
      setSimLoading(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAiBusy(true);
    setAiStageText('正在解析上传的评审表文件...');
    setBanner(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiUpload<{ jobId: number }>(`/skills/${skill.id}/copilot/import`, fd);
      setImportJobId(res.jobId);
      setAiStageText('后台 AI 正在抽取评分维度、分值与 SOP 规则...');
    } catch (err) {
      setAiBusy(false);
      setAiStageText(null);
      setBanner({ type: 'err', text: err instanceof Error ? err.message : '上传导入失败' });
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = chatInput.trim();
    if (!prompt || aiBusy) return;
    setChatInput('');
    setAiBusy(true);
    setAiStageText('正在规划评分表修改...');
    const history = chatMessages.slice(-6).map((m) => ({ role: m.role, content: m.content }));
    setChatMessages((prev) => [...prev, { role: 'user', content: prompt }]);

    try {
      await apiSsePost(
        `/skills/${skill.id}/copilot/chat`,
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
                content: payload.assistantMessage || '已完成处理。',
                appliedTools: payload.appliedTools,
                fallbackUsed: payload.fallbackUsed,
                unsupportedNotice: payload.unsupportedNotice,
              },
            ]);
          },
          onError: (msg) => {
            setChatMessages((prev) => [...prev, { role: 'assistant', content: `处理失败：${msg}` }]);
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
    }
  };

  const undoLastAi = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setName(prev.name);
    setSchemaJson(prev.schemaJson);
    setSopMarkdown(prev.sopMarkdown);
    setBanner({ type: 'ok', text: '已撤销上一步 AI 修改并恢复之前草稿状态。' });
  };

  // Visual Schema Helpers
  const updateDimensions = (nextDims: RubricDimensionDTO[]) => {
    const normalized = nextDims.map((d) => ({
      ...d,
      maxScore: Math.round(d.items.reduce((s, it) => s + Number(it.maxScore || 0), 0) * 100) / 100,
    }));
    setSchemaJson({ ...schemaJson, dimensions: normalized });
  };

  const addDimension = () => {
    const idx = schemaJson.dimensions.length + 1;
    const dimId = `dim_${Date.now().toString(36)}`;
    const itemId = `item_${Date.now().toString(36)}`;
    const nextDim: RubricDimensionDTO = {
      dimensionId: dimId,
      title: `${idx}. 新增评审维度`,
      maxScore: 0,
      items: [
        {
          itemId,
          title: '新增评分项',
          categoryTag: 'OTHER',
          maxScore: 0,
          requireCommentBelowRatio: 0.8,
          sopAnchor: itemId,
        },
      ],
    };
    setSopMarkdown((prev) => upsertSopAnchor(prev, itemId, '### 新增评分项\n- 请填写评审细则与扣分依据。'));
    updateDimensions([...schemaJson.dimensions, nextDim]);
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

  const addItem = (dimIdx: number) => {
    const itemId = `item_${Date.now().toString(36)}`;
    const newItem: RubricItemDTO = {
      itemId,
      title: '新增评分项',
      categoryTag: 'OTHER',
      maxScore: 10,
      requireCommentBelowRatio: 0.8,
      sopAnchor: itemId,
    };
    const next = schemaJson.dimensions.map((d, i) =>
      i === dimIdx ? { ...d, items: [...d.items, newItem] } : d,
    );
    setSopMarkdown((prev) => upsertSopAnchor(prev, itemId, '### 新增评分项（10分）\n- 请填写评审细则。'));
    updateDimensions(next);
  };

  const updateItemField = (dimIdx: number, itemIdx: number, patch: Partial<RubricItemDTO>) => {
    const next = schemaJson.dimensions.map((d, i) => {
      if (i !== dimIdx) return d;
      return {
        ...d,
        items: d.items.map((it, j) => (j === itemIdx ? { ...it, ...patch } : it)),
      };
    });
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

  const updateMaxRounds = (nextMax: number) => {
    const clamped = Math.max(1, Math.min(5, nextMax));
    const curCaps = [...schemaJson.scoringRule.roundScoreCaps];
    while (curCaps.length < clamped) {
      curCaps.push(curCaps[curCaps.length - 1] ?? 85);
    }
    setSchemaJson({
      ...schemaJson,
      scoringRule: {
        ...schemaJson.scoringRule,
        maxRounds: clamped,
        roundScoreCaps: curCaps.slice(0, clamped),
      },
    });
  };

  return (
    <div className="space-y-5">
      {/* Top Action Header */}
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回列表
          </button>
          <span className="text-slate-300">|</span>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-900">{name}</span>
              <span className="font-mono text-xs text-slate-500">
                {skill.packageCode} · v{skill.version}
              </span>
              <span className={`text-xs font-medium ${SKILL_STATUS_META[skill.status]?.tone ?? ''}`}>
                {SKILL_STATUS_META[skill.status]?.label ?? skill.status}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
              当前分值合计：
              <span className={Math.abs(totalScoreSum - 100) < 1e-6 ? 'text-emerald-700 font-semibold' : 'text-red-600 font-semibold'}>
                {totalScoreSum} / 100 分
              </span>
              <span className="mx-2">·</span>
              修订号 r{skill.revision}
            </div>
          </div>
        </div>

        {isDraft && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={changeSummary}
              onChange={(e) => setChangeSummary(e.target.value)}
              placeholder="版本变更摘要（选填）"
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs w-48"
            />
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
              onClick={publishSkill}
              disabled={publishing || !schemaCheck.valid}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-emerald-600 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {publishing ? '发布中...' : '发布正式版'}
            </button>
          </div>
        )}
      </div>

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
        <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-800">
          当前草稿尚未满足发布校验：{schemaCheck.errors.join('；')}
        </div>
      )}

      {/* Two-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: RUBRIC_COPILOT AI Assistant */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-blue-600" />
              <span className="text-xs font-semibold text-slate-900">AI 评分规则助手</span>
            </div>
            <div className="flex items-center gap-2">
              {undoStack.length > 0 && isDraft && (
                <button
                  type="button"
                  onClick={undoLastAi}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-300 bg-amber-50 text-[11px] font-medium text-amber-800 hover:bg-amber-100 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  撤销上一步 AI 修改
                </button>
              )}
              {isDraft && (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.docx"
                    onChange={handleImportFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={aiBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Upload className="w-3 h-3" />
                    导入旧表 (.xlsx/.docx)
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="p-4 space-y-3 max-h-[520px] overflow-y-auto bg-slate-50/40">
            {chatMessages.map((m, idx) => (
              <div
                key={idx}
                className={`rounded-lg p-3 text-xs leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-blue-600 text-white ml-8'
                    : 'bg-white border border-slate-200 text-slate-800 mr-4'
                }`}
              >
                <div className="whitespace-pre-wrap">{m.content}</div>
                {m.appliedTools && m.appliedTools.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-slate-100 text-[11px] font-mono text-slate-500">
                    执行工具：{m.appliedTools.join(' -> ')}
                    {m.fallbackUsed ? '（本地智能降级执行）' : ''}
                  </div>
                )}
                {m.unsupportedNotice && (
                  <div className="mt-1.5 text-[11px] text-amber-700 bg-amber-50 px-2 py-1 rounded">
                    能力边界提示：{m.unsupportedNotice}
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

          <form onSubmit={handleSendChat} className="p-3 border-t border-slate-200 bg-white space-y-2">
            {isDraft ? (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {['将合格线设为 85 分且第 2 次封顶 85', '新增一个安全合规评审项 10 分', '把评分步长改为 1 分'].map(
                    (preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setChatInput(preset)}
                        className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-600 hover:bg-slate-200"
                      >
                        {preset}
                      </button>
                    ),
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    disabled={aiBusy}
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="输入修改指令，如：把第 2 项改为 30 分..."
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
                当前为非草稿状态（或只读视图），请先「克隆新草稿」再使用 AI 助手调整。
              </div>
            )}
          </form>
        </section>

        {/* Right Column: Visual Schema / Preview / ScoringRule */}
        <section className="lg:col-span-7 space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-1.5 inline-flex gap-1">
            {[
              { id: 'editor', label: '评分表结构与 SOP' },
              { id: 'preview', label: '专家打分视图预览' },
              { id: 'rule', label: '计分规则与试算校验' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRightTab(tab.id as any)}
                className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  rightTab === tab.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {rightTab === 'editor' && (
            <div className="space-y-4">
              {/* Basic Schema Settings */}
              <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-1">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">模板名称</label>
                  <input
                    type="text"
                    disabled={!isDraft}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">打分步长</label>
                  <select
                    disabled={!isDraft}
                    value={schemaJson.scoreStep}
                    onChange={(e) => setSchemaJson({ ...schemaJson, scoreStep: Number(e.target.value) })}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                  >
                    <option value={0.5}>0.5 分</option>
                    <option value={1}>1 分</option>
                  </select>
                </div>
                <div className="flex items-end pb-1">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isDraft}
                      checked={schemaJson.requireOverallComment}
                      onChange={(e) => setSchemaJson({ ...schemaJson, requireOverallComment: e.target.checked })}
                      className="rounded border-slate-300"
                    />
                    提交时强制填写综合意见
                  </label>
                </div>
              </div>

              {/* Dimensions & Items */}
              {schemaJson.dimensions.map((dim, dimIdx) => (
                <div key={dim.dimensionId} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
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
                      <span className="text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        小计 {dim.maxScore} 分
                      </span>
                    </div>
                    {isDraft && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => moveDimension(dimIdx, -1)}
                          className="p-1 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                          title="上移维度"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveDimension(dimIdx, 1)}
                          className="p-1 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                          title="下移维度"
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
                      <div key={it.itemId} className="p-4 space-y-2.5">
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                          <div className="md:col-span-5">
                            <label className="block text-[11px] text-slate-500 mb-1">评分项名称</label>
                            <input
                              type="text"
                              disabled={!isDraft}
                              value={it.title}
                              onChange={(e) => updateItemField(dimIdx, itemIdx, { title: e.target.value })}
                              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div className="md:col-span-2">
                            <label className="block text-[11px] text-slate-500 mb-1">分类标签</label>
                            <select
                              disabled={!isDraft}
                              value={it.categoryTag ?? 'OTHER'}
                              onChange={(e) => updateItemField(dimIdx, itemIdx, { categoryTag: e.target.value })}
                              className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs bg-white"
                            >
                              {['ARCHITECTURE', 'SECURITY', 'PERFORMANCE', 'OPS', 'BUSINESS', 'OTHER'].map((tag) => (
                                <option key={tag} value={tag}>
                                  {tag}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="md:col-span-2">
                            <label className="block text-[11px] text-slate-500 mb-1">满分分值</label>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={schemaJson.scoreStep}
                              disabled={!isDraft}
                              value={it.maxScore}
                              onChange={(e) => updateItemField(dimIdx, itemIdx, { maxScore: Number(e.target.value) })}
                              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                            />
                          </div>
                          <div className="md:col-span-2">
                            <label className="block text-[11px] text-slate-500 mb-1">必填理由阈值</label>
                            <select
                              disabled={!isDraft}
                              value={it.requireCommentBelowRatio}
                              onChange={(e) =>
                                updateItemField(dimIdx, itemIdx, { requireCommentBelowRatio: Number(e.target.value) })
                              }
                              className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs bg-white"
                            >
                              <option value={0.6}>&lt; 60%</option>
                              <option value={0.7}>&lt; 70%</option>
                              <option value={0.8}>&lt; 80%</option>
                              <option value={0.9}>&lt; 90%</option>
                              <option value={1}>&lt; 100%</option>
                            </select>
                          </div>
                          <div className="md:col-span-1 flex justify-end">
                            {isDraft && (
                              <button
                                type="button"
                                disabled={dim.items.length <= 1}
                                onClick={() => removeItem(dimIdx, itemIdx)}
                                className="p-1.5 rounded border border-slate-200 text-red-600 hover:bg-red-50 disabled:opacity-40"
                                title="删除评分项"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">
                            评分细则 SOP（锚点 <span className="font-mono">{it.sopAnchor}</span>）
                          </label>
                          <textarea
                            rows={2}
                            disabled={!isDraft}
                            value={sopMap[it.sopAnchor] ?? ''}
                            onChange={(e) => setSopMarkdown((prev) => upsertSopAnchor(prev, it.sopAnchor, e.target.value))}
                            placeholder="填写该项得分档位标准与常见扣分点说明..."
                            className="w-full rounded border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700"
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  {isDraft && (
                    <div className="px-4 py-2.5 bg-slate-50/70 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => addItem(dimIdx)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        新增评分项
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
                  + 新增一级维度
                </button>
              )}
            </div>
          )}

          {rightTab === 'preview' && (
            <RubricFormRenderer
              rubric={schemaJson}
              sopMarkdown={sopMarkdown}
              scores={previewScores}
              overallComment={previewComment}
              previewMode
              onChangeScores={setPreviewScores}
              onChangeOverallComment={setPreviewComment}
            />
          )}

          {rightTab === 'rule' && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">最大允许评审次数 (maxRounds)</label>
                    <input
                      type="number"
                      min={1}
                      max={5}
                      disabled={!isDraft}
                      value={schemaJson.scoringRule.maxRounds}
                      onChange={(e) => updateMaxRounds(Number(e.target.value))}
                      className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">合格分数线 (passScore)</label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      step={0.5}
                      disabled={!isDraft}
                      value={schemaJson.scoringRule.passScore}
                      onChange={(e) =>
                        setSchemaJson({
                          ...schemaJson,
                          scoringRule: { ...schemaJson.scoringRule, passScore: Number(e.target.value) },
                        })
                      }
                      className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <div className="text-xs font-medium text-slate-700 mb-2">各次评审封顶分配置 (roundScoreCaps)</div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    {schemaJson.scoringRule.roundScoreCaps.map((cap, idx) => (
                      <div key={idx} className="border border-slate-200 rounded-md p-2.5 bg-slate-50">
                        <div className="text-[11px] text-slate-500 mb-1">第 {idx + 1} 次封顶</div>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          step={0.5}
                          disabled={!isDraft}
                          value={cap}
                          onChange={(e) => {
                            const nextCaps = [...schemaJson.scoringRule.roundScoreCaps];
                            nextCaps[idx] = Number(e.target.value);
                            setSchemaJson({
                              ...schemaJson,
                              scoringRule: { ...schemaJson.scoringRule, roundScoreCaps: nextCaps },
                            });
                          }}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono tabular-nums"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-500">
                    公式：专家均值（四舍五入两位小数）→ 与该次封顶分取较小值 → ≥ 合格线即判定合格。
                  </div>
                  <button
                    type="button"
                    disabled={simLoading}
                    onClick={() => runSimulation(false)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    运行标准边界试算
                  </button>
                </div>
              </div>

              {/* Custom Rule Simulator */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                <div className="text-xs font-semibold text-slate-900">自定义分数试算校验</div>
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={customRoundNo}
                    onChange={(e) => setCustomRoundNo(Number(e.target.value))}
                    className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                  >
                    {Array.from({ length: schemaJson.scoringRule.maxRounds }, (_, i) => i + 1).map((rn) => (
                      <option key={rn} value={rn}>
                        模拟第 {rn} 次评审
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={customTotalsText}
                    onChange={(e) => setCustomTotalsText(e.target.value)}
                    placeholder="输入多位专家总分，逗号分隔，如 88, 90, 92"
                    className="flex-1 min-w-52 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-mono"
                  />
                  <button
                    type="button"
                    disabled={simLoading}
                    onClick={() => runSimulation(true)}
                    className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    试算此样例
                  </button>
                </div>

                {simResults.length > 0 && (
                  <div className="overflow-x-auto pt-2">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                          <th className="px-3 py-2">试算场景</th>
                          <th className="px-3 py-2">专家原始分</th>
                          <th className="px-3 py-2">算术均分</th>
                          <th className="px-3 py-2">封顶上限</th>
                          <th className="px-3 py-2">最终得分</th>
                          <th className="px-3 py-2">判定</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {simResults.map((s, idx) => (
                          <tr key={idx}>
                            <td className="px-3 py-2 text-slate-800">{s.label}</td>
                            <td className="px-3 py-2 font-mono tabular-nums text-slate-600">{s.totals.join(', ')}</td>
                            <td className="px-3 py-2 font-mono tabular-nums">{Number(s.avgScore).toFixed(2)}</td>
                            <td className="px-3 py-2 font-mono tabular-nums">{s.scoreCap}</td>
                            <td className="px-3 py-2 font-mono tabular-nums font-semibold text-slate-900">
                              {Number(s.finalScore).toFixed(2)}
                              {s.capped && <span className="ml-1 text-[11px] text-amber-700">(已封顶)</span>}
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className={
                                  s.taskResult === 'PASSED'
                                    ? 'text-emerald-700 font-semibold'
                                    : s.taskResult === 'TERMINATED'
                                      ? 'text-red-800 font-semibold'
                                      : 'text-red-600'
                                }
                              >
                                {s.taskResult === 'PASSED' ? '合格' : s.taskResult === 'TERMINATED' ? '终止' : '不合格'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function CreateDraftModal({
  cloneFrom,
  onClose,
  onCreated,
}: {
  cloneFrom?: any;
  onClose: () => void;
  onCreated: (created: any) => void;
}) {
  const [packageCode, setPackageCode] = useState(cloneFrom?.packageCode ?? 'REVIEW_CUSTOM');
  const [name, setName] = useState(cloneFrom?.name ?? '自定义阶段评审表');
  const [version, setVersion] = useState(cloneFrom ? suggestNextVersion(cloneFrom.version) : '1.0.0');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const created = await apiFetch<any>('/skills', {
        method: 'POST',
        body: JSON.stringify({
          packageCode: packageCode.trim().toUpperCase(),
          packageType: cloneFrom?.packageType ?? 'SCORING_RUBRIC',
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
            {cloneFrom ? `基于 ${cloneFrom.packageCode} v${cloneFrom.version} 克隆新草稿` : '新建评审模板草稿'}
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && <div className="p-3 rounded border border-red-200 bg-red-50 text-xs text-red-700">{error}</div>}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">模板编码（大写字母与下划线）</label>
            <input
              type="text"
              required
              disabled={Boolean(cloneFrom)}
              value={packageCode}
              onChange={(e) => setPackageCode(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono disabled:bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">模板名称</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">版本号</label>
            <input
              type="text"
              required
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              placeholder="如 1.1.0"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-md border border-slate-200 text-xs text-slate-600">
              取消
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {loading ? '创建中...' : '创建并进入编辑器'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function VersionDiffModal({
  skills,
  initialLeft,
  initialRight,
  onClose,
}: {
  skills: any[];
  initialLeft?: any;
  initialRight?: any;
  onClose: () => void;
}) {
  const [leftId, setLeftId] = useState(initialLeft?.id ?? '');
  const [rightId, setRightId] = useState(initialRight?.id ?? '');

  const left = skills.find((s) => s.id === leftId);
  const right = skills.find((s) => s.id === rightId);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-blue-600" />
            模板版本对比
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <select
              value={leftId}
              onChange={(e) => setLeftId(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-2 text-xs bg-white"
            >
              {skills.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.packageCode} v{s.version} ({SKILL_STATUS_META[s.status]?.label ?? s.status})
                </option>
              ))}
            </select>
            <select
              value={rightId}
              onChange={(e) => setRightId(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-2 text-xs bg-white"
            >
              {skills.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.packageCode} v{s.version} ({SKILL_STATUS_META[s.status]?.label ?? s.status})
                </option>
              ))}
            </select>
          </div>

          {left && right && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[left, right].map((s, idx) => (
                <div key={s.id + idx} className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/50">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">
                      {s.name} (v{s.version})
                    </span>
                    <span className="text-[11px] font-mono text-slate-500">{s.packageCode}</span>
                  </div>
                  <div className="text-xs text-slate-600 tabular-nums">
                    规则：最多 {s.schemaJson?.scoringRule?.maxRounds} 次 · 合格 {s.schemaJson?.scoringRule?.passScore} 分 ·
                    封顶 [{s.schemaJson?.scoringRule?.roundScoreCaps?.join('/')}]
                  </div>
                  <div className="space-y-2">
                    {(s.schemaJson?.dimensions ?? []).map((d: any) => (
                      <div key={d.dimensionId} className="bg-white border border-slate-200 rounded p-2.5 text-xs">
                        <div className="font-medium text-slate-900 flex justify-between">
                          <span>{d.title}</span>
                          <span className="font-mono">{d.maxScore}分</span>
                        </div>
                        <ul className="mt-1.5 space-y-1 text-slate-600">
                          {(d.items ?? []).map((it: any) => (
                            <li key={it.itemId} className="flex justify-between">
                              <span>{it.title}</span>
                              <span className="font-mono tabular-nums">{it.maxScore}分</span>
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
  if (parts.length === 3 && parts.every((n) => !Number.isNaN(n))) {
    return `${parts[0]}.${parts[1] + 1}.0`;
  }
  return `${v}-draft`;
}
