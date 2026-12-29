/**
 * 结果看板 AI 增强分析（DASHBOARD_ANALYSIS）。
 * 模型按全局优先顺序调用，只能通过只读工具按需读取底层数据（数据源由用例层按范围与权限装配），
 * 最后用 submit_analysis 提交固定结构的结果；提交内容经 zod 与出处核对，不合格时让模型修正。
 * 分析不改变任何业务状态，评审判定仍由确定性引擎产生。
 */
import { z } from 'zod';
import {
  type DashboardAnalysisDataSource,
  type DashboardAnalysisOutput,
  checkDashboardAnalysisRefs,
} from '../../domain/src/review/dashboard-analysis.ts';
import type {
  DashboardAnalysisRunInput,
  DashboardAnalysisRunResult,
} from '../../domain/src/ports/services.ts';
import type { RepositoryContext } from '../../domain/src/ports/repository-context.ts';
import type { AgentTaskSpec, CoreMessage, HarnessContext, RegisteredTool } from './contracts.ts';
import { type MockModelResponder, executeHarnessTask } from './runner.ts';
import { errorMessage } from '../../domain/src/common/errors.ts';
import { log } from '../../infrastructure/src/logger.ts';

const PointSchema = z.object({
  title: z.string().trim().min(1, '标题不能为空').max(80, '标题不超过 80 字'),
  detail: z.string().trim().min(1, '说明不能为空').max(600, '说明不超过 600 字'),
  refs: z.array(z.string().trim().min(1)).max(10, '出处不超过 10 个'),
});

export const DashboardAnalysisOutputSchema = z.object({
  summary: z.string().trim().min(1, '总体摘要不能为空').max(1500, '总体摘要不超过 1500 字'),
  findings: z.array(PointSchema).max(10, '问题或风险不超过 10 条'),
  watchItems: z.array(PointSchema).max(10, '建议关注不超过 10 条'),
});

interface AnalysisDraft {
  analysis: DashboardAnalysisOutput | null;
}

function getDraft(ctx: HarnessContext): AnalysisDraft {
  return ctx.draftState as unknown as AnalysisDraft;
}

/** 工具出错时把原因交给模型，而不是中断整次分析。 */
async function safely(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    return await fn();
  } catch (err) {
    log.warn('agent.tool_failed', { component: 'dashboard-analysis', err });
    return { error: errorMessage(err, '读取失败') };
  }
}

export function createDashboardAnalysisTools(
  dataSource: DashboardAnalysisDataSource,
): RegisteredTool[] {
  return [
    {
      name: 'get_overview',
      description:
        '读取本次分析范围的看板统计：结果分布、再评次数、打分进度人数，以及按项目集、环节、评审的分组。',
      permissionLevel: 'READ_ONLY',
      parameters: z.object({}),
      execute: () => safely(() => dataSource.getOverview()),
    },
    {
      name: 'list_projects',
      description:
        '列出范围内的项目（编号、名称、部门、行业、项目集、项目进展）及其各评审项的评审编号、环节、状态与轮次数。',
      permissionLevel: 'READ_ONLY',
      parameters: z.object({}),
      execute: () => safely(() => dataSource.listProjects()),
    },
    {
      name: 'get_project_detail',
      description:
        '读取某个项目各环节的评审结果：每轮的结论、得分、及格线、各评分项汇总、否决项、总结意见、废止原因与材料清单；打分中的轮次只有人数。',
      permissionLevel: 'READ_ONLY',
      parameters: z.object({ projectCode: z.string().trim().min(1, '请给出项目编号') }),
      execute: (p: { projectCode: string }) =>
        safely(() => dataSource.getProjectDetail(p.projectCode)),
    },
    {
      name: 'get_round_submissions',
      description:
        '读取某个已出分轮次（roundId 取自 get_project_detail）的评分规则结构与专家逐项填报（分数、判断、实测值、扣分说明、总体意见），专家只用编号，不署名。',
      permissionLevel: 'READ_ONLY',
      parameters: z.object({ roundId: z.string().trim().min(1, '请给出轮次编号') }),
      execute: (p: { roundId: string }) => safely(() => dataSource.getRoundSubmissions(p.roundId)),
    },
    {
      name: 'submit_analysis',
      description:
        '提交分析结果：summary 为总体摘要；findings 为发现的问题或风险；watchItems 为建议关注的项目。每条的 refs 写明出自哪些项目编号或评审编号。可重复提交，以最后一次为准。',
      permissionLevel: 'DRAFT_WRITE',
      parameters: DashboardAnalysisOutputSchema,
      execute: async (p: DashboardAnalysisOutput, ctx: HarnessContext) => {
        getDraft(ctx).analysis = p;
        return { ok: true };
      },
    },
  ];
}

