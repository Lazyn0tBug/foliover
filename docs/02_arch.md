# foliover — 系统架构与业务模型设计（ARCH）

> **文档编号**：DOC-02-ARCH
>
> **文档版本**：v3.2（项目流程可配置、撤回评审结果、提交评审由业务管理员负责）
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
│    • React 19 SDUI 动态渲染终端（专家打分页 / 出分结果对比表 / 评审标准编辑器） │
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
│    • 确定性规则引擎（评审标准校验、平均分与复评封顶计算、评分说明切片）        │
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
│   ├── domain/                 # [核心业务层] 业务对象、状态、业务动作、规则校验与仓储端口契约
│   ├── rubric-core/            # [核心业务层] 评审标准契约、评分表校验器与确定性算分（平均分、复评封顶、合格判定）
│   ├── agent-harness/          # [编排护栏层] 模型路由、校验自愈、权限门控、全链路追踪与离线评测
│   ├── infrastructure/         # [基础设施层] PostgreSQL 仓储实现、加密组件、文件存储与模型适配器
│   └── db/                     # [基础设施层] Drizzle Schema、SQL 迁移脚本与 db:seed
└── services/                   # [V2 扩展] 离线多模态文档解析独立 Sidecar 容器
```

> **架构依赖静态守卫**：通过 TypeScript Project References 与静态导入检查工具强制约束 `packages/domain` 与 `packages/rubric-core` 禁止导入任何外层包（如 `drizzle-orm`、`hono`、`react`、`@ai-sdk/openai`），保证核心领域模型 100% 纯净可测。

---

## 2. 业务模型（Business Model）

本节用**业务对象 — 对象关系 — 状态 — 业务动作 — 业务事件**定义 `foliover` 的业务模型。业务术语与 `DOC-01-PRD` 第 2 节术语表一致；代码中的英文标识见 2.0 对照表。该模型贯穿 V1 至 V3，不暴露底层物理存储细节。

### 2.0 业务术语与代码标识对照表

| 业务术语（PRD） | 代码标识 | 说明 |
| :--- | :--- | :--- |
| 评审标准 | `SkillPackage`（`packageType = SCORING_RUBRIC`） | 版本化规则包，V3 还承载核查规则（`AUDIT_POLICY`） |
| 项目流程（节点定义） | `StageDefinition` | 业务管理员配置的节点模板：名称、顺序、是否需要评审、默认评审标准 |
| 项目节点 / 节点评审 | `ReviewTask`（`stageCode`） | 项目的一个节点及其评审，创建项目时按流程生成，承载节点状态与结果 |
| 提交评审 | `SubmitForReview` | 业务管理员确认节点完成，设为待评审 |
| 确认完成 | `ConfirmNode` | 不需要评审的节点由业务管理员确认完成 |
| 第 N 次评审 | `ReviewRound`（`roundNo = N`） | 一次具体评审 |
| 专家分配 | `ExpertAssignment` | 某次评审与某位专家的分配关系 |
| 专家评分 | `ReviewSubmission` | 一位专家对一次评审的完整评分 |
| 出分 | `CompleteRound` | 计算平均分、最终得分并判定合格 |
| 退回修改 | `ReturnSubmission` | 出分前把专家评分退回草稿 |
| 更换专家 | `ReplaceExpert` | 打分期间更换未提交的专家 |
| 撤回评审结果 | `VoidRound` | 出分后撤回本次评审结果：本次作废、不计次数 |
| 合格线 / 复评最高分 | `passScore` / `retryScoreCap` | 在评审标准中设置，默认均为 85 |
| 评审次数上限 | `MAX_ROUNDS = 3` | 每个节点固定最多 3 次（已撤回的评审不计入） |
| 行业回避 | `IndustryAvoidance` | 专家行业 ≠ 项目行业 |

> **命名约定**：所有状态与枚举值在领域层、API 与数据库中统一使用 `UPPER_SNAKE_CASE`（如 `SCORING`、`SYS_ADMIN`）；JSON 字段统一使用 `camelCase`。

### 2.1 业务对象

#### A. 组织与平台
* **`User`（人员）**：系统内的自然人。属性：账号、姓名、所属部门、**所属行业**（`industryCode`）、平台角色（`SYS_ADMIN` / `BIZ_ADMIN` / `USER`）、是否在专家库（`isExpert`）、账号状态（`ACTIVE` / `DISABLED`；登录锁定由 `lockedUntil` 时间表示）。
* **`Session`（登录会话）**：登录后的访问凭证，有有效期，可被即时注销。
* **`ModelEndpoint`（内部模型服务）**：内网大模型服务的配置：类型（`CHAT` / `VISION` / `EMBEDDING`）、OpenAI 兼容地址、加密保存的密钥、默认参数、最近连通状态。
* **`AgentRoute`（模型用途绑定）**：把某个 AI 用途（如评审标准助手）绑定到主用与备用 `ModelEndpoint`。
* **`AuditRecord`（操作日志）**：记录关键操作（配置流程、提交评审、确认完成、发起评审、退回、更换专家、出分、撤回评审结果、发布标准、模型与人员变更等），包含操作人（系统任务为空）、原因、操作前后数据，不可修改或删除。

#### B. 项目评审（V1 核心）
* **`StageDefinition`（项目流程中的节点定义）**：属性：节点编码、名称、顺序、是否需要评审 `requiresReview`、默认评审标准、是否启用。默认预置立项、设计、研发、验收测试、初验、终验 6 个节点，均需要评审；业务管理员可随时新增、排序、停用。**修改只影响之后新建的项目。**
* **`SkillPackage`（评审标准）**：版本化评分表。结构部分（`schemaJson`）定义维度、评分项、满分、低分必填理由比例、统计分类、**合格线 `passScore`** 与**复评最高分 `retryScoreCap`**；说明部分（`sopMarkdown`）定义每个评分项的评分说明与示例。发布后不可修改。
* **`Project`（项目）**：属性：所属部门、**所属行业**、负责人、成员、可见范围（`PUBLIC_INTERNAL` / `DEPT_ONLY` / `RESTRICTED`）、**当前节点**（指向本项目某个 `ReviewTask`）、项目状态（`IN_PROGRESS` 进行中 / `COMPLETED` 已完成 / `SUSPENDED` 已中止）。
* **`ReviewTask`（项目节点 / 节点评审）**：项目的一个节点。**创建项目时按当时启用的 `StageDefinition` 一次性生成**，并保存节点编码、名称、顺序、是否需要评审的快照（之后修改流程不影响已有项目）。默认编码为 `INITIATION`（立项）→ `DESIGN`（设计）→ `DEVELOPMENT`（研发）→ `ACCEPTANCE_TEST`（验收测试）→ `PRE_ACCEPTANCE`（初验）→ `FINAL_ACCEPTANCE`（终验）。记录节点状态、已用评审次数；**发起第 1 次评审时锁定所用评审标准**，后续各次沿用；当前结果指向最近一次已出分的评审。
* **`ReviewRound`（第 N 次评审）**：一次具体评审。创建时确定：次数 `roundNo`、本次最高分 `scoreCap`（第 1 次 = 满分 100，第 2 次起 = `retryScoreCap`）、评审材料、专家名单。出分后保存平均分、最终得分与是否合格。
* **`ExpertAssignment`（专家分配）**：某次评审与某位专家的关系；记录分配方式（`MANUAL` / `SUGGESTED`）、是否被更换。
* **`Artifact`（评审材料）**：项目成员上传的静态文件，发起评审时选定，打分期间不可变更。
* **`ReviewSubmission`（专家评分）**：一位专家的完整评分：各评分项得分、扣分理由、综合意见。V2 起 AI 参考分也使用同一结构（`reviewerType = AI_AGENT`），但**永不参与计算**。

#### C. 研发生态与能力治理（V3）
* **`Capability`（能力成果）**：从项目中沉淀的可复用能力（`ATOMIC` / `COMPOSITE` / `PLATFORM`），要素包括生产方部门、归属与运维责任方、交付形态、技术路线、依赖要求及可见范围。

### 2.2 对象关系

```text
[组织与平台]
  User ──[MEMBER_OF]────▶ Project
  User ──[ASSIGNED_TO]──▶ ReviewRound        (ExpertAssignment，受行业回避约束)
  AgentRoute ──[ROUTES_TO]──▶ ModelEndpoint

