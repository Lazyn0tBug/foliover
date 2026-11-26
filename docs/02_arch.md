# foliover — 系统架构与业务模型设计（ARCH）

> **文档编号**：DOC-02-ARCH
>
> **文档版本**：v4.0（流程与评审解耦、计分规则可配置）
>
> **关联文档**：总览导航 `README.md` $\cdot$ 业务需求 `DOC-01-PRD` $\cdot$ 接口契约 `DOC-03-API` $\cdot$ 数据持久化 `DOC-04-DB` $\cdot$ 智能体工程 `DOC-05-AI-HARNESS` $\cdot$ 实施排期 `DOC-06-IMPL-PLAN`
>
> **目标受众**：系统架构师、领域建模师、全栈研发工程师、运维工程师
>
> **文档定位**：本文档承接 `DOC-01-PRD`，在系统架构层与领域层之间建立严格的**抽象隔离屏障**——定义 **`foliover`** 的**四层依赖倒置架构、统一业务模型（对象 — 关系 — 状态 — 业务动作 — 业务事件）、8 大内建工程支撑规范、并发一致性边界以及纯内网部署拓扑**。本文档不涉及任何物理数据库表结构（见 `DOC-04-DB`）或对外 HTTP 路由协议（见 `DOC-03-API`）。

---

## 1. 系统分层架构与核心设计原则

### 1.1 核心架构原则

1. **业务模型驱动**：
   * 用“业务对象 — 对象关系 — 业务动作”刻画全系统业务，业务人员、研发团队与智能体使用同一套术语（见 2.0 对照表与 `DOC-01-PRD` 术语表）。
   * 无论数据库物理表如何拆分合并，业务流程都严格依据业务模型中的状态与规则校验流转。
2. **四层依赖倒置与抽象隔离（Strict Layer Isolation）**：
   * 严格遵循洋葱/六边形分层架构：**边界接入层（Interface）** $\rightarrow$ **用例编排层（Application）** $\rightarrow$ **核心业务层（Domain）** $\rightarrow$ **基础设施适配层（Infrastructure）**。
   * 所有源代码依赖方向单向指向内层：核心业务层零感知 PostgreSQL 物理表结构、HTTP 框架或外部模型网关实现；持久化仓储（Repository）、内部模型客户端与文件存储均作为基础设施适配器实现内层定义的抽象端口（Ports）。
3. **专家评分与 AI 参考分同结构、严隔离**：
   * 人类专家（V1）与 V2 的 AI 预审使用同一种评分结构（`ReviewSubmission`）、同一套校验器与前端动态评分表（SDUI）；计算最终得分时只统计 `reviewerType = HUMAN` 的已提交评分，AI 参考分永不参与。
4. **纯内网极简基线（Zero-Bloat Intranet Baseline）**：
   * V1 阶段坚持**零 Python、零 Redis、零 DuckDB、零 LibreOffice、零外部 SSO**，仅需单一全栈运行时进程（Bun）与关系型数据库底座（PostgreSQL）即可在物理断网内网稳健运行；企业内部大模型统一通过标准 OpenAI 兼容协议接入。

