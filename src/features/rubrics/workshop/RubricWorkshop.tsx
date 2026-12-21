import { useMemo, useState } from 'react';
import {
  HybridRubricSchema,
  parseSopAnchors,
  upsertSopAnchor,
  type HybridRubricSchemaDTO,
  type HybridSimulationCaseResult,
  type ItemScoreDTO,
} from '../../../../packages/rubric-core/src/index.ts';
import { RubricFormRenderer } from '../../../components/sdui/RubricFormRenderer.tsx';
import { simulateRubric, type RubricDetail } from '../../../api/rubrics.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { confirmLeave, useUnsavedGuard } from '../../../lib/unsaved.ts';
import { CopilotPanel } from './CopilotPanel.tsx';
import { DimensionCard, type SchemaEditActions } from './DimensionCard.tsx';
import { RetryRuleTab } from './RetryRuleTab.tsx';
import { RubricBasicsBar } from './RubricBasicsBar.tsx';
import * as draftOps from './rubric-draft.ts';
import type { RubricDraft } from './rubric-draft.ts';
import { useRubricCopilot, type CopilotTarget, type RubricSnapshot } from './useRubricCopilot.ts';
import { WorkshopHeader, WorkshopNotices } from './WorkshopHeader.tsx';
import type { Feedback } from '../../../components/Notice.tsx';

export interface RubricSavePayload {
  /** 打开或上次保存时的修订号：期间有人保存过即被拒绝（409），须重新载入 */
  revision: number;
  name: string;
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
}

type RightTab = 'editor' | 'preview' | 'verdict';

const RIGHT_TABS: Array<{ id: RightTab; label: string }> = [
  { id: 'editor', label: '结构与聚合规则校准' },
  { id: 'preview', label: '评分表实时预览' },
  { id: 'verdict', label: '再评规则与确定性试算' },
];

/**
 * 评分模型工作台：查看、试算一份基线；editable 时可修改（由所在页面保存）与使用 AI 调整。
 * AI 只给出建议并应用到页面上，保存才写入。
 *
 * 本组件只管状态与保存、试算；结构修改的规则在 rubric-draft.ts（纯函数，有单测），
 * 助手对话在 useRubricCopilot.ts，各块界面在同目录的组件里。
 */
/** 工作台用到的基线字段（评分模型的初始基线与评审基线都满足）。 */
export type WorkshopRubric = Pick<
  RubricDetail,
  'baselineId' | 'code' | 'name' | 'kind' | 'revision' | 'frozen' | 'schemaJson' | 'sopMarkdown'
> & { sourceMetaJson?: RubricDetail['sourceMetaJson'] };

