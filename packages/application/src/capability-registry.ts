/**
 * 轻量统一能力注册表（DOC-10 §6.3）：
 * 用统一的声明式描述符登记核心语义读模型（query）与关键业务流转动作（action），
 * 供 REST 网关、内部 Agent 与未来 MCP / Skill 薄包装复用，天然带 Zod 校验、权限与成绩盲视声明。
 */
import { z } from 'zod';
import { DomainError } from '../../domain/src/common/errors.ts';
import { can, isScoreBlind, type GateCapability } from '../../domain/src/common/permissions.ts';
import type { UserRecord } from '../../domain/src/common/types.ts';
import type { UseCaseContext } from './context.ts';
import { getBusinessAuditFeed } from './views/audit-feed.ts';
import { getProjectOverview } from './views/project-overview.ts';
import { quickSearch } from './views/quick-search.ts';
import { getTaskContext } from './views/task-context.ts';
import { getWorkspaceSummary } from './views/workspace-summary.ts';

export type CapabilityDomain =
  | 'base'
  | 'scheduler'
  | 'review'
  | 'check'
  | 'capability'
  | 'notification'
  | 'dashboard';

export type CapabilityKind = 'query' | 'action';

export interface CapabilityDescriptor<TInput = unknown, TOutput = unknown> {
  id: string;
  ontologyRef: string;
  domain: CapabilityDomain;
  kind: CapabilityKind;
  title: string;
  description: string;
  inputSchema: z.ZodType<TInput>;
  requiredCapability?: GateCapability;
  /** 系统管理员（成绩盲视）是否允许调用 */
  scoreBlindSafe: boolean;
  handler: (ctx: UseCaseContext, input: TInput) => Promise<TOutput>;
}

const registry = new Map<string, CapabilityDescriptor<unknown, unknown>>();

export function registerCapability<TInput, TOutput>(
  desc: CapabilityDescriptor<TInput, TOutput>,
): void {
  registry.set(desc.id, desc as CapabilityDescriptor<unknown, unknown>);
}

export function findCapability(id: string): CapabilityDescriptor<unknown, unknown> | undefined {
  return registry.get(id);
}

/** 按类型、领域与当前用户权限/成绩盲视规则列出可用能力（未来 MCP Tool 导出入口） */
export function listCapabilities(filter?: {
  kind?: CapabilityKind;
  domain?: CapabilityDomain;
  actor?: UserRecord;
}): CapabilityDescriptor<unknown, unknown>[] {
  const out: CapabilityDescriptor<unknown, unknown>[] = [];
  for (const desc of registry.values()) {
    if (filter?.kind && desc.kind !== filter.kind) continue;
    if (filter?.domain && desc.domain !== filter.domain) continue;
    if (filter?.actor) {
      if (isScoreBlind(filter.actor) && !desc.scoreBlindSafe) continue;
      if (desc.requiredCapability && !can(filter.actor, desc.requiredCapability)) continue;
    }
    out.push(desc);
  }
  return out;
}

export interface McpToolDefinition {
  /** 标准 MCP Tool 名称（如 `foliover_workspace_summary`） */
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    ontologyRef: string;
    domain: CapabilityDomain;
    scoreBlindSafe: boolean;
  };
}

/**
 * 导出标准 MCP / Agent Skill Tool 清单（DOC-10-COMMON-CAPABILITIES §5.1）：
 * 自动将 Zod 输入契约转为 JSON Schema，并按角色权限与成绩盲视规则过滤。
 */
export function exportMcpTools(filter?: {
  kind?: CapabilityKind;
  domain?: CapabilityDomain;
  actor?: UserRecord;
}): McpToolDefinition[] {
  return listCapabilities(filter).map((desc) => ({
    name: `foliover_${desc.id.replaceAll('.', '_')}`,
    title: desc.title,
    description: desc.description,
    inputSchema: z.toJSONSchema(desc.inputSchema) as Record<string, unknown>,
    annotations: {
      readOnlyHint: desc.kind === 'query',
      ontologyRef: desc.ontologyRef,
      domain: desc.domain,
      scoreBlindSafe: desc.scoreBlindSafe,
    },
  }));
}

