# foliover — 智能体与规则引擎工程设计（AI & Harness）

> **文档编号**：DOC-05-AI-HARNESS
>
> **文档版本**：v4.0（流程与评审解耦、计分规则可配置）
>
> **目标受众**：AI 工程师、编排层后端开发、PMO / 规则资产管理员
>
> **文档定位**：本文档承接 `DOC-01-PRD`、`DOC-02-ARCH` 与 `DOC-03-API`，定义系统中**智能编排与规则引擎层**的完整工程规范——包括：**内部模型统一路由层、双层 `SkillPackage` 规则引擎、`packages/agent-harness` 五大确定性工程护栏，以及 V1 至 V3 各业务智能体在统一业务本体约束下的输入、工具、校验与人机协同契约**。本文档不涉及底层物理建表 DDL 或 SQL 存储细节（见 `DOC-04-DB`）。

---

## 1. AI 工程定位与统一模型路由层（Model Router）

### 1.1 核心工程原则

1. **确定性外壳包裹概率性内核**：
   * 大模型严禁直接变更业务本体对象的正式状态（如发布评审模板、出分、撤回评审结果或能力资产正式入库）；所有智能体执行均收敛于 `packages/agent-harness` 之内，受上下文装配、确定性校验自愈、权限门控与全链路追踪约束。
2. **业务本体语义对齐（Ontology-Grounded Reasoning）**：
   * 智能体不直接感知底层数据库表结构，而是以 `DOC-02-ARCH` 定义的统一业务对象（`Project`、`ReviewTask`、`ReviewRound`、`ReviewSubmission`、`Artifact`、`SkillPackage`、`Capability`）与语义关系作为输入契约、工具参数与输出目标。
3. **协议归一化与热路由**：
   * 无论内网模型网关底层采用何种推理引擎，系统均通过标准 OpenAI 兼容协议（`baseUrl` + `apiKey`）接入，并由模型管理组件按业务场景（`agentType`）动态路由主备模型端点，实现模型升级零代码修改、零服务重启。

### 1.2 动态路由解析与安全降级流水线

业务智能体在代码中不持有任何硬编码的模型地址、模型标识或访问密钥，运行时通过 `ModelRouterPort` 动态解析执行客户端：

```text
智能体请求执行 (agentType = "RUBRIC_COPILOT")
       │
       ▼
[ModelRouter.resolve(agentType)]
  1. 读取场景路由 AgentRoute，获取主用端点 (primaryEndpoint) 与备用端点 (fallbackEndpoint)
  2. 校验端点处于激活态 (isActive == true) 且能力类型 (capabilityType) 匹配场景要求
  3. 内存中使用主密钥解密托管的访问凭证，实例化标准 OpenAI 兼容客户端（默认 max_tokens: 8192）
       │
       ├──▶ 调用主用模型端点（受端点 timeoutMs 超时约束）
       │      └── 若触发网络超时 / 限流 / 5xx 网关异常，且配置了备用端点
       │             └──▶ 自动切换备用端点重试，并在运行追踪中标记 fallbackUsed = true
       ▼
  立即释放内存中的明文凭证引用（严禁写入运行日志或追踪快照）
```

### 1.3 全周期智能体场景与模型能力路由矩阵

| 场景标识 (`agentType`) | 演进阶段 | 要求能力类型 (`capabilityType`) | 关联业务本体对象 | 核心业务职责 |
| :--- | :--- | :--- | :--- | :--- |
| **`RUBRIC_COPILOT`** | V1 | `CHAT` | `SkillPackage` (`DRAFT`) | 辅助业务管理员配置评审模板：把 Excel/Word 旧表转成评分表草稿；通过多轮对话修改评分表；把大白话描述转成计分规则草稿并附试算样例 |
| **`VISION_PARSER`** | V2 | `VISION` | `Artifact` | 识别多模态解析器切出的系统架构图、部署拓扑图与流程图，输出组件关系描述与结构缺陷清单 |
| **`PRE_REVIEW`** | V2 | `CHAT` | `ReviewRound` / `ReviewSubmission` (`AI_AGENT`) | 结合文档文本、表格与架构图描述，对照冻结的 `ScoringRubric` 产出带页码证据锚点的初评建议单 |
| **`OPINION_SUMMARY`** | V2 | `CHAT` | `ReviewRound`（`COMPLETED`） | 读取已出分评审的得分与全部专家意见，起草评审意见汇总，供业务管理员修改确认 |
| **`MONTHLY_AUDIT`** | V3 | `CHAT` | `ReviewRound` / `AuditPolicy` | 交叉比对月报文档与只读 MCP 拉取的研发代码/工单记录，识别“有宣称无产出”注水项 |
| **`CAP_EXTRACT`** | V3 | `CHAT` | `Project` / `Artifact` / `Capability` | 从系统设计与终验文档中抽取标准化能力成果全要素卡片草稿及隐式血缘关系边 |
| **`CAP_EMBEDDING`** | V3 | `EMBEDDING` | `Capability` | 为能力成果摘要与待查重查询生成稠密语义向量，支撑安全前置的混合召回 |
| **`CAP_DEDUP`** | V3 | `CHAT` | `Capability` / `AuditPolicy` | 对混合召回的 Top-K 候选能力执行语义精排判重，输出复用、重叠合并或场景分化治理建议 |

