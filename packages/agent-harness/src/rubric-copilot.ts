import { z } from 'zod';
import type { RepositoryContext } from '../../domain/src/ports/repositories.ts';
import {
  RubricSchema,
  removeSopAnchor,
  simulateScoringRule,
  upsertSopAnchor,
  type ScoringRubricSchemaDTO,
} from '../../rubric-core/src/index.ts';
import type { AgentTaskSpec, CoreMessage, HarnessContext, RegisteredTool } from './contracts.ts';
import { executeHarnessTask, type MockModelResponder } from './runner.ts';

export interface CopilotDraftPayload {
  schemaJson: ScoringRubricSchemaDTO;
  sopMarkdown: string;
  unsupportedNotice?: string;
}

function getDraft(ctx: HarnessContext): CopilotDraftPayload {
  return ctx.draftState as unknown as CopilotDraftPayload;
}

export function createRubricCopilotTools(): RegisteredTool[] {
  const proposeFullRubric: RegisteredTool = {
    name: 'propose_full_rubric',
    description: '一次性生成或覆盖整张 100 分评审评分表与 SOP 评分说明锚点',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      scoreStep: z.number().positive().default(0.5),
      dimensions: z.array(
        z.object({
          dimensionId: z.string().min(1),
          title: z.string().min(1),
          maxScore: z.number().positive(),
          items: z.array(
            z.object({
              itemId: z.string().regex(/^[a-z0-9_]+$/),
              title: z.string().min(1),
              categoryTag: z.string().optional(),
              maxScore: z.number().positive(),
              requireCommentBelowRatio: z.number().min(0).max(1).default(0.8),
            }),
          ),
        }),
      ),
      sopSections: z
        .array(
          z.object({
            itemId: z.string(),
            markdownContent: z.string(),
          }),
        )
        .default([]),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      draft.schemaJson = {
        schemaVersion: '1.0',
        maxTotalScore: 100,
        scoreStep: params.scoreStep,
        requireOverallComment: draft.schemaJson?.requireOverallComment ?? true,
        scoringRule: draft.schemaJson?.scoringRule ?? {
          maxRounds: 3,
          roundScoreCaps: [100, 85, 85],
          passScore: 85,
        },
        dimensions: params.dimensions.map((d: any) => ({
          dimensionId: d.dimensionId,
          title: d.title,
          maxScore: d.maxScore,
          items: d.items.map((it: any) => ({
            itemId: it.itemId,
            title: it.title,
            categoryTag: it.categoryTag,
            maxScore: it.maxScore,
            requireCommentBelowRatio: it.requireCommentBelowRatio ?? 0.8,
            sopAnchor: it.itemId,
          })),
        })),
      };
      let nextSop = '';
      for (const sec of params.sopSections) {
        nextSop = upsertSopAnchor(nextSop, sec.itemId, sec.markdownContent);
      }
      if (nextSop) {
        draft.sopMarkdown = nextSop;
      }
      return { ok: true, dimensionCount: draft.schemaJson.dimensions.length };
    },
  };

  const upsertDimension: RegisteredTool = {
    name: 'upsert_dimension',
    description: '新增或更新一级评审维度元数据（dimensionId, title, maxScore）',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      dimensionId: z.string().min(1),
      title: z.string().min(1),
      maxScore: z.number().positive(),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      const existing = draft.schemaJson.dimensions.find((d) => d.dimensionId === params.dimensionId);
      if (existing) {
        existing.title = params.title;
        existing.maxScore = params.maxScore;
      } else {
        draft.schemaJson.dimensions.push({
          dimensionId: params.dimensionId,
          title: params.title,
          maxScore: params.maxScore,
          items: [],
        });
      }
      return { ok: true, dimensionId: params.dimensionId };
    },
  };

  const upsertItem: RegisteredTool = {
    name: 'upsert_item',
    description: '在指定维度下新增或更新单个评分项',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      dimensionId: z.string().min(1),
      itemId: z.string().regex(/^[a-z0-9_]+$/),
      title: z.string().min(1),
      maxScore: z.number().positive(),
      categoryTag: z.string().optional(),
      requireCommentBelowRatio: z.number().min(0).max(1).default(0.8),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      const dim = draft.schemaJson.dimensions.find((d) => d.dimensionId === params.dimensionId);
      if (!dim) {
        return { error: `维度 ${params.dimensionId} 不存在` };
      }
      const existing = dim.items.find((it) => it.itemId === params.itemId);
      if (existing) {
        existing.title = params.title;
        existing.maxScore = params.maxScore;
        existing.categoryTag = params.categoryTag ?? existing.categoryTag;
        existing.requireCommentBelowRatio = params.requireCommentBelowRatio;
      } else {
        dim.items.push({
          itemId: params.itemId,
          title: params.title,
          categoryTag: params.categoryTag,
          maxScore: params.maxScore,
          requireCommentBelowRatio: params.requireCommentBelowRatio,
          sopAnchor: params.itemId,
        });
      }
      return { ok: true, itemId: params.itemId };
    },
  };

  const removeItem: RegisteredTool = {
    name: 'remove_item',
    description: '删除指定评分项并同步清理对应 SOP 评分细则锚点',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      itemId: z.string().min(1),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      for (const dim of draft.schemaJson.dimensions) {
        dim.items = dim.items.filter((it) => it.itemId !== params.itemId);
      }
      draft.sopMarkdown = removeSopAnchor(draft.sopMarkdown, params.itemId);
      return { ok: true, removed: params.itemId };
    },
  };

  const updateSopSection: RegisteredTool = {
    name: 'update_sop_section',
    description: '补充或修改某个评分项的评分细则与反例说明',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      itemId: z.string().min(1),
      markdownContent: z.string().min(1),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      draft.sopMarkdown = upsertSopAnchor(draft.sopMarkdown, params.itemId, params.markdownContent);
      return { ok: true, itemId: params.itemId };
    },
  };

  const setScoringRule: RegisteredTool = {
    name: 'set_scoring_rule',
    description: '设置计分规则（最多评审次数、每一次满分阈值、合格线），并返回试算样例',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      maxRounds: z.number().int().min(1).max(10),
      roundScoreCaps: z.array(z.number().positive().max(100)),
      passScore: z.number().positive().max(100),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      draft.schemaJson.scoringRule = {
        maxRounds: params.maxRounds,
        roundScoreCaps: params.roundScoreCaps,
        passScore: params.passScore,
      };
      const samples = simulateScoringRule(draft.schemaJson.scoringRule);
      return { ok: true, scoringRule: draft.schemaJson.scoringRule, samples };
    },
  };

  const reportUnsupportedRule: RegisteredTool = {
    name: 'report_unsupported_rule',
    description: '当用户要求的计分方式超出系统固定规则范围（如专家加权、去掉最高最低分、一票否决）时调用',
    permissionLevel: 'READ_ONLY',
    parameters: z.object({
      requirement: z.string(),
      reason: z.string(),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      draft.unsupportedNotice = `当前无法配置「${params.requirement}」：${params.reason}`;
      return { noted: true, message: draft.unsupportedNotice };
    },
  };

  return [
    proposeFullRubric,
    upsertDimension,
    upsertItem,
    removeItem,
    updateSopSection,
    setScoringRule,
    reportUnsupportedRule,
  ];
}