### 1.2 四层逻辑架构图

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ 1. 边界接入层 (Interface Layer)                                             │
│    • React 19 SDUI 动态渲染终端（专家打分页 / 出分结果对比表 / 评审模板编辑器） │
│    • REST / SSE 契约网关（身份鉴权、同源头校验、双层权限守卫、DTO 边界转换）     │
├─────────────────────────────────────┬──────────────────────────────────────┤
│                                     │ 调用应用用例 (Invoke Use Cases)       │
│                                     ▼                                      │
│ 2. 用例编排层 (Application Layer)                                           │
│    • 工作单元（Unit of Work）事务边界协调、领域事件发布、异步作业派发           │
│    • Agent Harness 工程底座（模型路由解析、校验自愈循环、权限门控、追踪评测）    │
├─────────────────────────────────────┬──────────────────────────────────────┤
│                                     │ 执行业务动作 (Execute Domain Actions)│
│                                     ▼                                      │
│ 3. 核心业务层 (Domain Layer) —— 纯业务逻辑，零外部框架依赖                    │
│    • 业务对象 (Objects) 与生命周期状态机 (State Machines)                     │
│    • 语义关系拓扑 (Semantic Links) 与业务不变量 (Business Invariants)         │
│    • 确定性规则引擎（评审模板校验、平均分与按次截断、合格判定、评分说明切片）        │
├─────────────────────────────────────▲──────────────────────────────────────┤
│                                     │ 实现仓储与网关端口 (Adapters)         │
│ 4. 基础设施适配层 (Infrastructure Layer)                                     │
│    • PostgreSQL 持久化仓储实现 / 原生异步队列 / 只追加业务审计写入器            │
│    • 标准 OpenAI 兼容模型客户端 / 内容寻址文件存储 / V2 文档解析 Sidecar       │
└────────────────────────────────────────────────────────────────────────────┘
```

### 1.3 `foliover` Monorepo 工程组织规范

```text
foliover/
├── apps/
│   ├── web/                    # [边界层] React 19 + Tailwind + shadcn/ui + SDUI 动态表单
│   ├── api/                    # [边界与编排层] Bun + Hono 网关与用例服务
│   └── worker/                 # [编排与基础设施层] 异步作业消费者、事件中继、GC 与定时双备份
├── packages/
│   ├── domain/                 # [核心业务层] process/（流程模块）与 review/（评审模块）两个子模块，互不直接依赖；业务对象、状态、业务动作、规则校验与仓储端口契约
│   ├── rubric-core/            # [核心业务层] 评审模板契约、评分表校验器与确定性算分（平均分、按次截断、合格判定）
│   ├── agent-harness/          # [编排护栏层] 模型路由、校验自愈、权限门控、全链路追踪与离线评测
│   ├── infrastructure/         # [基础设施层] PostgreSQL 仓储实现、加密组件、文件存储与模型适配器
│   └── db/                     # [基础设施层] Drizzle Schema、SQL 迁移脚本与 db:seed
└── services/                   # [V2 扩展] 离线多模态文档解析独立 Sidecar 容器
```

> **架构依赖静态守卫**：通过 TypeScript Project References 与静态导入检查工具强制约束 `packages/domain` 与 `packages/rubric-core` 禁止导入任何外层包（如 `drizzle-orm`、`hono`、`react`、`@ai-sdk/openai`），保证核心领域模型 100% 纯净可测。

---

## 2. 业务模型（Business Model）

本节用**业务对象 — 对象关系 — 状态 — 业务动作 — 业务事件**定义 `foliover` 的业务模型。业务术语与 `DOC-01-PRD` 第 2 节术语表一致。

### 2.0 模块划分与术语对照

业务层分为两个**相互独立**的模块，只通过“节点挂接评审”这一个点连接：

```text
┌──────────── 流程模块（Process）────────────┐        ┌──────────── 评审模块（Review）────────────┐
│ StageDefinition（流程节点定义）              │        │ SkillPackage（评审模板：评分表 + 计分规则） │
│ Project / ProjectNode（项目与项目节点）      │ 挂接    │ ReviewTask（某节点上的一项评审任务）        │
│ 只管：节点顺序、节点何时完成、项目推进        │◀──────▶│ ReviewRound / ReviewSubmission            │
│ 不读写评审的分数与过程                        │ 结果事件 │ 只管：怎么评、怎么算分、结果是否合格        │
└────────────────────────────────────────────┘        └──────────────────────────────────────────┘
```

* **挂接**：流程节点定义中配置挂接的评审模板（0 个或多个）；创建项目时为每个挂接生成一个 `ReviewTask`。
* **结果事件**：评审模块在评审任务结果变化时发出 `ReviewTaskResultChanged`（合格 / 不合格 / 终止 / 撤回后恢复）；流程模块据此判断节点是否完成、项目是否推进或中止。两个模块在**同一个数据库事务**内由应用层编排，但互不直接读写对方的数据。

| 业务术语（PRD） | 代码标识 | 所属模块 | 说明 |
| :--- | :--- | :--- | :--- |
| 项目流程（节点定义） | `StageDefinition` / `StageReviewBinding` | 流程 | 节点名称、顺序、挂接的评审模板 |
| 项目节点 | `ProjectNode` | 流程 | 某项目的一个节点，创建项目时按流程快照生成 |
| 提交评审 | `SubmitNode` | 流程 | 业务管理员确认节点工作完成，所挂评审任务变为待发起 |
| 确认完成 | `ConfirmNode` | 流程 | 没有挂评审的节点由业务管理员确认完成 |
| 评审模板 | `SkillPackage`（`packageType = SCORING_RUBRIC`） | 评审 | 评分表 `schemaJson` + 计分规则 `scoringRule` + 评分说明 `sopMarkdown`，版本化 |
| 计分规则 | `ScoringRule` | 评审 | `maxRounds`、`roundScoreCaps[]`、`passScore` |
| 评审任务 | `ReviewTask` | 评审 | 某项目某节点上挂接的一项评审 |
| 第 N 次评审 | `ReviewRound`（`roundNo = N`） | 评审 | 一次具体评审 |
| 专家分配 | `ExpertAssignment` | 评审 | 某次评审与某位专家的分配关系 |
| 专家评分 | `ReviewSubmission` | 评审 | 一位专家对一次评审的完整评分 |
| 出分 | `CompleteRound` | 评审 | 平均 → 按本次满分阈值截断 → 与合格线比较 |
| 退回修改 | `ReturnSubmission` | 评审 | 出分前把专家评分退回草稿 |
| 更换专家 | `ReplaceExpert` | 评审 | 打分期间更换未提交的专家 |
| 撤回评审结果 | `VoidRound` | 评审 | 出分后撤回本次结果：本次作废、不计次数 |
| 行业回避 | `IndustryAvoidance` | 评审 | 专家行业 ≠ 项目行业 |

> **命名约定**：所有状态与枚举值在领域层、API 与数据库中统一使用 `UPPER_SNAKE_CASE`；JSON 字段统一使用 `camelCase`。

### 2.1 业务对象

#### A. 组织与平台
* **`User`（人员）**：账号、姓名、所属部门、**所属行业**（`industryCode`）、平台角色（`SYS_ADMIN` / `BIZ_ADMIN` / `USER`）、是否在专家库（`isExpert`）、账号状态（`ACTIVE` / `DISABLED`；登录锁定由 `lockedUntil` 表示）。
* **`Session`（登录会话）**：登录后的访问凭证，有有效期，可被即时注销。
* **`ModelEndpoint`（内部模型服务）**：类型（`CHAT` / `VISION` / `EMBEDDING`）、OpenAI 兼容地址、加密保存的密钥、默认参数、最近连通状态。
* **`AgentRoute`（模型用途绑定）**：把某个 AI 用途（如评审模板助手）绑定到主用与备用 `ModelEndpoint`。
* **`AuditRecord`（操作日志）**：记录关键操作，包含操作人（系统任务为空）、原因、操作前后数据，不可修改或删除。

#### B. 流程模块
* **`StageDefinition`（流程节点定义）**：节点编码、名称、顺序、是否启用。默认预置立项、设计、研发、验收测试、初验、终验。**修改只影响之后新建的项目。**
* **`StageReviewBinding`（节点挂接评审）**：某个节点定义挂接的评审模板（按模板编码 `packageCode` 挂接，0 个或多个）。
* **`Project`（项目）**：所属部门、**所属行业**、负责人、成员、可见范围（`PUBLIC_INTERNAL` / `DEPT_ONLY` / `RESTRICTED`）、当前节点、项目状态（`IN_PROGRESS` 进行中 / `COMPLETED` 已完成 / `SUSPENDED` 已中止）。
* **`ProjectNode`（项目节点）**：创建项目时按当时启用的 `StageDefinition` 一次性生成，保存节点编码、名称、顺序的快照；状态见 2.3。

#### C. 评审模块（V1 核心）
* **`SkillPackage`（评审模板）**：版本化，发布后不可修改。包含：
  * **评分表**（`schemaJson`）：维度、评分项、满分（总分 100）、打分步长、低分必填理由比例、统计分类；
  * **计分规则**（`schemaJson.scoringRule`）：`maxRounds`（最多评审次数，默认 3）、`roundScoreCaps`（每一次的满分阈值，默认 `[100, 85, 85]`，长度 = `maxRounds`）、`passScore`（合格线，默认 85）；
  * **评分说明**（`sopMarkdown`）：每个评分项的评分档位与示例。
* **`ReviewTask`（评审任务）**：某项目某节点上挂接的一项评审（如“A 项目 · 终验 · 技术评审”）。创建项目时按挂接生成；**发起第 1 次评审时锁定评审模板版本**，后续各次沿用；记录状态、已用次数，当前结果指向最近一次已出分的评审。
* **`ReviewRound`（第 N 次评审）**：创建时确定次数 `roundNo`、本次满分阈值 `scoreCap = roundScoreCaps[N-1]`、合格线快照、材料与专家名单；出分后保存平均分、最终得分、是否截断、是否合格。
* **`ExpertAssignment`（专家分配）**：分配方式（`MANUAL` / `SUGGESTED` / `REPLACEMENT`）、是否被更换。
* **`Artifact`（评审材料）**：项目级上传的静态文件，发起评审时选定，打分期间不可变更，可被多次评审选用。
* **`ReviewSubmission`（专家评分）**：各评分项得分、扣分理由、综合意见。V2 起 AI 参考分也使用同一结构（`reviewerType = AI_AGENT`），但**永不参与计算**。

#### D. 研发生态与能力治理（V3）
* **`Capability`（能力成果）**：从项目中沉淀的可复用能力（`ATOMIC` / `COMPOSITE` / `PLATFORM`），要素包括生产方部门、归属与运维责任方、交付形态、技术路线、依赖要求及可见范围。

### 2.2 对象关系

```text
[流程模块]
  StageDefinition ──[HAS_BINDING]──▶ StageReviewBinding ──(packageCode)──▶ SkillPackage（评审模块）
  Project ──[HAS_NODE]──▶ ProjectNode × N（按顺序，创建时由 StageDefinition 快照生成）
  Project ──[CURRENT_NODE]──▶ ProjectNode
  User ──[MEMBER_OF]──▶ Project