---

## 2. 统一规则包引擎（`SkillPackage` 双层资产规范）

所有高频变动的业务口径统一资产化为不可变版本的 `SkillPackage`，由**结构契约层（`schemaJson`）**与**语义口径层（`sopMarkdown`）**组成。一经发布（`PUBLISHED`），禁止原地修改，任何调整必须克隆生成新版本号。

### 2.1 规则包类型

| 规则包类型 (`packageType`) | 启用阶段 | 结构契约层 (`schemaJson`) 职责 | 语义口径层 (`sopMarkdown`) 职责 |
| :--- | :--- | :--- | :--- |
| **`ScoringRubric`** | V1 ~ V3 | 定义评审维度、评分项分值、统计分类 `categoryTag`、低分必填理由比例；计分规则 `scoringRule`（最多评审次数 `maxRounds`、每次满分阈值 `roundScoreCaps`、合格线 `passScore`）。汇总方式固定为算术平均，不可配置。 | 定义每个分项的详细打分档位与反例库（通过 `<!-- item:xxx -->` 注释锚点与结构层双向绑定）。 |
| **`AuditPolicy`** | V3 | 定义核查分类枚举（`VERIFIED` / `UNVERIFIED_CLAIM` / `OMITTED_WORK`）或查重三级结论枚举。 | 定义月报防注水比对细则、能力查重重叠判定阈值与并存条件。 |

### 2.2 `ScoringRubric` 双层规范示例（设计节点评审）

1. **结构契约层（`schemaJson`）**：
   ```json
   {
     "schemaVersion": "1.0",
     "maxTotalScore": 100,
     "scoreStep": 0.5,
     "requireOverallComment": true,
     "scoringRule": {
       "maxRounds": 3,
       "roundScoreCaps": [100, 85, 85],
       "passScore": 85
     },
     "dimensions": [
       {
         "dimensionId": "dim_arch",
         "title": "一、系统架构与技术路线",
         "maxScore": 40,
         "items": [
           {
             "itemId": "arch_01",
             "title": "总体架构合理性与高可用设计",
             "categoryTag": "ARCHITECTURE",
             "maxScore": 20,
             "requireCommentBelowRatio": 0.8,
             "sopAnchor": "arch_01"
           },
           {
             "itemId": "arch_02",
             "title": "技术栈选型合规性与内网可运维性",
             "categoryTag": "TECH_STACK",
             "maxScore": 20,
             "requireCommentBelowRatio": 0.8,
             "sopAnchor": "arch_02"
           }
         ]
       }
     ]
   }
   ```

2. **语义口径层（`sopMarkdown` 锚点切片规范）**：
   ```markdown
   <!-- item:arch_01 -->
   ### 总体架构合理性与高可用设计（20分）
   - **16~20分（优秀）**：模块边界清晰，单点故障有明确容灾与降级策略，架构图与文字描述一致。
   - **10~15分（一般）**：主流程完整，但缺少异常重试、数据备份或容量估算说明。
   - **0~9分（不足）**：架构图缺失或存在严重紧耦合、引入未经内网批准的外部公网依赖。
   - **反例库**：若仅贴出抽象概念框图而未标明组件间通信协议与数据流向，得分不得超过 12 分。
   ```
   > **按需切片注入机制**：`packages/rubric-core` 提供 `parseSopAnchors(sopMarkdown)` 解析器，在 V2 预审时按 `itemId` 精准提取对应档位细则注入上下文，避免长文档无关口径干扰模型注意力。