const copilotMockResponder: MockModelResponder = async (messages, _tools, ctx) => {
  const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const alreadyCalledTools = messages.some((m) => m.role === 'tool');
  const draft = getDraft(ctx);

  // If tool calls already ran and no verification error occurred, return final assistant summary
  if (alreadyCalledTools && !lastUserMsg.includes('确定性校验未通过')) {
    if (draft.unsupportedNotice) {
      return {
        content: `${draft.unsupportedNotice}。系统固定采用“全员专家算术平均 -> 按本次满分阈值截断 -> 与合格线比较”的规则，未修改当前草稿。`,
        toolCalls: [],
      };
    }
    const sim = simulateScoringRule(draft.schemaJson.scoringRule);
    return {
      content: `已根据您的要求更新评审模板草稿并完成 100 分守恒校验。当前计分规则试算示例：第 1 次满分 ${draft.schemaJson.scoringRule.roundScoreCaps[0]} 分，合格线 ${draft.schemaJson.scoringRule.passScore} 分（已生成 ${sim.length} 组试算样例），请核对右侧编辑器后决定是否发布。`,
      toolCalls: [],
    };
  }

  // Case A: Unsupported scoring rule detection
  if (/加权|权重|最高.*最低|去掉|一票否决|中位数/.test(lastUserMsg)) {
    return {
      content: '',
      toolCalls: [
        {
          id: 'call_unsupported',
          name: 'report_unsupported_rule',
          argumentsJson: JSON.stringify({
            requirement: lastUserMsg.slice(0, 60),
            reason: '系统汇总方式固定为全部有效专家总分的简单算术平均、不设权重，且不提供去掉最高最低分或一票否决配置。',
          }),
        },
      ],
    };
  }

  // Case B: Scoring rule modification intent
  if (/满分|截断|封顶|合格线|最多.*次|次数/.test(lastUserMsg) && !/导入/.test(lastUserMsg)) {
    const roundsMatch = lastUserMsg.match(/最多\s*(\d+)\s*次/);
    const maxRounds = roundsMatch ? Math.min(10, Math.max(1, Number(roundsMatch[1]))) : draft.schemaJson.scoringRule.maxRounds;
    const passMatch = lastUserMsg.match(/合格线[^\d]*(\d+(?:\.\d+)?)/);
    const passScore = passMatch ? Math.min(100, Math.max(1, Number(passMatch[1]))) : draft.schemaJson.scoringRule.passScore;
    const caps = [...draft.schemaJson.scoringRule.roundScoreCaps];
    while (caps.length < maxRounds) caps.push(caps[caps.length - 1] ?? 85);
    const trimmedCaps = caps.slice(0, maxRounds);

    const secondCapMatch = lastUserMsg.match(/第[二2]次[^\d]*(\d+(?:\.\d+)?)/);
    if (secondCapMatch && trimmedCaps.length >= 2) {
      trimmedCaps[1] = Math.min(100, Math.max(1, Number(secondCapMatch[1])));
    }
    const thirdCapMatch = lastUserMsg.match(/第[三3]次[^\d]*(\d+(?:\.\d+)?)/);
    if (thirdCapMatch && trimmedCaps.length >= 3) {
      trimmedCaps[2] = Math.min(100, Math.max(1, Number(thirdCapMatch[1])));
    }

    return {
      content: '',
      toolCalls: [
        {
          id: 'call_scoring_rule',
          name: 'set_scoring_rule',
          argumentsJson: JSON.stringify({
            maxRounds,
            roundScoreCaps: trimmedCaps,
            passScore,
          }),
        },
      ],
    };
  }

  // Case C: Import / full rubric generation from extracted document text
  if (lastUserMsg.includes('【旧表原文】')) {
    const rawBody = lastUserMsg.split('【旧表原文】')[1] ?? '';
    const lines = rawBody
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 2 && !l.startsWith('---') && !l.startsWith('##'));

    const extractedTitles: string[] = [];
    for (const line of lines) {
      if (line.startsWith('|')) {
        const cols = line.split('|').map((c) => c.trim()).filter(Boolean);
        if (cols.length >= 2 && !cols[0].includes('维度') && !cols[0].includes('序号')) {
          extractedTitles.push(cols[1] || cols[0]);
        }
      } else if (line.length >= 4 && line.length <= 40) {
        extractedTitles.push(line.replace(/^[0-9.\-、]+\s*/, ''));
      }
      if (extractedTitles.length >= 4) break;
    }

    const items = extractedTitles.length >= 2
      ? extractedTitles.slice(0, 4).map((t, idx) => ({
          itemId: `imp_0${idx + 1}`,
          title: t.slice(0, 40),
          categoryTag: idx === 0 ? 'ARCHITECTURE' : idx === 1 ? 'TECH_STACK' : idx === 2 ? 'SECURITY' : 'DELIVERY',
          maxScore: idx === 0 ? 30 : idx === 1 ? 25 : idx === 2 ? 25 : 20,
          requireCommentBelowRatio: 0.8,
        }))
      : [
          { itemId: 'imp_01', title: '方案完整性与架构合理性', categoryTag: 'ARCHITECTURE', maxScore: 40, requireCommentBelowRatio: 0.8 },
          { itemId: 'imp_02', title: '安全合规与风险防控', categoryTag: 'SECURITY', maxScore: 30, requireCommentBelowRatio: 0.8 },
          { itemId: 'imp_03', title: '实施计划与可运维性', categoryTag: 'OPS', maxScore: 30, requireCommentBelowRatio: 0.8 },
        ];

    // Normalize sum to exactly 100
    const sum = items.reduce((a, b) => a + b.maxScore, 0);
    if (sum !== 100) {
      items[0].maxScore += 100 - sum;
    }

    const dim1Items = items.slice(0, Math.ceil(items.length / 2));
    const dim2Items = items.slice(Math.ceil(items.length / 2));
    const dims = [
      {
        dimensionId: 'dim_imp_1',
        title: '一、技术方案与架构设计',
        maxScore: dim1Items.reduce((a, b) => a + b.maxScore, 0),
        items: dim1Items,
      },
      ...(dim2Items.length > 0
        ? [
            {
              dimensionId: 'dim_imp_2',
              title: '二、安全合规与交付保障',
              maxScore: dim2Items.reduce((a, b) => a + b.maxScore, 0),
              items: dim2Items,
            },
          ]
        : []),
    ];

    return {
      content: '',
      toolCalls: [
        {
          id: 'call_import_full',
          name: 'propose_full_rubric',
          argumentsJson: JSON.stringify({
            scoreStep: 0.5,
            dimensions: dims,
            sopSections: items.map((it) => ({
              itemId: it.itemId,
              markdownContent: `### ${it.title}（${it.maxScore}分）\n- 依据上传旧表自动结构化生成，请业务管理员核对分值与细则说明。`,
            })),
          }),
        },
      ],
    };
  }

  // Case D: Add security dimension or adjust scores while preserving 100 total
  if (/新增.*安全|安全维度/.test(lastUserMsg)) {
    const dims = structuredClone(draft.schemaJson.dimensions);
    const hasSec = dims.some((d) => d.dimensionId === 'dim_sec_ai');
    if (!hasSec && dims.length > 0 && dims[0].items.length > 0 && dims[0].maxScore > 15) {
      const targetDim = dims[0];
      const deduct = 10;
      targetDim.maxScore -= deduct;
      targetDim.items[0].maxScore -= deduct;
      dims.push({
        dimensionId: 'dim_sec_ai',
        title: '新增 · 安全与合规专项',
        maxScore: deduct,
        items: [
          {
            itemId: 'sec_ai_01',
            title: '数据安全、访问控制与合规审计',
            categoryTag: 'SECURITY',
            maxScore: deduct,
            requireCommentBelowRatio: 0.8,
            sopAnchor: 'sec_ai_01',
          },
        ],
      });
      return {
        content: '',
        toolCalls: [
          {
            id: 'call_add_sec',
            name: 'propose_full_rubric',
            argumentsJson: JSON.stringify({
              scoreStep: draft.schemaJson.scoreStep,
              dimensions: dims,
              sopSections: [
                {
                  itemId: 'sec_ai_01',
                  markdownContent: '### 数据安全、访问控制与合规审计（10分）\n- 检查是否存在硬编码密钥、未授权接口或审计日志缺失。',
                },
              ],
            }),
          },
        ],
      };
    }
  }

  // Fallback general SOP enrichment on first item
  const firstItem = draft.schemaJson.dimensions[0]?.items[0];
  if (firstItem) {
    return {
      content: '',
      toolCalls: [
        {
          id: 'call_sop_update',
          name: 'update_sop_section',
          argumentsJson: JSON.stringify({
            itemId: firstItem.itemId,
            markdownContent: `### ${firstItem.title}（${firstItem.maxScore}分）\n- **AI 助手补充细则**：请结合项目实际交付物核对架构完整性、可验证指标与内网合规要求。`,
          }),
        },
      ],
    };
  }

  return {
    content: '已分析您的要求，当前模板结构完整，可在右侧继续微调后发布。',
    toolCalls: [],
  };
};