[挂接点]
  ProjectNode ──[HAS_REVIEW]──▶ ReviewTask × M（创建时由 StageReviewBinding 生成，M ≥ 0）

[评审模块]
  ReviewTask ──[USES_TEMPLATE]──▶ SkillPackage（第 1 次发起时锁定版本）
  ReviewTask ──[CURRENT_RESULT]──▶ ReviewRound（最近一次已出分）
  ReviewTask ──[HAS_ROUND]──▶ ReviewRound ──[USES_MATERIAL]──▶ Artifact
                                   ├──[ASSIGNED]──▶ User（ExpertAssignment，受行业回避约束）
                                   └──[HAS_SUBMISSION]──▶ ReviewSubmission

[V3 能力治理]
  Project ──[PRODUCES]──▶ Capability ──[EXTRACTED_FROM]──▶ Artifact
                             ├──[DEPENDS_ON]────▶ Capability
                             └──[EVOLVES_FROM]──▶ Capability
  Project ──[REUSES]────▶ Capability
  Capability ──[OVERLAPS_WITH]──▶ Capability
```

### 2.3 状态

#### 1. `SkillPackage`（评审模板）
`DRAFT`（草稿） → `PUBLISHED`（已发布，永久不可修改） → `ARCHIVED`（已停用，不能挂接到新项目，历史可读）。

#### 2. `ProjectNode`（项目节点，流程模块）

```text
 NOT_STARTED 未开始 ──(前一节点完成)──▶ IN_PROGRESS 进行中
                                         │
                ┌────────────────────────┼───────────────────────────┐
                │ [ConfirmNode]（没有挂评审）                         │ [SubmitNode]（挂了评审）
                ▼                                                    ▼
           COMPLETED 已完成 ◀──(所挂评审任务全部 PASSED)──── IN_REVIEW 评审中
                │                                                    ▲
                ▼                                                    │ (撤回评审结果导致不再全部合格，
         下一节点 IN_PROGRESS；最后一个节点完成 → 项目 COMPLETED       │  且下一节点仍为 IN_PROGRESS)
                └────────────────────────────────────────────────────┘