---

## 3. 系统化 Agent Harness 工程底座（`packages/agent-harness`）

### 3.1 统一执行管线契约

所有智能体任务均通过 `HarnessRunner.execute(spec, input, ctx)` 统一调度。为兼容企业内网各类开源推理网关，**包含 Tool Calling 的推理循环内部统一采用非流式调用（`generateText`）**以完整获取工具调用参数与自愈结果，避免流式输出工具参数时出现 JSON 截断或索引漂移；对外需要实时反馈的任务（如评审模板对话），由上层通过阶段进度回调推送 SSE 状态事件。

```typescript
// packages/agent-harness/src/contracts.ts
export type ToolPermissionLevel = "READ_ONLY" | "DRAFT_WRITE"; // 引擎层物理不存在正式状态变更级别

export interface RegisteredTool<TParams = unknown, TResult = unknown> {
  name: string;
  description: string;
  permissionLevel: ToolPermissionLevel;
  parameters: z.ZodType<TParams>;
  execute: (params: TParams, ctx: HarnessContext) => Promise<TResult>;
}

export interface VerifyResult<TOutput> {
  valid: boolean;
  data?: TOutput;
  errors: string[]; // 结构化错误明细，用于注入下一轮自愈纠错消息
}

export interface AgentTaskSpec<TInput, TOutput> {
  agentType: string;
  skillPackageId?: string;
  ontologyVersion?: string;
  maxSteps: number;          // 工具调用步数熔断上限（默认 6）
  maxRepairRetries: number;  // 校验失败自愈重试上限（默认 2）
  tools: RegisteredTool[];
  onStageProgress?: (stage: string, detail?: string) => void;
  assembleContext: (input: TInput, ctx: HarnessContext) => Promise<{
    systemPrompt: string;
    messages: CoreMessage[]; // 包含前端传入的最近若干轮对话历史与当前请求
    inputSnapshot: Record<string, unknown>;
  }>;
  verifyOutput: (rawOutput: unknown, ctx: HarnessContext) => Promise<VerifyResult<TOutput>>;
}
```

### 3.2 五大核心工程支柱

```text
                    ┌───────────────────────────────────────────────────┐
                    │       5. 离线回归评测与 HITL 反馈飞轮 (Eval)        │
                    │  黄金样本集 / 切模型&改SOP回归门禁 / 专家改分入库    │
                    └─────────────────────────▲─────────────────────────┘
                                              │ 沉淀与评测
┌───────────────────────┐   ┌─────────────────┴─────────────────┐   ┌───────────────────────┐
│ 1. 模型路由与版本装配  │──▶│     2. 受控执行与校验自愈回路      │──▶│ 3. 工具权限与HITL门控  │
│  解析模型管理主备端点   │   │  非流式 Tool Call -> Verifier     │   │  读自动 / 写进草稿     │
│  Pinning 规则/本体版本 │   │  步数/超时熔断 + DEGRADED 降级兜底 │   │  正式状态变更物理禁用  │
└───────────────────────┘   └─────────────────┬─────────────────┘   └───────────────────────┘
                                              │ 持久化追踪存证
                    ┌─────────────────────────▼─────────────────────────┐
                    │      4. 全链路可观测与确定性回放 (Trace)            │
                    │  TraceRepositoryPort: 输入/步骤/报错/Token/耗时    │
                    └───────────────────────────────────────────────────┘
```

1. **支柱 1：动态模型解析与版本装配（Model Resolution & Version Pinning）**
   * 启动时通过 `ModelRouterPort` 解析主备模型端点并锁定默认参数（默认 `max_tokens: 8192`，防止冷启动生成完整规则包时输出截断）。
   * 强制在运行追踪记录中绑定当次使用的 `modelEndpointId`、`modelName`、`skillPackageId` 与 `ontologyVersion`，确保每一次智能体结论均可无损溯源。
   * 执行确定性上下文预算裁剪（按文档目录树与章节路由相关片段，绝不将超长整本原始文档无差别塞入上下文）。
