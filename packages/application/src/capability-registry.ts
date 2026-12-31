/**
 * 轻量统一能力注册表（DOC-10 §6.3）：
 * 用统一的声明式描述符登记核心语义读模型（query）与关键业务流转动作（action），
 * 供 REST 网关、内部 Agent 与未来 MCP / Skill 薄包装复用，天然带 Zod 校验、权限与成绩盲视声明。
 */
import { z } from 'zod';
import { can, isScoreBlind, type GateCapability } from '../../domain/src/common/permissions.ts';
import type { UserRecord } from '../../domain/src/common/types.ts';
import type { UseCaseContext } from './context.ts';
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
