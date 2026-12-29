import type { RepositoryContext } from '../../domain/src/ports/repository-context.ts';
import type { ExcelExtractedMatrix } from '../../infrastructure/src/excel/rubric-types.ts';
import { HybridRubricSchema, type HybridRubricSchemaDTO } from '../../rubric-core/src/index.ts';
import type { AgentTaskSpec, CoreMessage, HarnessContext } from './contracts.ts';
import { hasActiveModel } from './model-router.ts';
import {
  getDraft,
  type AiInferenceEntry,
  type HybridCopilotDraftPayload,
} from './rubric-copilot/draft.ts';
import { compileExcelHeuristically } from './rubric-copilot/excel-heuristic.ts';
import {
  copilotChatMockResponder,
  createExcelCompileMockResponder,
} from './rubric-copilot/mock-responders.ts';
import { FORMULA_MODEL_GUIDE } from './rubric-copilot/scoring-methods.ts';
import { createHybridRubricCopilotTools } from './rubric-copilot/tools.ts';
import { executeHarnessTask } from './runner.ts';

// 评分模型 AI 编译助手的两个入口：Excel 导入编译与工坊对话。
// 规则、工具与离线示范回复在 rubric-copilot/ 下：
// - draft.ts：草稿形状；
// - scoring-methods.ts：构造计分方式；
// - excel-rows.ts：按表头找列、跳过非评估行、读出每行文字并归类；
// - excel-heuristic.ts：不用模型的 Excel 启发式编译（也是 AI 的起点与失败兜底）；
// - tools.ts：AI 调用的原子工具；
// - mock-responders.ts：离线示范用的模型回复。
// 从文字识别阈值与否决条款与 Excel 抽取共用 packages/infrastructure/src/excel/rule-text.ts。

export async function compileExcelToRubric(params: {
  repos: Pick<RepositoryContext, 'models' | 'traces'>;
  rubricId: string;
  traceId: string;
  actorId: string;
  fileName: string;
  extracted: ExcelExtractedMatrix;
  rubricName?: string;
}): Promise<{
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
  aiInferences: AiInferenceEntry[];
  warnings: string[];
  degraded: boolean;
  traceRecordId: string | null;
}> {
  const preCompiled = compileExcelHeuristically(params.extracted, params.rubricName);
  const modelAvailable = await hasActiveModel(params.repos);

  if (!modelAvailable) {
    return {
      schemaJson: preCompiled.schemaJson,
      sopMarkdown: preCompiled.sopMarkdown,
      aiInferences: preCompiled.aiInferences,
      warnings: [
        '当前没有启用的模型，以下是按规则解析的草稿，请逐项核对。',
        ...preCompiled.warnings,
      ],
      degraded: true,
      traceRecordId: null,
    };
  }

  const tools = createHybridRubricCopilotTools();
  const ctx: HarnessContext = {
    traceId: params.traceId,
    actorId: params.actorId,
    draftState: {
      schemaJson: structuredClone(preCompiled.schemaJson),
      sopMarkdown: preCompiled.sopMarkdown,
      aiInferences: preCompiled.aiInferences,
      warnings: preCompiled.warnings,
    },
  };

  const spec: AgentTaskSpec<
    { fileName: string; markdownSummary: string },
    HybridCopilotDraftPayload
  > = {
    agentType: 'RUBRIC_COPILOT',
    skillPackageId: params.rubricId,
    businessRefId: params.rubricId,
    maxSteps: 4,
    maxRepairRetries: 2,
    tools,
    async assembleContext(input) {
      return {
        systemPrompt: [
          '你是 foliover 评分规则编译器（RUBRIC_COPILOT）。',
          '请将上传的 Excel 评审表（含已展开合并单元格与批注上下文）编译为评分模型 3.0（schemaVersion="3.0"）。',
          '每个评估项用 scoring 对象表示计分方式：EXPERT_SCORE 主观计分（maxScore）、EXPERT_PASS 主观通过（voteRule 为 UNANIMOUS 全票或 MAJORITY 多数）、EXPERT_COMMENT 主观意见、OBJECTIVE 客观（kind 为 SCORE 或 PASS_FAIL；按「应完成 / 已完成」个数录入；可设 unit、allowNotApplicable 与 notApplicableScore）。',
          `客观项分两步：先从公式模型中选一个，再按表上的分档与数字写 formula（Excel 写法，分档用 IFS，只能引用应完成、已完成、完成率，计分项另可用满分）。公式模型：${FORMULA_MODEL_GUIDE}。`,
          '公式由业务管理员检查修正，你不必自检公式；在 aiInferences 的 inferredRule 里写明选用的公式模型。',
          '不设权重、不做归一化：总分为各计分项满分直接相加；加分项（附加题）标 bonus，满分不计入总满分；一票否决、门槛一律作为通过项；评分模型里没有分数调整，各次的分数上限与能否再评属于评审规则。',
          '请调用 compile_hybrid_rubric 工具一次性输出结构化结果与 aiInferences 解释说明。',
        ].join('\n'),
        messages: [
          {
            role: 'user',
            content: `文件名：${input.fileName}\n\n【Excel 展开内容】\n${input.markdownSummary.slice(0, 14000)}`,
          },
        ],
        inputSnapshot: {
          fileName: input.fileName,
          rowCount: params.extracted.rows.length,
          totalNotesCount: params.extracted.totalNotesCount,
        },
      };
    },
    async verifyOutput(_raw, c) {
      const draft = getDraft(c);
      // 只按结构自愈；公式错误不重试，随结果返回由人工修正。
      const check = HybridRubricSchema.safeParse(draft.schemaJson, { allowFormulaErrors: true });
      if (!check.valid || !check.data) {
        return { valid: false, errors: check.errors };
      }
      return {
        valid: true,
        data: {
          schemaJson: check.data,
          sopMarkdown: draft.sopMarkdown,
          aiInferences: draft.aiInferences,
          warnings: [...draft.warnings, ...check.warnings],
        },
        errors: [],
      };
    },
  };

  const res = await executeHarnessTask({
    repos: params.repos,
    spec,
    input: { fileName: params.fileName, markdownSummary: params.extracted.markdownSummary },
    ctx,
    mockResponder: createExcelCompileMockResponder(preCompiled),
  });

  if (res.status === 'SUCCEEDED' && res.output) {
    return {
      schemaJson: res.output.schemaJson,
      sopMarkdown: res.output.sopMarkdown,
      aiInferences: res.output.aiInferences,
      warnings: res.output.warnings,
      degraded: false,
      traceRecordId: res.traceRecordId,
    };
  }

  // Graceful fallback to deterministic heuristic result if live LLM gateway failed or exceeded repair retries
  return {
    schemaJson: preCompiled.schemaJson,
    sopMarkdown: preCompiled.sopMarkdown,
    aiInferences: preCompiled.aiInferences,
    warnings: [
      res.status === 'FAILED'
        ? `AI 未能完成编译（${res.errors.join('；') || '智能体执行异常'}），以下是按规则解析的草稿，请逐项核对。`
        : `AI 的编译结果未通过校验（${res.errors.join('；') || '没有给出合格的结果'}），以下是按规则解析的草稿，请逐项核对。`,
      ...preCompiled.warnings,
    ],
    degraded: true,
    traceRecordId: res.traceRecordId,
  };
}