2. **支柱 2：确定性校验与有限自愈回路（Verify-and-Repair Loop）**
   * 模型生成输出后，必须经过确定性代码校验器 `verifyOutput`：
     * **评审模板助手校验器**：调用 `RubricSchema` 校验维度满分之和 = 100、`itemId` 全表唯一；计分规则 `roundScoreCaps` 长度 = `maxRounds`、各值与 `passScore` 位于 $(0, 100]$；校验通过后调用 `simulateScoringRule` 生成试算样例随草稿返回；
     * **V2 预审校验器**：校验所有分项得分未越界、低分项包含扣分理由，且每条 `evidenceRefs` 指向的 `artifactId` 存在、`pageNo` 严格满足 $1 \le \text{pageNo} \le \text{totalPages}$；
     * **V3 本体校验器**：对照业务本体契约校验抽取的 `Capability` 必填治理属性与合法语义关系边类型。
   * **有限自愈与熔断降级**：校验失败时，Harness 将结构化 `errors[]` 注入下一轮对话触发自愈修正（上限 $N \le 2$ 次）。若超过重试上限或触发 `maxSteps`（默认 $6$ 步）熔断，状态置为 `DEGRADED`，返回带告警标记的中间草稿交由人工处理，绝不静默丢弃或写入非法数据。
3. **支柱 3：工具权限分级与 HITL 门控（Tool Permission Gate）**
   * Harness 引擎层仅允许注册 `READ_ONLY` 与 `DRAFT_WRITE` 两类工具，**物理上不存在修改正式业务状态的 `STATE_MUTATE` 工具权限**。
   * 任何涉及“发布评审模板”、“出分”、“撤回评审结果”、“能力资产正式入库”的操作，均必须由人类角色在前端界面触发确定性领域动作完成。
4. **支柱 4：全链路可观测与确定性回放（Observability & Replay）**
   * 通过 `TraceRepositoryPort` 完整记录 `inputSnapshot`、每步 Tool Call 入参/返回、Verifier 报错与重试轨迹 `steps`、Token 消耗与耗时。
   * **确定性回放**：管理员或 AI 工程师可在后台选取任意历史 `traceId`，指定新的模型端点或新版 `SkillPackage` 重新执行，并排对比新旧输出差异。
5. **支柱 5：离线回归评测与 HITL 纠偏飞轮（Eval Gate & Flywheel）**
   * **纠偏沉淀**：当专家修改 AI 预审分或负责人纠正能力查重结论时，系统留存差异样本，管理员可一键收录至黄金评测集。
   * **变更回归门禁**：在 PMO 发布新版 `sopMarkdown` 或运维切换模型端点前，可触发批量回归评测，输出四项量化门禁指标：
     * 格式与护栏一次通过率（目标 $\ge 95\%$）；
     * 引用证据页码真实有效率（目标 $100\%$）；
     * 人机打分平均绝对误差：
       $$\text{MAE} = \frac{1}{K}\sum_{k=1}^{K} \left\vert{} \hat{y}_k - y_k \right\vert{} \quad (\text{目标} \le 5.0\text{ 分})$$
     * V3 能力查重准确率与召回率。

### 3.3 Harness 分期激活策略

| 演进阶段 | 激活的 Harness 支柱 | 工程落地范围 |
| :--- | :--- | :--- |
| **V1（轻量护栏）** | 支柱 1（动态模型路由）+ 支柱 2（评审模板校验自愈）+ 支柱 3（草稿隔离）+ 支柱 4（全链路追踪） | 托管 `RUBRIC_COPILOT`，保障评审模板格式 $100\%$ 合法、单步可撤回、每次调用可追踪。 |
| **V2（完整闭环）** | 补齐支柱 1（章节路由裁剪）+ 支柱 2（页码真实性校验）+ 支柱 5（HITL 改分沉淀与离线回归门禁） | 托管 `VISION_PARSER`、`PRE_REVIEW`、`OPINION_SUMMARY`，建立模型与规则改版门禁。 |
| **V3（全域复用）** | 全面复用五大支柱 + 业务本体契约校验器 | 托管 `MONTHLY_AUDIT`、`CAP_EXTRACT`、`CAP_DEDUP`，统一观测与配额管控。 |

---

## 4. V1 智能体实现：评审模板 AI 助手（`RUBRIC_COPILOT`）

### 4.1 确定性文档预处理与异步冷启动导入