/** 统一能力执行入口：集中校验存在性、成绩盲视、权限门禁与 Zod 输入契约 */
export async function invokeCapability(
  ctx: UseCaseContext,
  id: string,
  rawInput: unknown,
): Promise<unknown> {
  const desc = registry.get(id);
  if (!desc) {
    throw new DomainError('NOT_FOUND', `未注册的能力：${id}`);
  }
  if (isScoreBlind(ctx.actor) && !desc.scoreBlindSafe) {
    throw new DomainError(
      'FORBIDDEN_ROLE',
      `当前账号受成绩盲视隔离，不能调用能力「${desc.title}」`,
    );
  }
  if (desc.requiredCapability && !can(ctx.actor, desc.requiredCapability)) {
    throw new DomainError('FORBIDDEN_ROLE', `当前账号缺少调用能力「${desc.title}」所需权限`);
  }
  const parsed = desc.inputSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0]?.message ?? '参数格式无效';
    throw new DomainError('VALIDATION_ERROR', `能力「${desc.title}」入参校验失败：${first}`);
  }
  return desc.handler(ctx, parsed.data);
}

// 首批核心语义读模型注册（后续流转动作与读模型按需渐进接入）
registerCapability({
  id: 'workspace.summary',
  ontologyRef: 'workspace.summary',
  domain: 'notification',
  kind: 'query',
  title: '角色工作台摘要',
  description:
    '按当前用户角色聚合待确认、待组织、本人项目与项目集推进概览（系统管理员仅返回运维摘要）',
  inputSchema: z.object({}),
  scoreBlindSafe: true,
  handler: (ctx) => getWorkspaceSummary(ctx),
});

registerCapability({
  id: 'task.context',
  ontologyRef: 'task.context',
  domain: 'scheduler',
  kind: 'query',
  title: '任务上下文与阻塞诊断',
  description: '读取任务所属项目集与环节、同环节兄弟任务、前置任务、办理步骤、执行器摘要与阻塞项',
  inputSchema: z.object({ taskId: z.string().min(1) }),
  scoreBlindSafe: false,
  handler: (ctx, input) => getTaskContext(ctx, input),
});

registerCapability({
  id: 'project.overview',
  ontologyRef: 'project.overview',
  domain: 'base',
  kind: 'query',
  title: '项目全景视图',
  description: '读取项目当前环节与推出依据、5 个环节评审/检查/资料概览以及关联能力与成果',
  inputSchema: z.object({ projectId: z.string().min(1) }),
  scoreBlindSafe: false,
  handler: (ctx, input) => getProjectOverview(ctx, input),
});

registerCapability({
  id: 'search.quick',
  ontologyRef: 'search.quick',
  domain: 'base',
  kind: 'query',
  title: '全局快速定位检索',
  description: '按关键词在当前用户可见范围内检索项目集、项目、评审、能力与成果',
  inputSchema: z.object({ q: z.string().optional() }),
  scoreBlindSafe: true,
  handler: (ctx, input) => quickSearch(ctx, input),
});

registerCapability({
  id: 'audit.feed',
  ontologyRef: 'audit.feed',
  domain: 'dashboard',
  kind: 'query',
  title: '业务进展审计语义流',
  description: '按全局/项目集/单项目粒度返回经角色权限隔离脱敏并转译后的业务进展日志',
  inputSchema: z.object({
    scope: z.enum(['global', 'project_set', 'project']).optional(),
    projectSetId: z.string().optional(),
    projectId: z.string().optional(),
    tier: z.enum(['MILESTONE', 'OPERATION', 'GOVERNANCE']).optional(),
    cursor: z.number().int().positive().optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
  }),
  scoreBlindSafe: true,
  handler: (ctx, input) => getBusinessAuditFeed(ctx, input),
});
