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
  createdAt: string;
}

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
    },
  ): Promise<void>;
  recordModelTestResult(modelId: string, status: 'OK' | 'FAILED', latencyMs: number): Promise<void>;
  deleteModel(modelId: string): Promise<void>;
  /** 依傳入順序重排優先順序（第 1 個成為主模型）；ids 必須剛好是全部模型。 */
  reorderModels(orderedIds: string[], actorId: string): Promise<void>;
}