当业务管理员在评审模板配置页上传既有 Excel（`.xlsx`）或 Word（`.docx`）旧表时，为规避内网反向代理网关默认超时限制，采用**确定性清洗 + 异步作业投递**：

1. **上传即时确定性清洗（API 进程内完成）**：
   * **Excel 预处理（`exceljs`）**：遍历有效工作表，识别合并单元格区域并填充主单元格文本还原标准二维表；提取隐藏批注（`cell.note`）作为评分细则补充列拼接至表格末尾。
   * **Word 预处理（`mammoth`）**：剥离冗余排版样式，提取标准标题层级与表格为干净 Markdown。
2. **异步冷启动导入执行**：
   * 清洗后的 Markdown 文本投递为 `RUBRIC_IMPORT` 异步作业（立即返回 `202 Accepted`）；
   * 后台 Worker 调用 `HarnessRunner`（配置 `max_tokens: 8192`），通过单次 `propose_full_rubric` 工具一次性生成完整结构契约与 SOP 锚点草稿，经 `RubricSchema` 强校验自愈后输出至作业结果供前端一键填入可视化编辑器。

### 4.2 标准 Tool Calling 原子操作集

摒弃容易在本地小参数模型上出错的复杂嵌套 `Union` 约束，将评审模板修改抽象为扁平、幂等的标准 Tool Calling：

| Tool 名称 | 触发场景 | 核心扁平入参 | 确定性草稿变更动作 |
| :--- | :--- | :--- | :--- |
| `propose_full_rubric` | 上传旧表冷启动一次性生成整张评审表 | `maxTotalScore`, `dimensions[]`, `sopSections[]` | 覆盖当前草稿快照并执行 `RubricSchema` 强校验 |
| `upsert_dimension` | 新增或修改一级评审维度 | `dimensionId`, `title`, `maxScore` | 仅更新目标维度元数据，不触碰其他维度 |
| `upsert_item` | 新增或修改单个评审分项 | `dimensionId`, `itemId`, `title`, `maxScore`, `categoryTag` | 精准插入或更新指定分项 |
| `remove_item` | 删除指定评审分项 | `itemId` | 从结构契约移除分项并同步清理 `sopMarkdown` 对应锚点 |
| `update_sop_section` | 批量润色或补充某分项评分细则/反例 | `itemId`, `markdownContent` | 定位 `<!-- item:xxx -->` 区块执行精准文本替换 |
| `set_scoring_rule` | 把大白话计分要求转为计分规则（如“第二次满分 85 截断、最多评三次”） | `maxRounds`, `roundScoreCaps[]`, `passScore` | 校验后整体替换草稿中的计分规则，并返回 `simulateScoringRule` 试算样例 |
| `report_unsupported_rule` | 用户描述的规则超出可配置范围（如专家加权、去掉最高最低分、一票否决） | `requirement`, `reason` | 不修改草稿；向业务管理员明确说明“当前无法表达”，供后续需求评估 |

### 4.2b 计分规则的配置边界

* **可配置**：最多评审次数、每一次的满分阈值、合格线（即 `scoringRule` 的三个字段）。
* **固定不可配置**：汇总方式为算术平均、不加权；截断作用于平均分；平均分四舍五入保留 2 位；全部专家提交后才能出分。系统提示词中明确写入这些约束，模型不得通过工具修改。
* **超出范围**：模型必须调用 `report_unsupported_rule` 如实说明，不得用近似规则凑合；校验器拒绝任何不在 `ScoringRuleDTO` 中的字段。
* **人工确认**：草稿规则的试算样例（未截断、截断、刚好合格、不合格、最后一次不合格）显示在“计分规则”页签，业务管理员核对后点击「发布」才生效。

### 4.3 轻量多轮对话记忆、SSE 阶段推送与单步撤回

* **零持久化存储依赖的多轮记忆**：前端在内存状态中维护当前评审模板编辑会话的对话列表，发起追问时自动截取最近 **$6$ 轮** `historyMessages[]` 随请求传入，确保“把刚才减掉的 10 分加到安全维度”等连续指令具备完整上下文。
* **非流式工具执行 + SSE 阶段推送**：Harness 内部以非流式模式执行 Tool Calling 与校验自愈，同时通过回调向前端推送 SSE 阶段事件（`ANALYZING` $\rightarrow$ `TOOL_EXECUTED` $\rightarrow$ `VERIFYING` $\rightarrow$ `DONE` 及变更后的草稿快照）。
* **单步撤回护栏**：每次 Tool 执行前，系统留存变更前草稿快照栈；业务管理员点击「撤回上一步 AI 修改」即可瞬间回退，且仅当管理员人工核对版本 Diff 并触发发布领域动作后，评审模板才变为正式 `PUBLISHED` 版本。

