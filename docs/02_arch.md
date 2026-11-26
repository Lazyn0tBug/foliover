# foliover — 系统架构与业务本体设计（ARCH & Ontology）

> **文档编号**：DOC-02-ARCH-ONTOLOGY
>
> **文档版本**：v2.1（全篇补全与仓库命名统一版）
>
> **关联文档**：总览导航 `README.md` $\cdot$ 业务需求 `DOC-01-PRD` $\cdot$ 接口契约 `DOC-03-API` $\cdot$ 数据持久化 `DOC-04-DB` $\cdot$ 智能体工程 `DOC-05-AI-HARNESS` $\cdot$ 实施排期 `DOC-06-IMPL-PLAN`
>
> **目标受众**：系统架构师、领域建模师、全栈研发工程师、运维工程师
>
> **文档定位**：本文档承接 `DOC-01-PRD`，在系统架构层与领域层之间建立严格的**抽象隔离屏障**——定义 **`foliover`** 的**四层依赖倒置架构、全生命周期统一业务本体模型（Objects — Links — State Machines — Actions — Events）、8 大内建工程支撑规范、并发一致性边界以及纯内网部署拓扑**。本文档不涉及任何物理数据库表结构（见 `DOC-04-DB`）或对外 HTTP 路由协议（见 `DOC-03-API`）。

---

## 1. 系统分层架构与核心设计原则

### 1.1 核心架构原则

1. **业务本体驱动（Ontology-First Modeling）**：
   * 引入本体的核心目的，是用“业务对象（Objects）— 语义关系（Links）— 领域动作（Actions）”精准刻画全系统的业务模型与业务语义，使业务人员、研发团队与各阶段智能体共享同一套无歧义的领域语言（Ubiquitous Language）。
   * 无论底层是否采用重型 OWL/RDF 推理工具、也无论数据库物理表如何拆分合并，整个业务流程均严格依据业务本体模型的状态机与业务不变量（Invariants）独立流转。
2. **四层依赖倒置与抽象隔离（Strict Layer Isolation）**：
   * 严格遵循洋葱/六边形分层架构：**边界接入层（Interface）** $\rightarrow$ **用例编排层（Application）** $\rightarrow$ **核心业务本体层（Domain & Ontology）** $\rightarrow$ **基础设施适配层（Infrastructure）**。
   * 所有源代码依赖方向单向指向内层：核心业务本体层零感知 PostgreSQL 物理表结构、HTTP 框架或外部模型网关实现；持久化仓储（Repository）、内部模型客户端与文件存储均作为基础设施适配器实现内层定义的抽象端口（Ports）。
3. **人机同构（Human-AI Isomorphism）**：
   * 人类专家（V1）与未来的 AI 预审员（V2）在业务本体中抽象为同一种评审提交主体，共享同一套规则契约、校验器与前端 Schema 驱动动态表单引擎（SDUI），AI 建议分与人类最终算分在领域规则层物理隔离。
4. **纯内网极简基线（Zero-Bloat Intranet Baseline）**：
   * V1 阶段坚持**零 Python、零 Redis、零 DuckDB、零 LibreOffice、零外部 SSO**，仅需单一全栈运行时进程（Bun）与关系型数据库底座（PostgreSQL）即可在物理断网内网稳健运行；企业内部大模型统一通过标准 OpenAI 兼容协议接入。