function buildSystemPrompt(input: DashboardAnalysisRunInput): string {
  return [
    '你是 foliover 结果看板的分析助手（DASHBOARD_ANALYSIS）。',
    `分析范围：${input.scopeLabel}。`,
    '目标：帮助业务管理员了解项目和项目集本身的情况（结果、再评、卡在哪里、共性问题），不评价专家水平。',
    '先用 get_overview 与 list_projects 了解全局，再按需用 get_project_detail、get_round_submissions 读取底层明细。',
    '只依据工具返回的数据下结论，不要臆测；打分中的轮次只有人数，不要推测其结果。',
    '完成后调用 submit_analysis 提交：summary（总体摘要）、findings（发现的问题或风险）、watchItems（建议关注的项目）。',
    '每条 findings 与 watchItems 都要在 refs 写明出自哪些项目编号或评审编号，只能使用工具返回过的编号。',
    '全部使用中文。',
  ].join('\n');
}

const STATUS_LABEL: Record<string, string> = {
  PASSED: '通过',
  FAILED_RETRYABLE: '未通过可再评',
  FAILED_FINAL: '最终未通过',
  IN_PROGRESS: '评审中',
  PENDING: '未开始',
  CLOSED: '已关闭',
};

function toolResults(messages: CoreMessage[], name: string): any[] {
  return messages
    .filter((m) => m.role === 'tool' && m.name === name)
    .map((m) => {
      try {
        return JSON.parse(m.content);
      } catch {
        return null;
      }
    })
    .filter((r) => r && !r.error);
}

/**
 * 内置离线模型（mock://）：按规则读取数据并生成分析，用于内网无模型时的演示与测试。
 * 走与真实模型相同的工具与校验流程。
 */