---

## 5. V2 智能体演进：多模态辅助预审与独立动态评价

### 5.1 离线分类混合文档管道与视觉解析（`VISION_PARSER`）

V2 按需开启 AI 辅助预审时，后台异步文档管道针对不同格式执行分类处理：

```text
静态交付文档 (Artifact)
 ├── .docx / .pptx ──▶ LibreOffice Headless (内置 Noto CJK) ──▶ 标准预览 PDF
 │                                                                   │
 ├── .pdf ───────────────────────────────────────────────────────────┤
 │                                                                   ▼
 │                                                      MinerU / Docling Sidecar
 │                                                       ├── 文本与页码索引结构
 │                                                       └── 架构图/流程图 PNG 切片
 │                                                                   │
 │                                                                   ▼
 │                                                      [VISION_PARSER Agent]
 │                                                      调用模型管理 Vision 端点
 │                                                      输出架构拓扑描述与潜在缺陷
 └── .xlsx / .csv  ──▶ 确定性表格解析器 (exceljs) ──────────▶ 结构化 Markdown 表格
```

### 5.2 辅助预审（`PRE_REVIEW`）与算分隔离

1. **分维度路由预审**：Harness 遍历本次评审所用评审模板的各个维度，从解析索引中路由相关章节文本、表格摘要及 `VISION_PARSER` 生成的架构图分析描述，结合对应 `sopMarkdown` 切片调用 `PRE_REVIEW` 模型。
2. **页码证据锚定校验**：模型必须为每个评分项输出 `evidenceRefs`（`artifactId`、`pageNo`、原文摘录 `quote`），由 Harness 校验器核对页码位于对应 PDF 真实页数范围内。
3. **同结构输出、不参与计算**：
   * 预审结果生成一份 `reviewerType = AI_AGENT` 的 `ReviewSubmission`（AI 参考分）；
   * 出分动作 `CompleteRound` 只统计 `reviewerType = HUMAN` 的已提交评分，AI 预审分**绝不参与最终均分与折后分核算**；
   * 专家在打分页面点击 AI 建议上的页码徽章，离线 `pdf.js` 自动跳转至对应页高亮证据；专家的采纳或改分行为自动沉淀至 Harness 反馈飞轮。

### 5.3 评审意见汇总助手（`OPINION_SUMMARY`）

* 合格与否由出分规则确定性计算，**AI 不参与判定**。
* 评审出分（`COMPLETED`）后，业务管理员可触发 `OPINION_SUMMARY`：通过只读工具读取本次 `avgScore`、`finalScore`、各维度平均分及全部专家意见，归纳共性问题与整改建议，起草评审意见汇总；管理员修改确认后写入本次评审的 `summaryComment`。

---

## 6. V3 智能体演进：月报防注水核查与 Ontology-Lite 能力治理

### 6.1 日常研发月报交叉核查（`MONTHLY_AUDIT`）

* **只读 MCP Server 集成**：在内网部署独立只读 MCP 服务，向编排层暴露 `git_get_project_commits(projectCode, startDate, endDate)` 与 `tracker_get_closed_issues(projectCode, startDate, endDate)` 工具。
* **多源防注水比对**：`MONTHLY_AUDIT` 智能体读取月报文档宣称事项后，主动调用只读 MCP 工具核对同期代码提交统计与需求/缺陷关闭记录，对照 `AuditPolicy` 输出三类核查结果：
  * `VERIFIED`（宣称进展与工程记录吻合）；
  * `UNVERIFIED_CLAIM`（月报宣称某核心模块已完成，但同期无相关代码提交或工单闭环，标红预警）；
  * `OMITTED_WORK`（存在实质工程交付但月报未体现）。

### 6.2 业务本体契约注入（`domain_ontology.yaml`）

随领域代码仓维护一份版本化的 `domain_ontology.yaml`，与 `DOC-02-ARCH` 中的业务本体严格对齐，并在运行时注入 `CAP_EXTRACT` 与 `CAP_DEDUP` 智能体提示词及校验器，防止模型编造概念或非法语义关系：