export async function runHybridRubricCopilot(params: {
  repos: Pick<RepositoryContext, 'models' | 'traces'>;
  rubricId: string;
  traceId: string;
  actorId: string;
  message: string;
  historyMessages?: Array<{ role: 'user' | 'assistant'; content: string }>;
  currentSchemaJson: HybridRubricSchemaDTO;
  currentSopMarkdown: string;
  onStageProgress?: (stage: string, detail?: string) => void;
}) {
  const tools = createHybridRubricCopilotTools();
  const ctx: HarnessContext = {
    traceId: params.traceId,
    actorId: params.actorId,
    draftState: {
      schemaJson: structuredClone(params.currentSchemaJson),
      sopMarkdown: params.currentSopMarkdown,
      aiInferences: [],
      warnings: [],
    },
  };

  const spec: AgentTaskSpec<
    { message: string; history: Array<{ role: 'user' | 'assistant'; content: string }> },
    HybridCopilotDraftPayload
  > = {
    agentType: 'RUBRIC_COPILOT',
    skillPackageId: params.rubricId,
    businessRefId: params.rubricId,
    maxSteps: 6,
    maxRepairRetries: 2,
    tools,
    onStageProgress: params.onStageProgress,
    async assembleContext(input, c) {
      const draft = getDraft(c);
      const recentHistory: CoreMessage[] = input.history.slice(-12).map((h) => ({
        role: h.role,
        content: h.content,
      }));
      return {
        systemPrompt: [
          '你是 foliover 评分模型工坊 AI 助手（RUBRIC_COPILOT），评分模型为 3.0。',
          '请根据业务管理员的自然语言要求调用原子工具调整评估维度、评估项（主观计分/通过/意见；客观项先选公式模型 formulaModel 再写公式 formula）、加分项与及格线（次数与分数上限属于评审规则，评分模型里不设）。',
          `公式模型：${FORMULA_MODEL_GUIDE}。公式由业务管理员检查修正，你不必自检公式。`,
          '3.0 不设权重与归一化，没有门禁/否决标记：任一通过项不通过即本次评审不通过。',
          `当前草稿 JSON：${JSON.stringify(draft.schemaJson)}`,
        ].join('\n'),
        messages: [...recentHistory, { role: 'user', content: input.message }],
        inputSnapshot: {
          message: input.message,
          historyLength: recentHistory.length,
        },
      };
    },
    async verifyOutput(_raw, c) {
      const draft = getDraft(c);
      // 只按结构自愈；公式错误不重试，随结果返回由人工修正。
      const check = HybridRubricSchema.safeParse(draft.schemaJson, { allowFormulaErrors: true });
      if (!check.valid || !check.data) {
        return { valid: false, errors: check.errors };
      }
      return {
        valid: true,
        data: {
          schemaJson: check.data,
          sopMarkdown: draft.sopMarkdown,
          aiInferences: draft.aiInferences,
          warnings: check.warnings,
        },
        errors: [],
      };
    },
  };

  return executeHarnessTask({
    repos: params.repos,
    spec,
    input: {
      message: params.message,
      history: params.historyMessages ?? [],
    },
    ctx,
    mockResponder: copilotChatMockResponder,
  });
}