### 1.2 四层逻辑架构图

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ 1. 边界接入层 (Interface Layer)                                             │
│    • React 19 SDUI 动态渲染终端（盲评工作台 / 封板对比矩阵 / 配表编辑器）       │
│    • REST / SSE 契约网关（身份鉴权、同源头校验、双层权限守卫、DTO 边界转换）     │
├─────────────────────────────────────┬──────────────────────────────────────┤
│                                     │ 调用应用用例 (Invoke Use Cases)       │
│                                     ▼                                      │
│ 2. 用例编排层 (Application Layer)                                           │
│    • 工作单元（Unit of Work）事务边界协调、领域事件发布、异步作业派发           │
│    • Agent Harness 工程底座（模型路由解析、校验自愈循环、权限门控、追踪评测）    │
├─────────────────────────────────────┬──────────────────────────────────────┤
│                                     │ 驱动本体流转 (Execute Domain Actions) │
│                                     ▼                                      │
│ 3. 核心业务本体层 (Domain & Ontology Layer) —— 纯业务逻辑，零外部框架依赖      │
│    • 业务对象 (Objects) 与生命周期状态机 (State Machines)                     │
│    • 语义关系拓扑 (Semantic Links) 与业务不变量 (Business Invariants)         │
│    • 确定性规则引擎（Rubric 数学守恒校验、均分折扣核算、SOP 锚点切片）          │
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
│   ├── domain-ontology/        # [核心本体层] 业务对象、状态机、领域动作、不变量与仓库端口契约
│   ├── rubric-core/            # [核心本体层] 评审规则包契约、动态表单校验器与确定性均分折扣核算器
│   ├── agent-harness/          # [编排护栏层] 模型路由、校验自愈、权限门控、全链路追踪与离线评测
│   └── infrastructure/         # [基础设施层] PostgreSQL 仓储实现、加密组件、文件存储与模型适配器
└── services/                   # [V2 扩展] 离线多模态文档解析独立 Sidecar 容器
```

> **架构依赖静态守卫**：通过 TypeScript Project References 与静态导入检查工具强制约束 `packages/domain-ontology` 与 `packages/rubric-core` 禁止导入任何外层包（如 `drizzle-orm`、`hono`、`react`、`@ai-sdk/openai`），保证核心领域模型 100% 纯净可测。

---

## 2. 全生命周期统一业务本体模型（Unified Business Ontology）

本节使用**业务对象（Objects）— 语义关系（Links）— 状态机（State Machines）— 领域动作（Actions）— 领域事件（Events）**完整定义 `foliover` 的业务模型。该模型贯穿 V1 至 V3 全生命周期，不依赖任何重型本体推理引擎，也不暴露底层物理存储细节。

### 2.1 核心业务对象字典（Ontology Objects）

#### A. 组织与平台治理域
* **`User`（平台用户）**：系统内的自然人主体，具备唯一身份标识、所属部门归口、全局平台角色（系统管理员 `SystemAdmin` / 业务管理员 `BusinessAdmin` / 普通员工 `StandardUser`）及账号生命周期状态（正常 `Active` / 临时锁定 `Locked` / 离职禁用 `Disabled`）。
* **`Session`（认证会话）**：用户通过凭证验证后建立的有状态访问上下文，受有效期与即时吊销机制约束。
* **`ModelEndpoint`（内部模型端点）**：内网大模型服务能力的抽象配置单元，包含能力类型（对话推理 `Chat` / 多模态视觉 `Vision` / 语义向量 `Embedding`）、标准 OpenAI 兼容访问地址、静态加密托管的访问密钥、默认采样参数及最近连通健康度。
* **`AgentRoute`（智能体模型路由）**：将特定业务智能体场景（如配表副驾驶、辅助预审、动态评价、月报核查、能力查重）解耦绑定至主用与备用 `ModelEndpoint` 的动态策略对象。
* **`AuditRecord`（业务审计记录）**：记录所有高危管理动作（撤回、封板、定论、规则发布、模型与权限变更）的不可篡改事实存证，强制包含操作人、操作原因及变更前后业务快照。

#### B. 评审治理域（V1 核心 — V2 增强）
* **`SkillPackage`（统一规则包资产）**：高频变动业务口径的版本化载体，分为打分规则（`ScoringRubric`）、结论评价政策（`EvaluationPolicy`）与核查规则（`AuditPolicy`）三类。内部由**结构契约层**（维度、分项、满分值、统计归口标签、轮次折扣映射）与**语义口径层**（分项打分档位、反例库、智能体指令）双层构成，发布后永久不可变。
* **`Project`（研发项目）**：研发全生命周期管理的基本业务容器，归属于特定业务部门，携带当前所处研发生命周期阶段与内部可见密级边界（全员可见 `PublicInternal` / 仅本部门 `DeptOnly` / 受限访问 `Restricted`）。
* **`ReviewTask`（阶段评审任务）**：项目在某一特定阶段（立项、系统设计、初验、终验、月报检查）的评审治理主线。遵循“末次生效”原则指向当前有效的评审轮次，并独立承载最终结论评价（与算分过程彻底解耦）。
* **`ReviewRound`（单次独立评审轮次）**：评审执行的基本隔离单元。每次发起评审均创建完全独立、自包含的新轮次，不与历史轮次建立整改项数据耦合；创建时冻结绑定已发布的 `SkillPackage` 版本、由轮次序号派生的分数折扣率、指派专家名单以及本轮待审文档集合。
* **`Artifact`（静态交付文档）**：项目成员上传的评审材料静态快照。系统仅对当前绑定至轮次的文档本身负责，不与外部研发修改过程耦合。
* **`ReviewSubmission`（个体评审单）**：人机同构的评审作答载体，既可由人类评审专家填写（`Human`），也可在 V2 由预审智能体生成参考草稿（`AiAgent`）。包含按冻结规则包填写的各分项得分、扣分理由、综合文字意见及 V2 原文页码证据锚点。

#### C. 研发生态与能力治理域（V3 自然延伸）
* **`Capability`（能力成果资产）**：从研发项目中沉淀出的可复用组织级技术、业务或数据能力（原子级 / 组合级 / 平台级）。核心治理要素涵盖**生产方部门、归属与运维责任方、交付形态（服务接口 / SDK / 数据模型 / 算法 / 组件）、技术路线、依赖要求**及安全可见边界。

### 2.2 统一语义关系拓扑（Semantic Links）

```text
[组织与支撑对象]
  User ──[HAS_MEMBERSHIP]──▶ Project
  User ──[ASSIGNED_TO]─────▶ ReviewRound
  AgentRoute ──[ROUTES_TO]─▶ ModelEndpoint