[项目评审]
  StageDefinition ──[DEFAULT_STANDARD]──▶ SkillPackage
  Project ──[HAS_NODE]──▶ ReviewTask × N（按顺序，创建时由 StageDefinition 快照生成）
  ReviewTask ──[USES_STANDARD]──▶ SkillPackage   (第 1 次发起时锁定)
  Project ──[CURRENT_NODE]──▶ ReviewTask
                              ├──[CURRENT_RESULT]──▶ ReviewRound        (最近一次已出分)
                              └──[HAS_ROUND]───────▶ ReviewRound        (第 1、2、3… 次)
                                                        ├──[USES_MATERIAL]──▶ Artifact
                                                        └──[HAS_SUBMISSION]─▶ ReviewSubmission

[V3 能力治理]
  Project ──[PRODUCES]──▶ Capability ──[EXTRACTED_FROM]──▶ Artifact
                             ├──[DEPENDS_ON]────▶ Capability
                             └──[EVOLVES_FROM]──▶ Capability
  Project ──[REUSES]────▶ Capability
  Capability ──[OVERLAPS_WITH]──▶ Capability
```

### 2.3 状态

#### 1. `SkillPackage`（评审标准）
`DRAFT`（草稿，可修改） → `PUBLISHED`（已发布，永久不可修改） → `ARCHIVED`（已停用，不能用于新的节点评审，历史可读）。

#### 2. `ReviewRound`（第 N 次评审）

```text
   [发起评审 StartRound]
            │  (确定次数与最高分、锁定材料、分配专家)
            ▼
   ┌──────────────────┐   退回修改 / 更换专家（状态不变）
   │   SCORING 打分中  │ ◀──────────────┐
   └────────┬─────────┘ ───────────────┘
            │ [出分 CompleteRound]（全部专家已提交）
            ▼
   ┌──────────────────┐
   │ COMPLETED 已出分  │
   └────────┬─────────┘
            │ [撤回评审结果 VoidRound]（必须填写原因）
            ▼
   ┌──────────────────┐
   │  VOIDED 已撤回    │  终态：本次作废，保留记录，不计次数、不计结果
   └──────────────────┘