export async function runRubricCopilot(params: {
  repos: RepositoryContext;
  skillId: string;
  traceId: string;
  actorId: string;
  message: string;
  historyMessages?: Array<{ role: 'user' | 'assistant'; content: string }>;
  currentSchemaJson: ScoringRubricSchemaDTO;
  currentSopMarkdown: string;
  onStageProgress?: (stage: string, detail?: string) => void;
}) {
  const tools = createRubricCopilotTools();
  const ctx: HarnessContext = {
    traceId: params.traceId,
    actorId: params.actorId,
    draftState: {
      schemaJson: structuredClone(params.currentSchemaJson),
      sopMarkdown: params.currentSopMarkdown,
    },
  };

  const spec: AgentTaskSpec<{ message: string; history: Array<{ role: 'user' | 'assistant'; content: string }> }, CopilotDraftPayload> = {
    agentType: 'RUBRIC_COPILOT',
    requiredCapability: 'CHAT',
    skillPackageId: params.skillId,
    businessRefId: params.skillId,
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
          '你是 foliover 评审模板配置 AI 助手（RUBRIC_COPILOT）。',
          '请根据业务管理员的自然语言要求调用扁平工具修改评分表、SOP 口径或计分规则草稿。',
          '严格约束：',
          '1. 评分表所有维度满分之和必须等于 100，每个维度下评分项之和必须等于维度满分，itemId 全表唯一且匹配 /^[a-z0-9_]+$/。',
          '2. 计分规则仅允许配置 maxRounds、roundScoreCaps（长度等于 maxRounds，每项在 (0, 100]）与 passScore（在 (0, 100]）；汇总方式固定为算术平均、不加权。',
          '3. 若用户提出超出可配置范围的规则（如专家加权、去掉最高最低分、一票否决），必须调用 report_unsupported_rule 说明原因，不得擅自篡改。',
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
      const check = RubricSchema.safeParse(draft.schemaJson);
      if (!check.valid || !check.data) {
        return { valid: false, errors: check.errors };
      }
      return {
        valid: true,
        data: {
          schemaJson: check.data,
          sopMarkdown: draft.sopMarkdown,
          unsupportedNotice: draft.unsupportedNotice,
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
    mockResponder: copilotMockResponder,
  });
}
