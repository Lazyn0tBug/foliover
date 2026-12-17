import { z } from 'zod';
import {
  HybridRubricSchema,
  formulaModel,
  removeSopAnchor,
  simulateRubricVerdict,
  upsertSopAnchor,
  type HybridRubricItemDTO,
  type HybridRubricSchemaDTO,
  type ScoringMethodDTO,
} from '../../../rubric-core/src/index.ts';
import type { RegisteredTool } from '../contracts.ts';
import { getDraft } from './draft.ts';
import {
  FORMULA_MODEL_ENUM,
  dimensionScoreSum,
  expertPassMethod,
  expertScoreMethod,
} from './scoring-methods.ts';

export function createHybridRubricCopilotTools(): RegisteredTool[] {
  const compileHybridRubric: RegisteredTool = {
    name: 'compile_hybrid_rubric',
    description: '冷启动生成或替换完整评分模型（3.0）、SOP 说明及 AI 推断注解',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      schemaJson: z.record(z.string(), z.unknown()),
      sopMarkdown: z.string().default(''),
      aiInferences: z
        .array(
          z.object({
            itemId: z.string(),
            title: z.string(),
            inferredType: z.enum(['EXPERT_SCORE', 'EXPERT_PASS', 'EXPERT_COMMENT', 'OBJECTIVE']),
            inferredRule: z.string(),
            reason: z.string(),
          }),
        )
        .default([]),
      warnings: z.array(z.string()).default([]),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      draft.schemaJson = params.schemaJson as unknown as HybridRubricSchemaDTO;
      if (params.sopMarkdown) draft.sopMarkdown = params.sopMarkdown;
      draft.aiInferences = params.aiInferences;
      draft.warnings = params.warnings;
      return { ok: true, dimensionCount: draft.schemaJson.dimensions?.length ?? 0 };
    },
  };

  const upsertDimension: RegisteredTool = {
    name: 'upsert_dimension',
    description: '新增或更新一级评分维度（dimensionId, title, maxScore?）',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      dimensionId: z.string().min(1),
      title: z.string().min(1),
      maxScore: z.number().nonnegative().optional(),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      const existing = draft.schemaJson.dimensions.find(
        (d) => d.dimensionId === params.dimensionId,
      );
      if (existing) {
        existing.title = params.title;
        if (params.maxScore !== undefined) existing.maxScore = params.maxScore;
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
    description:
      '新增或更新评估项（3.0）：method 取 EXPERT_SCORE 主观计分 / EXPERT_PASS 主观通过 / EXPERT_COMMENT 主观意见 / OBJECTIVE 客观。客观项按「应完成 / 已完成」个数录入，分两步：先选公式模型 formulaModel，再按表格写 formula（Excel 写法，可用 IF、IFS、MIN、MAX 等，只能引用应完成、已完成、完成率，计分项另可用满分）；未写 formula 时用所选模型的起始公式。公式由人工检查，不必自检。',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      dimensionId: z.string().min(1),
      itemId: z.string().regex(/^[a-z0-9_]+$/),
      title: z.string().min(1),
      method: z.enum(['EXPERT_SCORE', 'EXPERT_PASS', 'EXPERT_COMMENT', 'OBJECTIVE']),
      categoryTag: z.string().optional(),
      bonus: z.boolean().optional(),
      maxScore: z.number().positive().optional(),
      requireCommentBelowRatio: z.number().min(0).max(1).optional(),
      voteRule: z.enum(['UNANIMOUS', 'MAJORITY']).optional(),
      majorityRatio: z.number().positive().max(1).optional(),
      objectiveKind: z.enum(['SCORE', 'PASS_FAIL']).optional(),
      formulaModel: z.enum(FORMULA_MODEL_ENUM).optional(),
      formula: z.string().min(1).optional(),
      unit: z.string().max(10).optional(),
      allowNotApplicable: z.boolean().optional(),
      notApplicableScore: z.number().min(0).optional(),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      const dim = draft.schemaJson.dimensions.find((d) => d.dimensionId === params.dimensionId);
      if (!dim) {
        return { error: `维度 ${params.dimensionId} 不存在` };
      }

      let scoring: ScoringMethodDTO;
      switch (params.method) {
        case 'EXPERT_SCORE':
          if (!params.maxScore) return { error: '主观计分项需要 maxScore' };
          scoring = expertScoreMethod(params.maxScore, params.requireCommentBelowRatio ?? 0.8);
          break;
        case 'EXPERT_PASS':
          scoring = expertPassMethod(params.voteRule ?? 'UNANIMOUS', params.majorityRatio);
          break;
        case 'EXPERT_COMMENT':
          scoring = { method: 'EXPERT_COMMENT' };
          break;
        default: {
          // 两步：先选公式模型，再写公式；公式不在这里检查，由人工检查修正。
          const model = params.formulaModel ? formulaModel(params.formulaModel) : undefined;
          if (!model && !params.formula) {
            return { error: '客观项需要先选公式模型 formulaModel，再写公式 formula' };
          }
          const kind = params.objectiveKind ?? model?.kind ?? 'PASS_FAIL';
          if (kind === 'SCORE' && !params.maxScore) {
            return { error: '客观计分项需要 maxScore' };
          }
          scoring = {
            method: 'OBJECTIVE',
            kind,
            ...(kind === 'SCORE' ? { maxScore: params.maxScore } : {}),
            ...(params.unit ? { unit: params.unit } : {}),
            ...(params.allowNotApplicable ? { allowNotApplicable: true } : {}),
            ...(params.allowNotApplicable &&
            kind === 'SCORE' &&
            params.notApplicableScore !== undefined
              ? { notApplicableScore: params.notApplicableScore }
              : {}),
            formula: params.formula ?? model!.starterFormula,
          };
        }
      }

      const isScoreItem =
        scoring.method === 'EXPERT_SCORE' ||
        (scoring.method === 'OBJECTIVE' && scoring.kind === 'SCORE');
      const nextItem: HybridRubricItemDTO = {
        itemId: params.itemId,
        title: params.title,
        categoryTag: params.categoryTag,
        sopAnchor: params.itemId,
        ...(params.bonus && isScoreItem ? { bonus: true } : {}),
        scoring,
      };

      const idx = dim.items.findIndex((it) => it.itemId === params.itemId);
      if (idx >= 0) {
        dim.items[idx] = nextItem;
      } else {
        dim.items.push(nextItem);
      }
      dim.maxScore = dimensionScoreSum(dim.items);

      return { ok: true, itemId: params.itemId };
    },
  };

  const removeItem: RegisteredTool = {
    name: 'remove_item',
    description: '移除指定评估项并清理 SOP 锚点',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      itemId: z.string().min(1),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      for (const dim of draft.schemaJson.dimensions) {
        dim.items = dim.items.filter((it) => it.itemId !== params.itemId);
        dim.maxScore = dimensionScoreSum(dim.items);
      }
      draft.schemaJson.dimensions = draft.schemaJson.dimensions.filter((d) => d.items.length > 0);
      draft.sopMarkdown = removeSopAnchor(draft.sopMarkdown, params.itemId);
      return { ok: true, removed: params.itemId };
    },
  };

  const setVerdictAndRetryRule: RegisteredTool = {
    name: 'set_verdict_and_retry_rule',
    description:
      '配置及格线（passScore，null 表示不设）、判定说明与再评策略（轮次总分上限），并立即执行一次确定性试算模拟',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      passScore: z.number().positive().nullable().optional(),
      customSummaryNote: z.string().optional(),
      allowRetry: z.boolean().optional(),
      maxAttempts: z.number().int().min(1).max(20).nullable().optional(),
      attemptScoreCaps: z.array(z.number().positive()).optional(),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      const nextRule = { ...draft.schemaJson.verdictRule };
      if (params.passScore === null) delete nextRule.passScore;
      else if (params.passScore !== undefined) nextRule.passScore = params.passScore;
      if (params.customSummaryNote !== undefined) {
        nextRule.customSummaryNote = params.customSummaryNote;
      }
      draft.schemaJson.verdictRule = nextRule;
      draft.schemaJson.defaultRetryPolicy = {
        ...draft.schemaJson.defaultRetryPolicy,
        ...(params.allowRetry !== undefined ? { allowRetry: params.allowRetry } : {}),
        ...(params.maxAttempts !== undefined ? { maxAttempts: params.maxAttempts } : {}),
        ...(params.attemptScoreCaps !== undefined
          ? { attemptScoreCaps: params.attemptScoreCaps }
          : {}),
      };

      const check = HybridRubricSchema.safeParse(draft.schemaJson);
      const samples = check.valid && check.data ? simulateRubricVerdict(check.data) : [];
      return {
        ok: true,
        verdictRule: draft.schemaJson.verdictRule,
        defaultRetryPolicy: draft.schemaJson.defaultRetryPolicy,
        sampleCount: samples.length,
      };
    },
  };

  const updateSopSection: RegisteredTool = {
    name: 'update_sop_section',
    description: '补充或修改某个评估项的 SOP 评审细则说明',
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

  return [
    compileHybridRubric,
    upsertDimension,
    upsertItem,
    removeItem,
    setVerdictAndRetryRule,
    updateSopSection,
  ];
}