export function RubricWorkshop({
  initialRubric,
  editable,
  onClose,
  closeLabel = '返回',
  onSave,
  nameEditable = false,
  copilot: copilotTarget,
  readOnlyHint,
  headerSlot,
}: {
  initialRubric: WorkshopRubric;
  editable: boolean;
  onClose: () => void;
  closeLabel?: string;
  /** 保存：返回保存后的基线（修订号加一） */
  onSave?: (payload: RubricSavePayload) => Promise<WorkshopRubric>;
  /** 名称属于评分模型：只有评分模型页可改，评审里只读 */
  nameEditable?: boolean;
  /** 助手作用的对象（评审或评分模型）：给了才启用评分模型助手。 */
  copilot?: CopilotTarget;
  /** 只读时助手位置的说明（为什么不能改、到哪里改） */
  readOnlyHint?: string;
  /** 头部右侧附加内容（如评审的确认按钮） */
  headerSlot?: React.ReactNode;
}) {
  const [rubric, setRubric] = useState<WorkshopRubric>(initialRubric);
  const [name, setName] = useState<string>(initialRubric.name);
  const [schemaJson, setSchemaJson] = useState<HybridRubricSchemaDTO>(initialRubric.schemaJson);
  const [sopMarkdown, setSopMarkdown] = useState<string>(initialRubric.sopMarkdown ?? '');
  const [rightTab, setRightTab] = useState<RightTab>('editor');

  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<Feedback | null>(null);

  // 评分表预览里的临时填写，不保存
  const [previewItems, setPreviewItems] = useState<ItemScoreDTO[]>([]);
  const [previewComment, setPreviewComment] = useState('');

  const [simResults, setSimResults] = useState<HybridSimulationCaseResult[]>([]);
  const [simWarnings, setSimWarnings] = useState<string[]>([]);
  const [simLoading, setSimLoading] = useState(false);

  const isDraft = editable && !!onSave;
  // 与最近一次保存（或打开时）的内容不同即为未保存
  const dirty =
    isDraft &&
    ((nameEditable && name !== rubric.name) ||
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
  const maxScoreSum = useMemo(() => draftOps.rawMaxScoreSum(schemaJson), [schemaJson]);
  const hasScoreItems = useMemo(() => draftOps.hasScoreItems(schemaJson), [schemaJson]);

  const applySnapshot = (next: Partial<RubricSnapshot>) => {
    if (next.name !== undefined) setName(next.name);
    if (next.schemaJson !== undefined) setSchemaJson(next.schemaJson);
    if (next.sopMarkdown !== undefined) setSopMarkdown(next.sopMarkdown);
  };
  const copilot = useRubricCopilot({
    copilot: copilotTarget,
    current: { name, schemaJson, sopMarkdown },
    apply: applySnapshot,
  });
  const undoLastAi = () => {
    if (copilot.undo()) {
      setBanner({ type: 'ok', text: '已撤销上一步 AI 修改，恢复至上一草稿快照。' });
    }
  };

  const saveDraft = async (): Promise<WorkshopRubric | null> => {
    if (!onSave) return null;
    setSaving(true);
    setBanner(null);
    try {
      const updated = await onSave({ revision: rubric.revision, name, schemaJson, sopMarkdown });
      setRubric(updated);
      setName(updated.name);
      setBanner({
        type: 'ok',
        text: `已保存（修订 ${updated.revision}）${
          schemaCheck.formulaErrors.length > 0
            ? `，还有 ${schemaCheck.formulaErrors.length} 个公式有错误，确认前须改正`
            : ''
        }`,
      });
      return updated;
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '保存失败') });
      return null;
    } finally {
      setSaving(false);
    }
  };

  const runSimulation = async () => {
    setSimLoading(true);
    setBanner(null);
    try {
      const res = await simulateRubric(rubric.baselineId, { schemaJson });
      setSimResults(res.results);
      setSimWarnings([
        ...(res.warnings ?? []),
        ...(res.formulaErrors ?? []).map((f) => `「${f.title}」公式有错误：${f.message}`),
      ]);
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '规则试算失败') });
    } finally {
      setSimLoading(false);
    }
  };

  // 同时改结构与 SOP 的操作（增删评估项、维度）
  const applyDraft = (fn: (draft: RubricDraft) => RubricDraft) => {
    const next = fn({ schema: schemaJson, sop: sopMarkdown });
    setSchemaJson(next.schema);
    if (next.sop !== sopMarkdown) setSopMarkdown(next.sop);
  };

  const editActions: SchemaEditActions = {
    renameDimension: (dimIdx, title) =>
      setSchemaJson(draftOps.renameDimension(schemaJson, dimIdx, title)),
    moveDimension: (dimIdx, dir) => setSchemaJson(draftOps.moveDimension(schemaJson, dimIdx, dir)),
    removeDimension: (dimIdx) => applyDraft((d) => draftOps.removeDimension(d, dimIdx)),
    addItem: (dimIdx, method, bonus) =>
      applyDraft((d) => draftOps.addItem(d, dimIdx, method, bonus)),
    patchItem: (dimIdx, itemIdx, patch) =>
      setSchemaJson(draftOps.patchItem(schemaJson, dimIdx, itemIdx, patch)),
    switchScoringMethod: (dimIdx, itemIdx, method) =>
      setSchemaJson(draftOps.switchScoringMethod(schemaJson, dimIdx, itemIdx, method)),
    updateScoring: (dimIdx, itemIdx, scoring) =>
      setSchemaJson(draftOps.patchItem(schemaJson, dimIdx, itemIdx, { scoring })),
    setItemBonus: (dimIdx, itemIdx, bonus) =>
      setSchemaJson(draftOps.setItemBonus(schemaJson, dimIdx, itemIdx, bonus)),
    removeItem: (dimIdx, itemIdx) => applyDraft((d) => draftOps.removeItem(d, dimIdx, itemIdx)),
    setSop: (anchor, text) => setSopMarkdown((prev) => upsertSopAnchor(prev, anchor, text)),
  };

  const [copilotOpen, setCopilotOpen] = useState(true);
  const [dimExpanded, setDimExpanded] = useState<Set<number>>(() => new Set([0]));
  const allDimsExpanded = dimExpanded.size === schemaJson.dimensions.length;
  const toggleDim = (idx: number) =>
    setDimExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  const expandAllDims = () => setDimExpanded(new Set(schemaJson.dimensions.map((_, i) => i)));
  const collapseAllDims = () => setDimExpanded(new Set());

  return (
    <div className="space-y-4">
      <WorkshopHeader
        rubric={rubric}
        name={name}
        schemaJson={schemaJson}
        maxScoreSum={maxScoreSum}
        closeLabel={closeLabel}
        onBack={() => {
          if (confirmLeave(dirty, '评分模型修改')) onClose();
        }}
        isDraft={isDraft}
        saving={saving}
        canSave={schemaCheck.valid}
        onSave={saveDraft}
        headerSlot={headerSlot}
      />

      <WorkshopNotices rubric={rubric} banner={banner} schemaCheck={schemaCheck} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {copilotOpen && (
          <CopilotPanel
            copilot={copilot}
            isDraft={isDraft}
            editable={editable}
            available={isDraft && !!copilotTarget}
            readOnlyHint={readOnlyHint}
            onUndo={undoLastAi}
          />
        )}

        <section className={`${copilotOpen ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-4`}>
          <div className="flex items-center justify-between gap-2">
            <div className="card p-1.5 inline-flex gap-1">
              {RIGHT_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRightTab(tab.id)}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    rightTab === tab.id ? 'text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                  style={
                    rightTab === tab.id ? { backgroundColor: 'var(--color-primary)' } : undefined
                  }
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setCopilotOpen(!copilotOpen)}
              className="px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors shrink-0"
              style={{ borderColor: 'var(--color-border)', color: 'var(--color-text-secondary)' }}
            >
              {copilotOpen ? '收起助手' : '展开助手'}
            </button>
          </div>

          {rightTab === 'editor' && (
            <div className="space-y-4">
              <RubricBasicsBar
                name={name}
                onNameChange={setName}
                nameEditable={isDraft && nameEditable}
                schemaJson={schemaJson}
                onSchemaChange={setSchemaJson}
                isDraft={isDraft}
                maxScoreSum={maxScoreSum}
                hasScoreItems={hasScoreItems}
              />

              {schemaJson.dimensions.map((dim, dimIdx) => (
                <div key={dim.dimensionId}>
                  <DimensionCard
                    dim={dim}
                    dimIdx={dimIdx}
                    dimensionCount={schemaJson.dimensions.length}
                    isDraft={isDraft}
                    scoreStep={schemaJson.scoreStep}
                    sopMap={sopMap}
                    actions={editActions}
                    expanded={dimExpanded.has(dimIdx)}
                    onToggle={() => toggleDim(dimIdx)}
                  />
                </div>
              ))}

              {isDraft && (
                <button
                  type="button"
                  onClick={() => applyDraft((d) => draftOps.addDimension(d))}
                  className="w-full py-2.5 rounded-lg border border-dashed border-slate-300 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                >
                  + 新增一级评估维度
                </button>
              )}

              {schemaJson.dimensions.length > 1 && (
                <button
                  type="button"
                  onClick={allDimsExpanded ? collapseAllDims : expandAllDims}
                  className="w-full py-2 rounded-lg border text-xs font-medium transition-colors"
                  style={{
                    borderColor: 'var(--color-border)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  {allDimsExpanded ? '折叠全部维度' : '展开全部维度'}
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
            <RetryRuleTab
              schemaJson={schemaJson}
              onSchemaChange={setSchemaJson}
              isDraft={isDraft}
              canSimulate={schemaCheck.valid && schemaCheck.formulaErrors.length === 0}
              simLoading={simLoading}
              simWarnings={simWarnings}
              simResults={simResults}
              onRunSimulation={runSimulation}
            />
          )}
        </section>
      </div>
    </div>
  );
}