[V1~V2 核心评审本体流转]
  Project ──[HAS_REVIEW_TASK]──▶ ReviewTask
                                    ├──[EFFECTIVE_ROUND]──▶ ReviewRound (末次生效指针)
                                    └──[CONTAINS_ROUND]───▶ ReviewRound (单次独立轮次)
                                                              ├──[GOVERNED_BY]────▶ SkillPackage (版本冻结)
                                                              ├──[EVALUATES]──────▶ Artifact (创建时锁定)
                                                              └──[HAS_SUBMISSION]─▶ ReviewSubmission (人机同构)

[V3 研发生态本体无缝扩展]
  Project ──[PRODUCES]──▶ Capability ──[EXTRACTED_FROM]──▶ Artifact
                             ├──[DEPENDS_ON]────▶ Capability (上下游依赖血缘)
                             └──[EVOLVES_FROM]──▶ Capability (版本演进血缘)
  Project ──[REUSES]────▶ Capability (复用存量能力)
  Capability ──[OVERLAPS_WITH]──▶ Capability (查重识别出的功能重叠关注边)
```

### 2.3 核心生命周期状态机（State Machines）

#### 1. `SkillPackage`（规则包资产）状态机
* **`Draft`（草稿态）**：允许业务管理员通过可视化编辑器或 AI 副驾驶自由修改结构与口径，未发布前不可被评审轮次引用。
* **`Published`（已发布态）**：通过数学守恒强校验后发布；**永久不可修改或删除**，任何后续调整必须克隆生成新版本号的 `Draft`。
* **`Archived`（已归档态）**：不再用于新发起的评审轮次，但历史已绑定轮次依然永久可读。

#### 2. `ReviewRound`（评审轮次）极简两态状态机
取消多余的中间准备态，评审轮次全生命周期严格收敛为最纯粹的两态流转：

```text
   [发起评审 CreateReviewRound]
                 │ (冻结规则包、锁定附件与专家、自动派生折扣率)
                 ▼
       ┌───────────────────┐
       │   BlindScoring    │ ◀───┐  [管理员反封板 RollbackRound]
       │   (背靠背盲评中)    │     │  (强制填原因、写审计、回退任务生效指针)
       └─────────┬─────────┘     │
                 │               │
                 ▼               │
       [轮次封板 SealRound]       │
       (至少1位专家已提交)        │
                 │               │
                 ▼               │
       ┌───────────────────┐     │
       │      Sealed       │ ────┘
       │   (已封板锁定)     │
       └───────────────────┘