```

#### 3. `ReviewSubmission`（专家评分）
`DRAFT`（草稿，仅本人可见） ⇄ `SUBMITTED`（已提交）。评审处于 `SCORING` 时，业务管理员可执行**退回修改**，把 `SUBMITTED` 退回 `DRAFT`。

#### 4. `ReviewTask`（项目节点）

```text
 NOT_STARTED 未开始 ──(前一节点完成)──▶ IN_PROGRESS 进行中 ──[SubmitForReview]──▶ READY 待评审
                                             │
                                             └──[ConfirmNode]（不需要评审的节点）──▶ PASSED 已完成
                                                                                    │ [StartRound]
                                                                                    ▼
                    ┌──[SubmitForReview]── FAILED 不合格 ◀──(不合格且次数 < 3)── IN_REVIEW 评审中
                    ▼                                                               │
                  READY                     TERMINATED 终止 ◀──(不合格且次数 = 3)───┤
                                                                                    │ (合格)
                                                                                    ▼
                                                     PASSED 合格 ──▶ 下一节点变为 IN_PROGRESS
```

* 结果始终由**最近一次 `COMPLETED` 的评审**决定；已用次数 = 本节点 `COMPLETED` 的评审数（`VOIDED` 不计）。
* `TERMINATED`：该节点不能再发起评审，项目变为 `SUSPENDED`（已中止）；业务管理员**撤回**第 3 次的评审结果后，节点恢复为 `FAILED`、项目恢复 `IN_PROGRESS`，可重新提交并发起评审。

#### 5. `Project`（项目）
`IN_PROGRESS`（进行中，当前节点指向某个节点） → `COMPLETED`（最后一个节点完成）；某节点 `TERMINATED` 时变为 `SUSPENDED`（已中止），撤回评审结果后恢复 `IN_PROGRESS`。

### 2.4 业务动作与规则校验

所有状态变化必须通过以下业务动作完成：

| 业务动作 | 执行前必须满足 | 执行结果 |
| :--- | :--- | :--- |
| **`PublishSkillPackage`**<br>（发布评审标准） | 1. 处于 `DRAFT`；<br>2. 各维度满分之和 = 100，各维度内评分项满分之和 = 维度满分，评分项标识全表唯一；<br>3. `0 < passScore ≤ 100`，`0 < retryScoreCap ≤ 100`。 | 变为 `PUBLISHED`，锁定版本号；写操作日志。 |
| **`SaveStageDefinitions`**<br>（配置项目流程） | 1. 调用者为业务管理员；<br>2. 启用的节点至少 1 个，编码唯一、顺序连续；<br>3. 默认评审标准（如有）为 `PUBLISHED`。 | 保存流程配置；写操作日志。**不修改任何已有项目的节点。** |
| **`CreateProject`**<br>（创建项目） | 1. 项目编号唯一；<br>2. 所属部门、所属行业、负责人有效；<br>3. 当前流程至少有 1 个启用节点。 | 创建项目（`IN_PROGRESS`），按当前启用的流程一次性生成节点快照：第 1 个节点为 `IN_PROGRESS`（并设为当前节点），其余为 `NOT_STARTED`。 |
| **`SubmitForReview`**<br>（提交评审） | 1. 调用者为业务管理员；<br>2. 节点需要评审，是项目当前节点，状态为 `IN_PROGRESS` 或 `FAILED`；<br>3. 项目中至少有 1 份评审材料。 | 节点变为 `READY`；发出 `NodeSubmitted`（给业务管理员发“待发起评审”待办）。 |
| **`ConfirmNode`**<br>（确认完成） | 1. 调用者为业务管理员；<br>2. 节点**不需要评审**，是项目当前节点，状态为 `IN_PROGRESS`。 | 节点变为 `PASSED`（已完成）；推进到下一节点（规则同出分合格）；写操作日志并发出 `NodeConfirmed`。 |
| **`SuggestExperts`**<br>（推荐专家，只读） | 1. 节点存在；<br>2. 需要人数 $\ge 1$。 | 从**候选专家**（`isExpert`、`ACTIVE`、行业 ≠ 项目行业）中按“当前待评审数少者优先、相同则随机”推荐名单；**不改变任何状态**，由管理员确认后随 `StartRound` 提交。 |
| **`StartRound`**<br>（发起第 N 次评审） | 1. 节点需要评审，状态为 `READY`（隐含：前面节点均已完成、当前没有打分中的评审）；<br>2. 已用次数 $<$ 3；<br>3. 第 1 次评审需指定一个 `PUBLISHED` 的评审标准（默认取节点定义中的默认评审标准），之后沿用；<br>4. 专家至少 $1$ 人，全部为候选专家（满足行业回避）；<br>5. 所选材料都属于本项目。 | 次数 $N$ = 本节点未作废评审数 $+1$；`scoreCap` = $N=1$ 时 100，否则 `retryScoreCap`；创建 `SCORING` 评审，建立专家分配与材料关系；节点变为 `IN_REVIEW`；写操作日志并发出 `RoundStarted`。 |
| **`SubmitScore`**<br>（专家提交评分） | 1. 评审处于 `SCORING`；<br>2. 调用者是本次评审的有效专家，且本人评分为 `DRAFT`；<br>3. 通过评审标准校验（分值范围、步长、低分必填理由）。 | 计算该专家总分 $S_i$，评分变为 `SUBMITTED`；发出 `SubmissionSubmitted`。 |
| **`ReturnSubmission`**<br>（退回修改） | 1. 评审处于 `SCORING`；<br>2. 目标评分为 `SUBMITTED`；<br>3. 原因非空。 | 评分退回 `DRAFT`，退回次数 $+1$；操作日志记录原因（**不含分数**，见 3.2）；发出 `SubmissionReturned`。 |
| **`ReplaceExpert`**<br>（更换专家） | 1. 评审处于 `SCORING`；<br>2. 被更换的专家尚未提交；<br>3. 新专家为候选专家且不在本次名单中；<br>4. 原因非空。 | 原分配标记为已更换（其草稿作废），新增分配；写操作日志；发出 `ExpertReplaced`。 |
| **`CompleteRound`**<br>（出分） | 1. 评审处于 `SCORING`；<br>2. **全部有效专家均已提交**。 | 计算平均分 $\bar S$（四舍五入到 2 位小数）、最终得分 $F = \min(\bar S,\ \text{scoreCap})$、是否合格 $F \ge \text{passScore}$；评审变为 `COMPLETED`，节点当前结果指向本次：<br>• **合格**：节点 `PASSED`；下一节点变为 `IN_PROGRESS` 且项目当前节点前移；最后一个节点合格则项目 `COMPLETED`；<br>• **不合格且次数 < 3**：节点 `FAILED`；<br>• **不合格且次数 = 3**：节点 `TERMINATED`，项目 `SUSPENDED`。<br>写操作日志并发出 `RoundCompleted`。 |
| **`VoidRound`**<br>（撤回评审结果） | 1. 调用者为业务管理员；<br>2. 评审处于 `COMPLETED`，且是本节点**最近一次**已出分的评审；<br>3. 若本次为合格，下一节点必须仍为 `IN_PROGRESS`（下一节点已提交评审或已确认完成后不能撤回）；<br>4. 原因非空。 | 评审变为 `VOIDED`（本次作废）；节点结果恢复为上一次 `COMPLETED` 的评审（`FAILED`），没有则为 `READY`；若原为合格：下一节点恢复 `NOT_STARTED`，项目当前节点退回本节点（已完成的项目恢复为 `IN_PROGRESS`）；若原为第 3 次不合格（节点 `TERMINATED`）：项目由 `SUSPENDED` 恢复为 `IN_PROGRESS`；写操作日志（含作废前结果）并发出 `RoundVoided`。 |

### 2.5 业务事件

业务动作成功后发出事件，用于站内待办与通知：
* **`NodeSubmitted`** → 给业务管理员发“待发起评审”待办。
* **`NodeConfirmed`** → 通知项目负责人与成员“节点已完成，进入下一节点”。
* **`RoundStarted`** → 给每位专家发“待打分”待办。
* **`SubmissionSubmitted`** → 更新打分进度；全部提交后给业务管理员发“待出分”待办。
* **`SubmissionReturned`** → 通知专家“评分被退回，请修改”，附退回原因。
* **`ExpertReplaced`** → 撤销原专家待办，给新专家发“待打分”待办。
* **`RoundCompleted`** → 通知项目负责人与成员“评审结果已出”（合格并进入下一节点 / 不合格可再次提交 / 节点终止、项目中止）。
* **`RoundVoided`** → 通知项目负责人、成员及本次专家“评审结果已撤回，本次评审作废”，附原因。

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
1. **平台角色守卫**：校验 `SYS_ADMIN`（平台运维与模型配置，**严禁访问任何评审分数**）与 `BIZ_ADMIN`（评审标准与评审管理）。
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
* 利用 Monorepo 架构，将评审标准结构校验（维度满分之和 = 100、`itemId` 全表唯一）、按次数派生本次最高分、专家评分校验器（分值范围、步长、低分必填理由）、确定性算分（平均分、复评封顶、合格判定、各评分项平均分）以及评分说明切片器统一封装于零外部依赖的 `packages/rubric-core` 包中，供前端渲染器与后端用例层直接共享，彻底消除校验规则漂移。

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