// AI 模型端点配置的仓储接口。

/** 本應用使用的模型端點。priority 越小越先呼叫：第 1 個是主模型，其餘依序備用。 */
export interface ModelConfigRecord {
  id: string;
  displayName: string;
  providerType: string;
  priority: number;
  baseUrl: string;
  apiKeyEncrypted: string;
  apiKeyMask: string;
  modelName: string;
  defaultParams: Record<string, unknown>;
  timeoutMs: number;
  isActive: boolean;
  lastTestedAt?: string | null;
  lastTestStatus?: 'OK' | 'FAILED' | null;
  lastTestLatencyMs?: number | null;
  /** 智能体最近一次成功调用这个模型的时间。 */
  lastCallOkAt?: string | null;
  /** 最近一次调用失败的时间与说明（已归类）。 */
  lastCallFailedAt?: string | null;
  lastCallError?: string | null;
  /** 连续失败次数，成功一次即清零。 */
  consecutiveCallFailures?: number;
  createdAt: string;
}

/** 一次模型调用的结果：成功，或失败及其说明。 */
export type ModelCallOutcome = { ok: true } | { ok: false; error: string };

/** AI 模型端点配置（ai_model_config）与优先顺序。 */
export interface ModelConfigRepository {
  /** 依優先順序（priority, created_at）排好的全部模型。 */
  listModels(): Promise<ModelConfigRecord[]>;
  findModelById(modelId: string): Promise<ModelConfigRecord | undefined>;
  createModel(input: {
    id: string;
    displayName: string;
    baseUrl: string;
    apiKeyEncrypted: string;
    apiKeyMask: string;
    modelName: string;
    defaultParams: Record<string, unknown>;
    timeoutMs: number;
    createdBy: string;
  }): Promise<void>;
  updateModel(
    modelId: string,
    patch: {
      displayName: string;
      baseUrl: string;
      apiKeyEncrypted: string;
      apiKeyMask: string;
      modelName: string;
      defaultParams: Record<string, unknown>;
      timeoutMs: number;
      isActive: boolean;
      updatedBy: string;
      /** 地址、密钥、模型标识或超时改了：清掉最近调用结果，旧的失败不再说明新配置。 */
      resetCallHealth: boolean;
    },
  ): Promise<void>;
  recordModelTestResult(modelId: string, status: 'OK' | 'FAILED', latencyMs: number): Promise<void>;
  /** 记下智能体一次调用的结果：成功清零连续失败次数，失败加一并记说明。模型已删除时什么也不做。 */
  recordModelCallOutcome(modelId: string, outcome: ModelCallOutcome): Promise<void>;
  deleteModel(modelId: string): Promise<void>;
  /** 依傳入順序重排優先順序（第 1 個成為主模型）；ids 必須剛好是全部模型。 */
  reorderModels(orderedIds: string[], actorId: string): Promise<void>;
}