```

#### 3. `ReviewSubmission`（个体评审单）状态机
* **`Draft`（草稿态）**：专家填写过程中的暂存状态，支持防抖自动保存；仅本人可见，不参与封板均分计算。
* **`Submitted`（已提交态）**：通过冻结规则包的全部必填与分值区间校验后提交；在轮次处于 `BlindScoring` 期间，可由业务管理员执行**撤回特定专家意见**动作强制退回 `Draft` 重新修改。

#### 4. `ReviewTask`（阶段评审任务）独立评价状态机
与轮次算分完全解耦：每当任一轮次封板或反封板时，任务评价状态自动重置为 **`Pending`（待定论）**；管理员结合折后均分与汇总意见执行独立评价后，流转至 **`Passed`（通过）**、**`ConditionallyPassed`（有条件通过）** 或 **`Rejected`（退回重评）**。

### 2.4 领域动作与业务不变量（Domain Actions & Business Invariants）

所有业务状态跃迁必须通过核心业务本体层定义的确定性领域动作执行，每个动作受严格的业务不变量守卫：

| 领域动作 (`Domain Action`) | 前置业务不变量 (`Invariants`) | 本体模型流转语义 (`State & Link Transitions`) |
| :--- | :--- | :--- |
| **`PublishSkillPackage`**<br>（发布规则包资产） | 1. 规则包当前必须处于 `Draft` 状态；<br>2. 满足数学守恒：所有维度满分之和严格等于总分，各维度内分项满分之和严格等于维度满分，且分项标识全表唯一。 | 将规则包状态跃迁为不可变 `Published`，锁定版本号与发布时间，生成 `AuditRecord`。 |
| **`CreateReviewRound`**<br>（发起单次独立评审轮次） | 1. 绑定的 `SkillPackage` 必须处于 `Published` 状态；<br>2. 指派专家列表至少包含 $1$ 名有效 `Active` 用户；<br>3. 选定的 `Artifact` 列表均属于目标 `Project` 且尚未绑定其他轮次。 | 创建新轮次（轮次号 $k$ 在任务内递增）并**直接置为 `BlindScoring`**；依据 $k$ 自动派生折扣率 $d \in (0, 1]$；建立 `GOVERNED_BY`、`ASSIGNED_TO` 与 `EVALUATES`（一次性锁定附件）关系；发布 `RoundStarted` 事件。 |
| **`SubmitReview`**<br>（专家提交个人盲评单） | 1. 所属 `ReviewRound` 必须处于 `BlindScoring` 状态；<br>2. 调用者必须位列本轮 `ASSIGNED_TO` 名单且本人评审单处于 `Draft` 状态；<br>3. 所有分项得分与低分扣分理由通过冻结规则包的动态校验。 | 确定性累加各分项得分得出原始总分 $S_i$，将 `ReviewSubmission` 跃迁为 `Submitted` 终态，发布 `SubmissionSubmitted` 事件。 |
| **`SealRound`**<br>（轮次封板与均分核算） | 1. 所属 `ReviewRound` 必须处于 `BlindScoring` 状态；<br>2. 本轮次下至少存在 $1$ 份 `Submitted` 状态的人类专家（`Human`）评审单。 | 计算有效专家原始总分的算术均分 $\text{AvgScore}$ 与折后总分 $\text{FinalScore} = \text{AvgScore} \times d$；将轮次跃迁为 `Sealed`；按“末次生效”原则将任务的 `EFFECTIVE_ROUND` 指向本轮，同时重置任务评价状态为 `Pending`；生成 `AuditRecord` 并发布 `RoundSealed` 事件。 |
| **`EvaluateReviewTask`**<br>（独立结论评价定论） | 1. 任务必须已存在有效的已封板轮次（`EFFECTIVE_ROUND` 非空）；<br>2. 定论结论必须为合法枚举（`Passed` / `ConditionallyPassed` / `Rejected`）。 | 与算分完全解耦地更新 `ReviewTask` 最终结论与定论说明，生成 `AuditRecord` 并发布 `TaskEvaluated` 事件。 |
| **`WithdrawSubmission`**<br>（撤回特定专家意见） | 1. 所属 `ReviewRound` 必须处于 `BlindScoring` 状态；<br>2. 目标 `ReviewSubmission` 必须处于 `Submitted` 状态；<br>3. 必须提供非空的撤回原因 `reason`。 | 将撤回前分数与评语快照写入 `AuditRecord`；将目标评审单状态退回 `Draft` 并递增修订计数；发布 `SubmissionWithdrawn` 事件提醒专家重填。 |
| **`RollbackRound`**<br>（反封板撤回本轮评审） | 1. 目标 `ReviewRound` 必须处于 `Sealed` 状态；<br>2. 必须提供非空的反封板原因 `reason`。 | 将封板前汇总分与任务指针快照写入 `AuditRecord`；将轮次状态回退至 `BlindScoring` 并清空汇总分；同步将任务的 `EFFECTIVE_ROUND` 回退至上一个仍为 `Sealed` 的历史轮次（无则清空）并将评价状态重置为 `Pending`；发布 `RoundRolledBack` 事件。 |

### 2.5 核心领域事件目录（Domain Events）

领域动作执行成功后向用例编排层抛出不可变领域事件，用于驱动站内待办分发与未来外部办公系统集成：
* **`RoundStarted`**：携带轮次标识、项目名称与指派专家集合 $\rightarrow$ 触发向每位专家派发「待完成盲评」站内待办。
* **`SubmissionSubmitted`**：携带轮次标识与提交人标识 $\rightarrow$ 更新盲评进度看板计数。
* **`SubmissionWithdrawn`**：携带评审单标识、专家标识与撤回原因 $\rightarrow$ 触发向被撤回专家发送「意见已退回请重填」高优提醒。
* **`RoundSealed`**：携带轮次标识、任务标识与折后总分 $\rightarrow$ 触发向业务管理员派发「待录入最终评价」待办，并向项目成员发送「评审结果已出炉」通知。
* **`RoundRolledBack`**：携带轮次标识、任务标识与反封板原因 $\rightarrow$ 通知相关干系人本轮已退回盲评重审。
* **`TaskEvaluated`**：携带任务标识、阶段与最终结论 $\rightarrow$ 向项目负责人与成员推送阶段评审最终结论通知。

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

### 3.2 双层权限守卫与盲评物理隔离架构
1. **全局平台角色守卫**：校验 `SystemAdmin`（平台运维与模型配置，**严禁访问任何盲评打分明细**）与 `BusinessAdmin`（全生命周期评审与规则治理）。
2. **业务上下文角色守卫**：动态评估调用者与目标 `Project`（项目成员 / 项目负责人）或 `ReviewRound`（被指派专家）的语义关系，支持同一自然人在不同项目中无缝兼任“项目成员”与“评审专家”。
3. **盲评接口物理隔离**：轮次处于 `BlindScoring` 期间，专家仅能查询本人提交记录；任何请求汇总对比矩阵或归档导出的调用在路由边界即被拦截。

### 3.3 双轨日志与可观测性规范
1. **结构化运行日志（Runtime Log）**：全局入口中间件为每次请求与异步作业注入唯一全链路追踪标识 `X-Trace-Id`，透传至数据库慢查询告警、内部模型调用及后台 Worker；统一使用 `pino` 输出单行 JSON 日志至本地轮转文件（按日切割、保留 $30$ 天）。
2. **不可篡改业务审计日志（Business Audit Log）**：所有高危业务动作在同一工作单元事务内同步写入 `AuditRecord`（含操作原因与变更前后快照），存储层权限回收该记录的修改与删除能力，确保内控合规可追溯。

### 3.4 内部模型管理与路由组件（Model Registry & Router）
* **协议归一化**：所有企业内部大模型端点统一抽象为标准 OpenAI 兼容协议，运行时通过统一适配器动态实例化客户端，屏蔽底层推理引擎差异。
* **主密钥静态加密（Envelope Encryption）**：部署环境注入 $32$ 字节主密钥 `APP_MASTER_KEY`，所有模型访问凭证在持久化前均经 `AES-256-GCM` 算法加密存储；对外接口与界面仅输出脱敏掩码（如 `sk-****9a2f`），严禁明文回显或写入日志。
* **一键连通性探针**：支持对已保存或编辑中的模型端点发起带严格超时的极轻量探测请求（对话模型探测单 Token 响应，向量模型探测单字向量化），实时回显端到端首包延迟与兼容性诊断结果。
* **按场景热路由与主备降级**：将智能体场景与具体模型端点解耦，支持配置主用端点与备用端点；主端点发生网络异常或网关错误时自动切换备用端点重试，实现模型升级零代码修改、零服务重启。

### 3.5 全局热配置与标准化业务字典缓存
* 系统运行参数（如单文件大小上限、允许上传格式白名单）与业务字典（部门、评审阶段、跨版本统计归口标签）在进程内存中维护带短周期过期时间（TTL）的轻量缓存；系统管理员修改保存时主动失效本地缓存并留存审计记录。

### 3.6 站内待办与事务性事件分发总线
* 领域动作提交时在同一事务内记录待分发领域事件；后台 Worker 的事件中继协程近实时消费未处理事件，通过抽象通道接口分发至站内待办通知中心，未来如需对接企业内网邮件或即时通讯工具，仅需挂载新通道适配器。

### 3.7 文件安全校验、一次性绑定与存储垃圾回收（GC）
* **上传三重校验**：校验扩展名白名单 $\rightarrow$ 读取文件头部二进制魔数签名（Magic Bytes，防止伪造后缀上传可执行脚本） $\rightarrow$ 流式计算 `SHA-256` 内容哈希实现物理存储去重。
* **纯项目级上传与轮次一次性锁定**：静态文档仅在项目空间上传，仅在发起评审轮次时一次性关联锁定至目标轮次（盲评期间不可追加或替换），天然保障同轮次所有专家基于完全一致的材料进行独立审阅。
* **定时孤儿清理**：后台 Worker 每日凌晨自动清理上传超过 $7$ 天仍未绑定至任何有效轮次的临时附件，并在确认无其他逻辑引用后安全回收物理磁盘空间。

### 3.8 纯内网自动双备份与健康自检探针
* **自动化双备份与客户端版本对齐**：构建离线部署镜像时显式对齐数据库导出客户端大版本（`postgresql-client-17`），杜绝因基础镜像自带旧版客户端导致的版本不匹配报错；Worker 每日凌晨自动执行数据库压缩归档与附件目录增量备份（滚动保留 $14$ 天）。
* **系统健康自检探针**：聚合检测数据库连接延迟、服务器磁盘剩余空间水位（低于 $15\%$ 预警）、备份客户端版本对齐状态、异步作业队列积压数、最近备份状态以及各启用模型端点的最近连通健康度。

---

## 4. 核心确定性规则引擎与并发一致性边界

### 4.1 前后端单一契约（`packages/rubric-core`）
* 利用 Monorepo 架构，将评审规则包结构校验（维度满分之和守恒、`itemId` 全局唯一）、轮次折扣率派生、动态评审单提交校验器（低分强制填写扣分理由）、确定性算术均分与折后分核算器、以及 `SOP` 锚点切片器统一封装于零外部依赖的 `packages/rubric-core` 包中，供前端渲染器与后端用例层直接共享，彻底消除校验规则漂移。

### 4.2 并发冲突防护与事务边界
1. **悲观行锁防并发状态冲突**：对同一 `ReviewRound` 或 `ReviewTask` 的状态跃迁动作（如多位管理员同时点击“轮次封板”、或在封板瞬间某专家同时点击“提交打分”），持久化仓储层在工作单元开启时对目标聚合根施加排他行锁（`FOR UPDATE`），确保状态严格串行化跃迁，杜绝脏算分或双封板。
2. **双写同步分析明细**：专家提交盲评单时，仓储层在同一数据库事务内既保存完整不可变的打分结构快照，又同步展开写入结构化评分明细，配合跨版本稳定的归口标签（`categoryTag`），无需引入独立 OLAP 引擎即可实现毫秒级跨年度质量趋势统计。
3. **免 Redis 原生异步队列与僵尸恢复**：后台 Worker 基于关系型数据库的行级跳过锁（`SKIP LOCKED`）原子抢占异步作业，支持多 Worker 实例水平扩展；内置僵尸任务超时巡检（自动恢复超过 $10$ 分钟未心跳的异常中断任务）与进程信号优雅停机（`SIGTERM`），保障内网重启零任务丢失。

---

## 5. V2 / V3 架构平滑演进与纯内网部署拓扑

### 5.1 V2 演进：分类混合文档预览与多模态管道
V1 不部署文档格式转换与在线预览服务；V2 按需开启 AI 辅助预审与原文页码证据高亮时，按文件形态挂载低资源增量管道：
* **Word (`.docx`) / PPT (`.pptx`)**：Worker 调用无头办公转换器（内置开源 Noto CJK 中文字体防乱码）生成标准预览 PDF，前端采用全离线打包的 `pdf.js` 渲染并叠加访问者动态防泄密水印；后端通过独立 Python Sidecar（MinerU / Docling）解析带页码与坐标的 Markdown、表格及架构图切片。
* **PDF (`.pdf`)**：跳过格式转换，直接复用原生固定页码进入离线渲染与多模态解析。
* **Excel (`.xlsx` / `.csv`)**：保持原始表格形态（不强转 PDF 防止宽表被分页切碎），前端采用轻量只读表格视图渲染，后端直接按行列展开为结构化 Markdown。

### 5.2 V3 演进：Ontology-Lite 轻量本体工程落地
* 保持单库架构，在 `packages/domain-ontology` 中随代码仓版本化维护 `domain_ontology.yaml` 领域本体契约（定义核心业务对象、合法语义边与必填治理要素）。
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