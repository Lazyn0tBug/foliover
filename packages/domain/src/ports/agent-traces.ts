// AI 执行记录的仓储接口。

export interface AgentTraceRepository {
  createRunTrace(input: {
    id: string;
    traceId: string;
    agentType: string;
    businessRefId?: string | null;
    triggeredBy?: string | null;
    modelConfigId: string;
    modelName: string;
    skillPackageId?: string | null;
    ontologyVersion?: string | null;
    inputSnapshot: Record<string, unknown>;
  }): Promise<void>;
  completeRunTrace(
    traceRecordId: string,
    patch: {
      status: 'SUCCEEDED' | 'DEGRADED' | 'FAILED';
      steps: Array<Record<string, unknown>>;
      outputPayload: Record<string, unknown>;
      retryCount: number;
      promptTokens: number;
      completionTokens: number;
      latencyMs: number;
      /** 實際回答的模型（換到備用模型時與建立時不同）。 */
      modelConfigId?: string;
      modelName?: string;
    },
  ): Promise<void>;
  /** 早于给定时间（ISO）生成的记录，只取 id、种类与业务关联 id（不读输入、步骤与输出）。 */
  listRunTraceRefsBefore(
    createdBefore: string,
  ): Promise<Array<{ id: string; agentType: string; businessRefId: string | null }>>;
  /** 按 id 删除记录，返回删除条数；看板分析结果里对它的引用由外键置空。 */
  deleteRunTraces(ids: readonly string[]): Promise<number>;
}
