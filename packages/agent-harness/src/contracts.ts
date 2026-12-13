import type { z } from 'zod';

export type ToolPermissionLevel = 'READ_ONLY' | 'DRAFT_WRITE';

export interface CoreMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  name?: string;
}

export interface HarnessContext {
  traceId: string;
  actorId?: string;
  draftState: Record<string, unknown>;
}

export interface RegisteredTool<TParams = any, TResult = any> {
  name: string;
  description: string;
  permissionLevel: ToolPermissionLevel;
  parameters: z.ZodType<TParams>;
  execute: (params: TParams, ctx: HarnessContext) => Promise<TResult>;
}

export interface VerifyResult<TOutput> {
  valid: boolean;
  data?: TOutput;
  errors: string[];
}

export interface AgentTaskSpec<TInput, TOutput> {
  /** 只用來標記執行紀錄是哪種工作；選模型一律走全域的優先順序清單。 */
  agentType: string;
  skillPackageId?: string;
  businessRefId?: string;
  ontologyVersion?: string;
  maxSteps: number;
  maxRepairRetries: number;
  tools: RegisteredTool[];
  onStageProgress?: (stage: string, detail?: string) => void;
  assembleContext: (
    input: TInput,
    ctx: HarnessContext,
  ) => Promise<{
    systemPrompt: string;
    messages: CoreMessage[];
    inputSnapshot: Record<string, unknown>;
  }>;
  verifyOutput: (rawOutput: unknown, ctx: HarnessContext) => Promise<VerifyResult<TOutput>>;
}

export interface ResolvedModelEndpoint {
  id: string;
  displayName: string;
  baseUrl: string;
  apiKey: string;
  modelName: string;
  defaultParams: { temperature?: number; max_tokens?: number };
  timeoutMs: number;
}