export const dashboardAnalysisMockResponder: MockModelResponder = async (messages, _tools, ctx) => {
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const repairing = lastUser.includes('确定性校验未通过');
  if (getDraft(ctx).analysis && !repairing) {
    return { content: '分析已生成。', toolCalls: [] };
  }

  const overview = toolResults(messages, 'get_overview')[0];
  if (!overview) {
    return {
      content: '',
      toolCalls: [
        { id: 'call_overview', name: 'get_overview', argumentsJson: '{}' },
        { id: 'call_projects', name: 'list_projects', argumentsJson: '{}' },
      ],
    };
  }

  const projects: any[] = toolResults(messages, 'list_projects')[0]?.projects ?? [];
  const needsLook = projects
    .filter((p) =>
      (p.reviewItems ?? []).some(
        (i: any) =>
          i.status === 'FAILED_FINAL' || i.status === 'FAILED_RETRYABLE' || i.roundCount > 1,
      ),
    )
    .slice(0, 3);
  const details = toolResults(messages, 'get_project_detail');
  // 已经读过明细（含读取出错）就不再重复读取，避免在步数内反复调用同一工具。
  const detailRequested = messages.some(
    (m) => m.role === 'tool' && m.name === 'get_project_detail',
  );
  if (needsLook.length > 0 && !detailRequested) {
    return {
      content: '',
      toolCalls: needsLook.map((p, idx) => ({
        id: `call_detail_${idx}`,
        name: 'get_project_detail',
        argumentsJson: JSON.stringify({ projectCode: p.projectCode }),
      })),
    };
  }

  const totals = overview.totals ?? {};
  const dist = totals.distribution ?? {};
  const distText = Object.entries(STATUS_LABEL)
    .map(([k, label]) => `${label} ${Number(dist[k] ?? 0)}`)
    .join('，');
  const advisory = totals.advisory ?? {};
  const advisoryText =
    Number(advisory.itemCount ?? 0) > 0
      ? `另有建议性评审的评审项 ${Number(advisory.itemCount)} 个（已评 ${Number(advisory.reviewedCount ?? 0)}，通过 ${Number(advisory.passedCount ?? 0)}），不决定结局。`
      : '';
  const summary = `本次范围共 ${Number(totals.itemCount ?? 0)} 个决定性评审的评审项、${Number(totals.projectCount ?? 0)} 个项目：${distText}；再评 ${Number(totals.retryCount ?? 0)} 次。${advisoryText}`;

  const findings: DashboardAnalysisOutput['findings'] = [];
  const watchItems: DashboardAnalysisOutput['watchItems'] = [];
  for (const d of details) {
    const code = String(d.project?.projectCode ?? '');
    for (const item of d.reviewItems ?? []) {
      const refs = [code, String(item.reviewCode ?? '')].filter(Boolean);
      const released = (item.rounds ?? []).filter((r: any) => r.state === 'RELEASED');
      const last = released[released.length - 1];
      if ((item.status === 'FAILED_FINAL' || item.status === 'FAILED_RETRYABLE') && last) {
        const failedItems = (last.itemResults ?? [])
          .filter((r: any) => r.passed === false)
          .map((r: any) => r.title);
        const parts = [
          `最近一轮（第 ${last.round} 轮）得分 ${last.finalScore ?? '无'}，及格线 ${last.passScore ?? '无'}`,
        ];
        if (failedItems.length > 0) parts.push(`未达标的评分项：${failedItems.join('、')}`);
        findings.push({
          title: `${code} ${item.stageName ?? ''}评审${STATUS_LABEL[item.status]}`,
          detail: `${parts.join('；')}。`,
          refs,
        });
      }
      if (item.status === 'FAILED_RETRYABLE') {
        watchItems.push({ title: `${code} 待再评`, detail: '已出分未通过，可以安排再评。', refs });
      } else if (item.status === 'IN_PROGRESS' && released.length > 0) {
        watchItems.push({
          title: `${code} 再评进行中`,
          detail: `已评 ${released.length} 轮，本轮仍在打分。`,
          refs,
        });
      }
    }
  }

  return {
    content: '',
    toolCalls: [
      {
        id: 'call_submit',
        name: 'submit_analysis',
        argumentsJson: JSON.stringify({
          summary,
          findings: findings.slice(0, 10),
          watchItems: watchItems.slice(0, 10),
        }),
      },
    ],
  };
};

export async function runDashboardAnalysisAgent(
  params: { repos: Pick<RepositoryContext, 'models' | 'traces'> } & DashboardAnalysisRunInput,
): Promise<DashboardAnalysisRunResult> {
  const { repos, ...input } = params;
  const ctx: HarnessContext = {
    traceId: input.traceId,
    actorId: input.actorId,
    draftState: { analysis: null } satisfies AnalysisDraft as unknown as Record<string, unknown>,
  };
  const spec: AgentTaskSpec<Record<string, never>, DashboardAnalysisOutput> = {
    agentType: 'DASHBOARD_ANALYSIS',
    maxSteps: 10,
    maxRepairRetries: 2,
    tools: createDashboardAnalysisTools(input.dataSource),
    onStageProgress: input.onStageProgress,
    async assembleContext() {
      return {
        systemPrompt: buildSystemPrompt(input),
        messages: [{ role: 'user', content: '请按上述要求读取数据并完成分析。' }],
        inputSnapshot: { scopeType: input.scopeType, scopeLabel: input.scopeLabel },
      };
    },
    async verifyOutput(_raw, c) {
      const draft = getDraft(c);
      if (!draft.analysis) {
        return { valid: false, errors: ['尚未调用 submit_analysis 提交分析结果'] };
      }
      const parsed = DashboardAnalysisOutputSchema.safeParse(draft.analysis);
      if (!parsed.success) {
        return {
          valid: false,
          errors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
        };
      }
      const refErrors = checkDashboardAnalysisRefs(parsed.data, input.allowedRefs);
      if (refErrors.length > 0) return { valid: false, errors: refErrors };
      return { valid: true, data: parsed.data, errors: [] };
    },
  };

  const res = await executeHarnessTask({
    repos,
    spec,
    input: {},
    ctx,
    mockResponder: dashboardAnalysisMockResponder,
  });
  return {
    status: res.status,
    traceRecordId: res.traceRecordId,
    output: res.status === 'SUCCEEDED' ? res.output : undefined,
    errors: res.errors,
    modelName: res.modelName,
    toolsUsed: [...new Set(res.appliedTools)],
  };
}