```yaml
ontologyVersion: "1.0"
objects:
  Project:
    description: "研发立项项目，是能力成果的孵化来源"
  Artifact:
    description: "评审或研发阶段交付的静态设计文档/验收材料"
  Capability:
    description: "可复用的组织级技术/业务/数据能力资产（ATOMIC | COMPOSITE | PLATFORM）"
    requiredGovernanceAttrs:
      - producerDept      # 生产方部门
      - ownerDept         # 归属/运维责任方部门
      - deliveryForm      # SERVICE_API | SDK_LIB | DATA_MODEL | ALGORITHM | COMPONENT
      - techStack         # 技术路线（语言/框架/中间件/部署形态）
      - dependencySpec    # 依赖要求（算力/上下游接口/基础数据前置条件）

links:
  PRODUCES:       { from: Project,    to: Capability, meaning: "项目研发并产出了该能力成果" }
  EXTRACTED_FROM: { from: Capability, to: Artifact,   meaning: "能力定义溯源于某份系统设计/终验文档" }
  DEPENDS_ON:     { from: Capability, to: Capability, meaning: "运行时或构建期强依赖上游能力" }
  EVOLVES_FROM:   { from: Capability, to: Capability, meaning: "由旧版能力重构、升级或替代演进而来" }
  REUSES:         { from: Project,    to: Capability, meaning: "新项目直接复用了已有存量能力" }
  OVERLAPS_WITH:  { from: Capability, to: Capability, meaning: "经查重判定存在功能部分重叠，建议后续收敛合并" }
```

### 6.3 三层递进能力成果治理流水线

严格遵循“① 全要素台账抽取 $\rightarrow$ ② 血缘识别与关系图谱 $\rightarrow$ ③ 权限感知混合检索与两阶段判重”的治理顺序：

1. **第一层：全要素台账抽取（`CAP_EXTRACT`）**
   * 在设计与终验节点完成后触发，从交付文档中提取标准化 `Capability` 资产草稿（`DRAFT` 状态），完整填充**生产方部门、归属责任方、交付形态、技术路线与依赖要求**五大治理要素，经项目与归属负责人确认补全后转正为 `ACTIVE`。
2. **第二层：血缘识别与影响面分析**
   * `CAP_EXTRACT` 对照存量能力台账，挖掘文档中隐含的上游依赖（`DEPENDS_ON`）与旧系统重构演进关系（`EVOLVES_FROM`），生成待人工确认的语义关系边（`isVerified = false`）；人工确认后（`isVerified = true`），支撑上下游多跳血缘溯源与下线影响面分析。
3. **第三层：权限感知混合检索与两阶段判重（`CAP_DEDUP`）**
   * **阶段一（安全前置的多路混合粗排召回）**：通过基础设施适配层提供的 `CapabilityRetrievalPort.hybridSearch({ callerDept, queryText, queryVector, topK: 10 })` 执行召回。该契约强制在物理召回阶段先依据调用者所属部门与能力 `visibilityScope` 过滤权限（高密级能力对无权调用者完全不可见），再对词法检索排名 $\text{rank}_{\text{lex}}$ 与向量检索排名 $\text{rank}_{\text{vec}}$ 执行倒数排名融合（RRF，平滑常数 $k = 60$）：
     $$\text{RRF\_Score}(d) = \frac{1}{k + \text{rank}_{\text{lex}}(d)} + \frac{1}{k + \text{rank}_{\text{vec}}(d)}$$
   * **阶段二（精细语义判重与治理建议）**：`CAP_DEDUP` 智能体结合 `AuditPolicy`，逐一比对新申报能力与 Top-10 候选能力的**业务场景边界、输入输出契约、技术路线与依赖要求**，输出三类明确治理结论：
     * **`EXACT_DUPLICATE`（完全重复）**：建议直接复用存量能力并建立 `REUSES` 语义关系边，拦截重复立项；
     * **`PARTIAL_OVERLAP`（部分重叠）**：列出功能交集与技术栈差异，建议下沉公共组件并写入 `OVERLAPS_WITH` 关注边；
     * **`DISTINCT_SCENARIO`（场景分化）**：确认合理并存，输出核心差异摘要供立项专家审阅参考。