```

#### 3. `ReviewTask`（评审任务，评审模块）

```text
 NOT_STARTED 未开始 ──(所在节点 SubmitNode)──▶ WAITING 待发起 ──[StartRound]──▶ IN_REVIEW 评审中
                                                 ▲                              │ [CompleteRound]
                                                 │ [ResubmitReview]             ├─ 合格 ──────────────▶ PASSED 合格
                                                 └──────── FAILED 不合格 ◀──────┤─ 不合格且次数 < maxRounds
                                                                                └─ 不合格且次数 = maxRounds ─▶ TERMINATED 终止
```

* 结果始终由**最近一次 `COMPLETED` 的评审**决定；已用次数 = `COMPLETED` 的评审数（`VOIDED` 不计）。
* `VoidRound`（撤回评审结果）把评审任务恢复为上一次的结果（`FAILED`），没有上一次则为 `WAITING`。

#### 4. `ReviewRound`（第 N 次评审）
`SCORING`（打分中；期间可退回修改、更换专家） → `COMPLETED`（已出分） → `VOIDED`（已撤回：作废，保留记录，不计次数、不计结果）。

#### 5. `ReviewSubmission`（专家评分）
`DRAFT`（草稿，仅本人可见） ⇄ `SUBMITTED`（已提交；打分中可被退回为 `DRAFT`）；专家被更换时其草稿置 `DISCARDED`。

#### 6. `Project`（项目）
`IN_PROGRESS` → `COMPLETED`（最后一个节点完成）；任一评审任务 `TERMINATED` 时变为 `SUSPENDED`（已中止），撤回评审结果使其不再终止后恢复 `IN_PROGRESS`。

### 2.4 业务动作与规则校验

**流程模块**

| 业务动作 | 执行前必须满足 | 执行结果 |
| :--- | :--- | :--- |
| **`SaveStageDefinitions`**<br>（配置项目流程） | 业务管理员；启用节点至少 1 个，编码唯一、顺序连续；挂接的评审模板编码存在已发布版本。 | 保存流程与挂接；写操作日志。**不修改任何已有项目。** |
| **`CreateProject`**<br>（创建项目） | 项目编号唯一；部门、行业、负责人有效；流程至少 1 个启用节点。 | 创建项目（`IN_PROGRESS`）；按流程快照生成 `ProjectNode`（第 1 个 `IN_PROGRESS`，其余 `NOT_STARTED`）；按挂接为每个节点生成 `ReviewTask`（`NOT_STARTED`）。 |
| **`SubmitNode`**<br>（提交评审） | 业务管理员；节点是当前节点且为 `IN_PROGRESS`；节点挂了至少 1 项评审；项目至少有 1 份材料。 | 节点变为 `IN_REVIEW`；节点下全部评审任务变为 `WAITING`；发出 `NodeSubmitted`。 |
| **`ConfirmNode`**<br>（确认完成） | 业务管理员；节点是当前节点且为 `IN_PROGRESS`；节点**没有**挂评审。 | 节点 `COMPLETED`，推进到下一节点（见下方“节点完成后的推进”）；发出 `NodeCompleted`。 |
| **`OnReviewTaskResultChanged`**<br>（响应评审结果，自动） | 由评审模块的结果事件触发。 | • 节点下评审任务全部 `PASSED` → 节点 `COMPLETED` 并推进；<br>• 任一评审任务 `TERMINATED` → 项目 `SUSPENDED`；<br>• 撤回导致不再全部合格 → 节点回到 `IN_REVIEW`，下一节点回到 `NOT_STARTED`，项目当前节点退回；撤回导致不再终止 → 项目恢复 `IN_PROGRESS`。 |

> **节点完成后的推进**：若有下一节点，将其置 `IN_PROGRESS` 并设为项目当前节点；若已是最后一个节点，项目变为 `COMPLETED`。

**评审模块**

| 业务动作 | 执行前必须满足 | 执行结果 |
| :--- | :--- | :--- |
| **`PublishSkillPackage`**<br>（发布评审模板） | 处于 `DRAFT`；评分表：维度满分之和 = 100、评分项之和 = 维度满分、`itemId` 唯一、满分为步长整数倍；计分规则：`maxRounds ≥ 1`，`roundScoreCaps` 长度 = `maxRounds` 且每项在 $(0, 100]$，`0 < passScore ≤ 100`。 | 变为 `PUBLISHED`，锁定版本号；写操作日志。 |
| **`SuggestExperts`**<br>（推荐专家，只读） | 评审任务存在；需要人数 $\ge 1$。 | 从候选专家（`isExpert`、`ACTIVE`、行业 ≠ 项目行业）中按“当前待评审数少者优先、相同则随机”推荐；**不改变状态**。 |
| **`StartRound`**<br>（发起第 N 次评审） | 评审任务为 `WAITING`；已用次数 $<$ `maxRounds`；第 1 次指定评审模板的已发布版本（默认最新版本），之后沿用；专家至少 1 人且全部满足行业回避；材料都属于本项目。 | 次数 $N$ = 未撤回评审数 $+1$；`scoreCap = roundScoreCaps[N-1]`；创建 `SCORING` 评审、专家分配与材料关系；评审任务变为 `IN_REVIEW`；发出 `RoundStarted`。 |
| **`SubmitScore`**<br>（专家提交评分） | 评审 `SCORING`；调用者是本次有效专家且本人评分为 `DRAFT`；通过评分表校验。 | 计算专家总分 $S_i$；评分变为 `SUBMITTED`；发出 `SubmissionSubmitted`。 |
| **`ReturnSubmission`**<br>（退回修改） | 评审 `SCORING`；目标评分 `SUBMITTED`；原因非空。 | 评分退回 `DRAFT`，退回次数 $+1$；操作日志记录原因（**不含分数**）；发出 `SubmissionReturned`。 |
| **`ReplaceExpert`**<br>（更换专家） | 评审 `SCORING`；被更换专家尚未提交；新专家满足行业回避且不在本次名单；原因非空。 | 原分配标记已更换（草稿作废），新增分配；写操作日志；发出 `ExpertReplaced`。 |
| **`CompleteRound`**<br>（出分） | 评审 `SCORING`；**全部有效专家均已提交**。 | 平均分 $\bar S$（四舍五入 2 位）→ 最终得分 $F = \min(\bar S, \text{scoreCap})$ → 合格 $F \ge \text{passScore}$；评审 `COMPLETED`；评审任务变为 `PASSED` / `FAILED` / `TERMINATED`（不合格且 $N = $ `maxRounds`）；发出 `RoundCompleted` 与 `ReviewTaskResultChanged`。 |
| **`ResubmitReview`**<br>（重新提交） | 业务管理员；评审任务为 `FAILED`。 | 评审任务变为 `WAITING`（项目组已按意见修改材料）。 |
| **`VoidRound`**<br>（撤回评审结果） | 业务管理员；评审 `COMPLETED` 且是该评审任务最近一次已出分的评审；若本次合格且所在节点已完成，下一节点必须仍为 `IN_PROGRESS`；原因非空。 | 评审 `VOIDED`；评审任务恢复为上一次结果（`FAILED`），没有则为 `WAITING`；写操作日志（含撤回前结果）；发出 `RoundVoided` 与 `ReviewTaskResultChanged`。 |

### 2.5 业务事件

* **`NodeSubmitted`** → 给业务管理员发“待发起评审”待办。
* **`NodeCompleted`** → 通知项目负责人与成员“节点已完成，进入下一节点”（或“项目已完成”）。
* **`RoundStarted`** → 给每位专家发“待打分”待办。
* **`SubmissionSubmitted`** → 更新打分进度；全部提交后给业务管理员发“待出分”待办。
* **`SubmissionReturned`** → 通知专家“评分被退回，请修改”，附原因。
* **`ExpertReplaced`** → 撤销原专家待办，给新专家发“待打分”待办。
* **`RoundCompleted`** → 通知项目负责人与成员“评审结果已出”。
* **`RoundVoided`** → 通知项目负责人、成员及本次专家“评审结果已撤回，本次评审作废”，附原因。
* **`ReviewTaskResultChanged`** → 流程模块据此推进节点、中止或恢复项目（同一事务内处理）。

---

## 3. 基础支撑体系工程规范（8 大内建保障）

在坚持“仅 Bun 运行时 + PostgreSQL 数据库 + 本地文件存储”零多余中间件的前提下，`foliover` 内建以下 8 大工程保障：

### 3.1 身份认证与有状态会话安全规范
* **密码哈希**：直接使用运行时原生 Argon2id 算法（内存开销 $64\text{MB}$、迭代 $3$ 次）进行单向加盐哈希，零第三方加密库依赖。
* **兼容内网门户的有状态会话**：
  * 登录成功后生成 $32$ 字节加密随机令牌，持久化存储其单向摘要，通过 **`HttpOnly; SameSite=Lax; Path=/`** Cookie 下发至浏览器（确保员工从企业内网门户或 OA 点击超链接进入系统时首次导航不丢失登录态；纯内网 HTTP 部署时按配置开关 `Secure` 属性）。
  * **跨站请求伪造（CSRF）防线**：在所有状态变更请求中间件中，强制校验请求头 `Origin`（或回退校验 `Referer`）必须与当前服务主机同源。
  * **秒级强制吊销**：管理员禁用账号或重置密码时，立即将对应用户全部有效 `Session` 标记吊销，实现即时强制踢出。
* **防爆破与首次改密拦截**：连续登录失败 $5$ 次自动锁定账号 $15$ 分钟；首次登录或被重置密码后的账号，访问除个人档案与修改密码外的任何业务接口均被鉴权守卫拦截。

### 3.2 角色权限守卫与打分隔离
1. **平台角色守卫**：校验 `SYS_ADMIN`（平台运维与模型配置，**严禁访问任何评审分数**）与 `BIZ_ADMIN`（评审模板与评审管理）。
2. **业务上下文角色守卫**：动态评估调用者与目标 `Project`（项目成员 / 项目负责人）或 `ReviewRound`（被指派专家）的语义关系，支持同一自然人在不同项目中无缝兼任“项目成员”与“评审专家”。
3. **打分期间隔离**：评审处于 `SCORING` 期间，专家只能查询本人评分；任何请求结果对比表或导出的调用在路由边界即被拦截；退回修改等操作日志在出分前**不记录分数**，避免通过日志泄露。
4. **行业回避校验**：发起评审、更换专家时，在业务层校验每位专家 `industryCode ≠ 项目 industryCode`，前端过滤只是辅助。

### 3.3 双轨日志与可观测性规范
1. **结构化运行日志（Runtime Log）**：全局入口中间件为每次请求与异步作业注入唯一全链路追踪标识 `X-Trace-Id`，透传至数据库慢查询告警、内部模型调用及后台 Worker；统一使用 `pino` 输出单行 JSON 日志至本地轮转文件（按日切割、保留 $30$ 天）。
2. **不可篡改业务审计日志（Business Audit Log）**：所有高危业务动作在同一工作单元事务内同步写入 `AuditRecord`（含操作原因与变更前后快照），存储层权限回收该记录的修改与删除能力，确保内控合规可追溯。

### 3.4 内部模型管理与路由组件（Model Registry & Router）
* **协议归一化**：所有企业内部大模型端点统一抽象为标准 OpenAI 兼容协议，运行时通过统一适配器动态实例化客户端，屏蔽底层推理引擎差异。
* **主密钥静态加密（Envelope Encryption）**：部署环境注入 $32$ 字节主密钥 `APP_MASTER_KEY`，所有模型访问凭证在持久化前均经 `AES-256-GCM` 算法加密存储；对外接口与界面仅输出脱敏掩码（如 `sk-****9a2f`），严禁明文回显或写入日志。
* **一键连通性探针**：支持对已保存或编辑中的模型端点发起带严格超时的极轻量探测请求（对话模型探测单 Token 响应，向量模型探测单字向量化），实时回显端到端首包延迟与兼容性诊断结果。
* **按场景热路由与主备降级**：将智能体场景与具体模型端点解耦，支持配置主用端点与备用端点；主端点发生网络异常或网关错误时自动切换备用端点重试，实现模型升级零代码修改、零服务重启。

### 3.5 全局热配置与标准化业务字典缓存
* 系统运行参数（如单文件大小上限、允许上传格式白名单）与业务字典（部门、行业、跨版本统计归口标签）在进程内存中维护带短周期过期时间（TTL）的轻量缓存；系统管理员修改保存时主动失效本地缓存并留存审计记录。

### 3.6 站内待办与事务性事件分发总线
* 领域动作提交时在同一事务内记录待分发领域事件；后台 Worker 的事件中继协程近实时消费未处理事件，通过抽象通道接口分发至站内待办通知中心，未来如需对接企业内网邮件或即时通讯工具，仅需挂载新通道适配器。

### 3.7 文件安全校验、一次性绑定与存储垃圾回收（GC）
* **上传三重校验**：校验扩展名白名单 $\rightarrow$ 读取文件头部二进制魔数签名（Magic Bytes，防止伪造后缀上传可执行脚本） $\rightarrow$ 流式计算 `SHA-256` 内容哈希实现物理存储去重。
* **项目级上传、发起时选定**：评审材料只在项目空间上传，发起评审时选定本次使用的材料（打分期间不可追加或替换），保证同一次评审的所有专家看到完全一致的材料；同一材料可以被后续的第 N+1 次评审再次选用，无需重新上传。
* **定时孤儿清理**：后台 Worker 每日凌晨自动清理上传超过 $7$ 天仍未被任何评审选用的材料，并在确认无其他逻辑引用后安全回收物理磁盘空间。

### 3.8 纯内网自动双备份与健康自检探针
* **自动化双备份与客户端版本对齐**：构建离线部署镜像时显式对齐数据库导出客户端大版本（`postgresql-client-17`），杜绝因基础镜像自带旧版客户端导致的版本不匹配报错；Worker 每日凌晨自动执行数据库压缩归档与附件目录增量备份（滚动保留 $14$ 天）。
* **系统健康自检探针**：聚合检测数据库连接延迟、服务器磁盘剩余空间水位（低于 $15\%$ 预警）、备份客户端版本对齐状态、异步作业队列积压数、最近备份状态以及各启用模型端点的最近连通健康度。

---

## 4. 核心确定性规则引擎与并发一致性边界

### 4.1 前后端单一契约（`packages/rubric-core`）
* 利用 Monorepo 架构，将评审模板校验（评分表：维度满分之和 = 100、`itemId` 全表唯一；计分规则：`maxRounds`、`roundScoreCaps`、`passScore` 合法）、按次数取本次满分阈值、计分规则试算、专家评分校验器（分值范围、步长、低分必填理由）、确定性算分（平均分、按次截断、合格判定、各评分项平均分）以及评分说明切片器统一封装于零外部依赖的 `packages/rubric-core` 包中，供前端渲染器与后端用例层直接共享，彻底消除校验规则漂移。

### 4.2 并发冲突防护与事务边界
1. **悲观行锁防并发状态冲突**：对同一 `ReviewRound` 或 `ReviewTask` 的状态跃迁动作（如多位管理员同时点击“出分”、或出分瞬间某专家同时点击“提交”），持久化仓储层在工作单元开启时对目标聚合根施加排他行锁（`FOR UPDATE`），确保状态严格串行化跃迁，杜绝重复出分或算分错乱。
2. **双写同步分析明细**：专家提交评分时，仓储层在同一数据库事务内既保存完整不可变的打分结构快照，又同步展开写入结构化评分明细，配合跨版本稳定的归口标签（`categoryTag`），无需引入独立 OLAP 引擎即可实现毫秒级跨年度质量趋势统计。
3. **免 Redis 原生异步队列与僵尸恢复**：后台 Worker 基于关系型数据库的行级跳过锁（`SKIP LOCKED`）原子抢占异步作业，支持多 Worker 实例水平扩展；内置僵尸任务超时巡检（自动恢复超过 $10$ 分钟未心跳的异常中断任务）与进程信号优雅停机（`SIGTERM`），保障内网重启零任务丢失。

---

## 5. V2 / V3 架构平滑演进与纯内网部署拓扑

### 5.1 V2 演进：分类混合文档预览与多模态管道
V1 不部署文档格式转换与在线预览服务；V2 按需开启 AI 辅助预审与原文页码证据高亮时，按文件形态挂载低资源增量管道：
* **Word (`.docx`) / PPT (`.pptx`)**：Worker 调用无头办公转换器（内置开源 Noto CJK 中文字体防乱码）生成标准预览 PDF，前端采用全离线打包的 `pdf.js` 渲染并叠加访问者动态防泄密水印；后端通过独立 Python Sidecar（MinerU / Docling）解析带页码与坐标的 Markdown、表格及架构图切片。
* **PDF (`.pdf`)**：跳过格式转换，直接复用原生固定页码进入离线渲染与多模态解析。
* **Excel (`.xlsx` / `.csv`)**：保持原始表格形态（不强转 PDF 防止宽表被分页切碎），前端采用轻量只读表格视图渲染，后端直接按行列展开为结构化 Markdown。

### 5.2 V3 演进：轻量业务本体（Ontology-Lite）
* 保持单库架构，在 `packages/domain` 中随代码仓版本化维护 `domain_ontology.yaml`（定义能力治理相关的业务对象、合法关系类型与必填要素）。
* 利用关系型数据库原生递归查询（Recursive CTE）支撑多跳血缘溯源与影响面分析；利用安全前置过滤（依据项目与能力密级边界物理隔离未授权数据）+ 全文检索 + 稠密向量检索的倒数排名融合（RRF）支撑安全可控的能力查重。

### 5.3 `foliover` 纯内网离线 Docker Compose 部署拓扑

```yaml
# docker-compose.yml (foliover 纯内网离线部署标准拓扑)
services:
  postgres:
    image: pgvector/pgvector:pg17          # 离线导入内网镜像仓库，内置 pgvector 为 V3 零迁移铺路
    restart: unless-stopped
    environment:
      POSTGRES_DB: foliover_core
      POSTGRES_USER: foliover_app
      POSTGRES_PASSWORD: ${DB_PASSWORD}
    volumes:
      - /data/foliover/pgdata:/var/lib/postgresql/data
      - /data/foliover/backups:/backups

  api:
    image: corp-registry.local/foliover-bun:1.0.0   # Dockerfile 基于 oven/bun 并显式安装 postgresql-client-17
    command: ["bun", "run", "apps/api/src/index.ts"]
    restart: unless-stopped
    depends_on: [postgres]
    environment:
      DATABASE_URL: postgres://foliover_app:${DB_PASSWORD}@postgres:5432/foliover_core
      APP_MASTER_KEY: ${APP_MASTER_KEY}             # 32字节主密钥，用于静态加密内部模型访问凭证
      STORAGE_ROOT: /data/foliover/artifacts
      LOG_DIR: /data/foliover/logs
    volumes:
      - /data/foliover/artifacts:/data/foliover/artifacts
      - /data/foliover/logs:/data/foliover/logs
    ports:
      - "3000:3000"

  worker:
    image: corp-registry.local/foliover-bun:1.0.0
    command: ["bun", "run", "apps/worker/src/index.ts"]
    restart: unless-stopped
    depends_on: [postgres]
    environment:
      DATABASE_URL: postgres://foliover_app:${DB_PASSWORD}@postgres:5432/foliover_core
      APP_MASTER_KEY: ${APP_MASTER_KEY}
      STORAGE_ROOT: /data/foliover/artifacts
      BACKUP_DIR: /backups
    volumes:
      - /data/foliover/artifacts:/data/foliover/artifacts
      - /data/foliover/backups:/backups

  # [V2 按需启用] 离线文档多模态解析 Sidecar（V1 阶段无需启动）
  # mineru-parser:
  #   image: corp-registry.local/foliover-mineru-sidecar:2.0.0
  #   profiles: ["v2"]
```