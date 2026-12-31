# foliover — 系统架构与技术模型设计（ARCH）

> **文档编号**：DOC-04-ARCH
>
> **文档版本**：目标架构，依据业务模型、本体设计与新版需求；与现有实现不同处写明「现状」，设计演进见文末「修订记录」。
>
> **上游依据**：业务模型 `DOC-01-BUSINESS-MODEL` $\cdot$ 本体设计 `DOC-02-ONTOLOGY-DESIGN` $\cdot$ 业务需求 `DOC-03-PRD`
>
> **下游承接**：接口契约 `DOC-05-API` $\cdot$ 数据持久化 `DOC-06-DB` $\cdot$ 智能体与规则编译 `DOC-07-AI-HARNESS` $\cdot$ 实施排期 `DOC-08-IMPL-PLAN`
>
> **文档定位**：定义**四层依赖倒置架构、领域模块与任务种类边界、环节与任务的推出、评审轮次的一致性不变量、评分模型的确定性计算内核、安全与鉴权基线以及单机与容器部署拓扑**。本文档不涉及 SQL DDL（见 `DOC-06-DB`）或具体 HTTP 路径细节（见 `DOC-05-API`）。

---

## 1. 分层架构与领域模块边界

### 1.1 核心架构原则

1. **四层单向依赖倒置（Strict Layer Isolation）**：
   - 遵循 **Interface (`apps/api`, `src/`) $\rightarrow$ Application (`packages/application` 用例编排；`packages/agent-harness` AI 编译) $\rightarrow$ Domain (`packages/domain`, `packages/rubric-core`) $\leftarrow$ Infrastructure (`packages/infrastructure`, `packages/db`)**；
   - `packages/domain` 与 `packages/rubric-core` 零外部框架/数据库驱动依赖，由 `scripts/check-consistency.ts` 静态门禁强制守卫。
   - **本体模型 `packages/ontology`**：按 `DOC-02-ONTOLOGY-DESIGN` 宣告对象、属性、状态、关系、逻辑与动作（`kernel.ts` 是描述方式与完整性检查，`define.ts` 是共用简写，按领域分目录：`research/` 研发管理、`tasks/` 任务与元任务、`review/` 评审、评分模型与评审分派、`check/` 检查、`materials/` 资料与材料、`people/` 人员与权限、`notifications/` 通知、`capability/` 能力与成果；各目录的 `objects.ts` 写对象与关系，其余文件写逻辑与动作；`index.ts` 汇总全部领域），不执行业务；动作仍由领域层与用例层实现，模型用 `implementedBy` 写明实现位置，由它的单元测试核对；对象、属性、动作与推出值与 `DOC-02-ONTOLOGY-DESIGN` 一致，由一致性检查第 29 条核对。与领域层一样不得引用框架、数据库驱动与日志（一致性检查第 2 条）。`bun run ontology:page` 由模型生成可读页面。
   - **用例层 `packages/application`**：每个业务动作一个用例函数（如 `createProject`、`startExecution`、`submitMySubmission`、`revokeExecution`），接收 `UseCaseContext`（仓储、平台服务端口、当前用户、追踪号、客户端 IP）与已校验的请求数据，负责权限判定、事务（`runInTx`）、审计与通知编排。用例只依赖 domain / contracts / rubric-core 与 `packages/domain/src/ports` 中的端口（`RepositoryContext`、`PlatformServices`），**不得引用** Hono、数据库驱动或 `packages/infrastructure`；端口由 `apps/api/src/platform-services.ts` 注入实现。
   - **评审执行按同一套分组放在两层**：领域规则在 `packages/domain/src/review/execution/`（`state.ts` 状态推导、`create.ts` 新建、`start.ts` 开评前检查、`scores.ts` 评分校验与可见性、`replace-expert.ts` 换专家、`finish.ts` 完成与作废），用例在 `packages/application/src/executions/`（`create.ts` 新建、`start.ts` 准备中修改与开评、`replace-expert.ts`、`finish.ts`、`submission.ts` 专家本人评分、`queries.ts` 查看与导出）。改一种操作时两层各看同名文件即可。跨项目评审的用例同样按操作分在 `packages/application/src/reviews/`：`queries.ts` 列表与详情、`manage.ts` 新建、修改、调整关联项目与废弃、`lifecycle.ts` 评审状态随评审项推进（开评、作废后恢复、关闭）、`locks.ts` 执行用例写操作前按“评审 → 评审项 → 执行节点”加锁。几个用例文件都要用的小工具（按编号取评审、编号去重、默认再评规则、查看项目的权限）放在 `review-shared.ts`。其他较长的用例文件按职责拆出：评审分派在 `assignments/`（`dispatch.ts` 分派、`tasks.ts` 评审任务本身、`review-tasks.ts` 任务视图），评分模型的导入与 AI 调整在 `review-rubric-import.ts`，看板分析的只读数据源在 `dashboard-analysis-data.ts`。一致性检查第 12 条按解析后的路径判断依赖，所以用例层可以有子目录。按 §1.1 第 2 条的子域重排时，按操作分文件、两层同名的做法不变。
   - **维护动作也是用例**：数据库备份与 AI 执行记录清理在 `packages/application/src/maintenance.ts`，接收只含仓储、备份存放端口（`BackupStorage`）、追踪号与日志的 `MaintenanceContext`，审计记 `actorRole = SYSTEM`。手动备份（系统管理员）与每日自动备份走同一份流程；`apps/worker` 只负责调度（何时做、失败后 30 分钟再试、错误日志限流），从环境变量读出开关与钟点后传给用例。两个应用之间不互相引用，只有 `apps/api/src/index.ts` 内嵌 worker 时可以启动它的调度循环（一致性检查第 18 条）。
   - **接口层路由只做三件事**：鉴权与角色守卫、用 zod 解析请求（请求体、查询参数与路径参数；系统里的编号都是 UUID，入口先检查格式：路径上的不对回 `404`，请求体与查询里的不对回 `400`）、调用用例并返回统一响应。仅与协议强相关的端点（登录/登出的会话 Cookie、Excel 上传）保留在路由中。以上边界同样由一致性门禁守卫。
   - **接口层的公共部分在 `apps/api/src/http/`**：`context.ts`（每个请求挂在上下文上的变量类型）、`responses.ts`（统一成功与错误响应、错误日志）、`request.ts`（请求体、查询、路径参数与上传文件的 zod 校验，一致性检查第 10 条只允许这里直接读请求）、`trace.ts`（客户端 IP 与追踪号、每请求一条访问日志）、`security.ts`（来源校验与安全响应头）、`session.ts`（会话令牌、登录校验、按能力放行、会话 Cookie）、`use-case.ts`（为用例组装调用上下文）。路由文件按需从这几个文件引入。
   - **公共数据交换库 `packages/data-io/`**（`DOC-10-COMMON-CAPABILITIES`）：零业务依赖，`json/` 提供纯函数 JSON 安全解析、PG `jsonb` 读取、Zod 校验与补丁合并、确定性序列化及脱敏；`spreadsheet/` 提供安全防护、结构探针、三级路由（自描述元数据 / DuckDB + AI 表头映射 / AI 语义抽取）与同源模板导出。
   - **Excel 业务适配在 `packages/infrastructure/src/excel/`**：复用 `packages/data-io/spreadsheet` 底座，承接评分表抽取（`rubric-extract.ts` / `rubric-sheets.ts` / `rule-text.ts`）、线下打分表（`score-sheet.ts`）、人员批量导入（`user-import.ts`）与评审结果导出（`execution-export.ts`）。
2. **五个解耦的应用域与模块边界**：
   - 在四层单向依赖之外，系统按业务内聚度横向划分为 **5 个边界清晰的应用域**，消除对象间网状耦合：

     | 应用域 | 包含子域 | 职责定位 | 依赖方向 |
     | :----- | :------- | :------- | :------- |
     | **① 项目与组织底座**（独立应用） | `people/`、`research/`、`materials/` | 人员、角色与管理账号、专家组与兼任冲突；项目集、项目、项目人员与不可撤销的终止登记（`ProjectTermination`）；项目资料托管（文件/链接版本基线）、材料名录/材料集/材料清单 | **零业务反向依赖**，不引用调度引擎、评审、检查、能力库与看板 |
     | **② 研发过程任务调度引擎**（核心应用） | `tasks/`（调度核心）+ 挂载执行器 `review/`、`check/`、`AFFAIR` | 维护任务树、元任务三段结构（准备/实施/确认）、任务项前置依赖与并发汇合（Barrier）、标准化任务项结论（`TaskItemConclusion`）；`REVIEW`、`CHECK`、`AFFAIR` 作为执行器挂载到调度引擎 | `tasks/` 单向依赖底座；执行器单向依赖底座与调度契约，`tasks/` 不反向引用具体执行器 |
     | **③ 能力与成果资产库**（独立应用） | `capability/` | 独立于研发交付流程维护能力清单、能力目录、血缘关系（依赖/派生/复用）与成果目录；按来源项目实时感知项目状态推出能力可用性 | 单向只读依赖 `research/`（项目状态摘要），零反向依赖任务调度与交付流程 |
     | **④ 通知与待办中心**（独立横向服务） | `notifications/` | 领域事件订阅、接收人解析、站内通知投递与按角色聚合我的待办 | 通过 `DomainEventBus` 异步/同事务订阅业务事件，业务用例不再直接拼装通知细节 |
     | **⑤ 只读看板与 AI 决策分析**（独立只读应用） | `dashboard`（用例）+ `agent-harness`（分析智能体） | 整体视图、单项目视图、领导只读视图与 AI 增强分析 | **纯只读聚合**，仅依赖只读查询端口，零写权限、不修改任何业务状态 |

   - **领域层子域对照**（与 `packages/ontology` 目录一一对应）：

     | 子域                  | 所属应用域 | 内容                                                                               | 现状与演进要点 |
     | :-------------------- | :--------- | :--------------------------------------------------------------------------------- | :------------- |
     | `people/`             | ① 底座     | 人员、角色、账号、管理账号、专家组、兼任冲突、权限定义                             | 角色与权限定义已在 `common/permissions.ts`，专家组暂在 `review/`，后续收口至 `people/` |
     | `research/`           | ① 底座     | 项目集、项目、项目人员、项目终止登记（`ProjectTermination`）；当前环节与结局的推出 | 已在 `research/`；终止登记暂存于通用 `confirmation` 且含研发中止撤销，目标迁为不可撤销的 `project_termination` |
     | `materials/`          | ① 底座     | 材料名录、材料集、材料清单、资料与版本基线、材料齐缺                               | 已在 `materials/`；旧 `MaterialRef` 暂留 `research/`，随 `activity` 退役一并清理 |
     | `tasks/`              | ② 调度引擎 | 任务模板复制、任务树、任务项、元任务、组织安排、任务项结论（`TaskItemConclusion`）、`TaskExecutor` 契约 | 已在 `tasks/`；任务种类暂为 7 种，目标收敛为 5 种（`MANAGEMENT \| STAGE \| REVIEW \| CHECK \| AFFAIR`）；任务项结论暂存于 `confirmation`，目标独立为 `task_item_conclusion` |
     | `review/`             | ② 挂载执行器 | 评审、评审会与日程、评审项、评审轮次（含自身确认字段）、打分与线下打分表、客观数据、评审模型与规则、评审分派与回避 | 已在 `review/` 与 `review/assignments/`；评审项暂复用旧 `activity` + `review_activity_spec`，目标收口为与 `task_item` 1:1 绑定的 `review_item`；评审确认暂存 `confirmation`，目标归属 `review_execution` 自身 |
     | `check/`              | ② 挂载执行器 | 检查任务（月报检查、初验测试、成果检查）、评价项、检查轮次（含通报与确认）、检查记录 | 已实现；月报范围暂在终验评审确认后结束，目标修正为立项且进行中的全部项目；轮次确认暂存 `confirmation`，目标归属 `check_round` 自身 |
     | `capability/`         | ③ 能力资产库 | 能力清单与拟入库条目、能力目录、能力血缘关系（无环校验）、成果目录与可用性推出     | 已实现并解耦于交付；`capability_list` 暂带 `task_id` 外键，目标脱离任务强绑定仅按项目关联 |
     | `notifications/`      | ④ 通知服务 | 领域事件总线（`DomainEventBus`）、站内通知投递规则与角色待办聚合                   | 现状由各业务用例直接调用 `repos.notifications` 写入；目标改为业务用例发布领域事件、通知订阅者统一派发 |

   - **任务调度引擎与挂载执行器（`TaskExecutor` 契约）**：
     - 任务种类收敛为 5 种：`MANAGEMENT`（研发管理）、`STAGE`（环节）、`REVIEW`（评审）、`CHECK`（检查）、`AFFAIR`（线下事务，合并原普通任务与确认任务；原能力入库脱离任务树）。
     - `tasks/` 只认识任务树、任务项、元任务、前置依赖、Barrier 与 `TaskItemConclusion`，**不反向引用** `review/`、`check/`、`capability/` 与 `rubric-core`。
     - 各类可执行任务通过统一的 `TaskExecutor` 端口注册到调度引擎：
       - **向下生命周期钩子**：`onTaskCreated`（建任务时初始化执行器实体，如评审）、`onProjectJoined`（项目加入任务）、`onProjectRemoved`（项目移出任务）、`onProjectHalted`（项目终止时关闭未终结执行项与待开评日程）、`onTaskDiscarded`（废弃任务时级联清理）；
       - **向上标准化汇报**：执行器仅向调度引擎回传任务项结论事实与系统托管元任务的完成事实，调度引擎据此统一计算任务项/任务状态与环节推进。
   - **收窄仓储端口与领域事件解耦**：
     - **窄仓储端口（Narrow Repository Ports）**：现状 `RepositoryBundle` 向所有用例一次性暴露全部 31 个仓储，容易诱发跨域直连读写。目标架构按 5 大应用域切分窄端口子集（`BasePorts`、`SchedulerPorts`、`ReviewPorts`、`CheckPorts`、`CapabilityPorts`、`NotificationPorts`、`DashboardReadPorts`），用例只声明自身所需的最小端口组合，由一致性检查门禁守卫禁止越界引用。
     - **领域事件总线（`DomainEventBus`）**：业务用例在事务内或事务提交后发布轻量领域事件（如 `MetaTaskCompleted`、`MaterialListPublished`、`ReviewRoundConfirmed`、`ReviewSessionNotified`、`ProjectTerminated`），`notifications/` 订阅者统一负责解析接收人与写入站内通知，实现业务编排与通知投递的彻底解耦。
   - **静态门禁守卫**：一致性检查第 11 条守卫领域模块单向边界（`people/`、`research/`、`materials/`、`tasks/` 不引用执行器与评分模型内核；`review/assignments/` 不引用评审其他部分；`capability/` 不反向引用调度与评审）；后续扩展至用例层窄端口与跨应用域依赖检查。
   - **本体的三层落在代码里**：

     | 本体   | 内容                   | 代码                                                                                 |
     | :----- | :--------------------- | :----------------------------------------------------------------------------------- |
     | 语义层 | 对象、属性、关系、状态 | 领域层的类型与状态定义，基础设施层的表与仓储                                         |
     | 动作层 | 逻辑与动作             | 推出值、不变量与动作的前提条件在领域层；动作的流程（权限、事务、审计、事件）在用例层 |
     | 动态层 | AI 辅助的决策          | `packages/agent-harness`，经用例层调用，只读语义数据，改数据一律经动作               |

     本体的层说明业务有什么、怎样推出与改变、怎样辅助决策；代码的层说明代码之间谁依赖谁。两套层的名称不重叠；一个代码层可以承载几层本体的内容（例如领域层既有语义层的类型，也有动作层的规则），依赖方向不变。`packages/ontology` 宣告本体三层的内容，不属于任何代码层。

   - **评分模型内核不变**：`packages/rubric-core` 仍只管评分模型的校验、公式与出分，不认识评审规则、轮次与环节。
   - **推出值集中在领域层**：项目的当前环节与结局、任务的状态、评审项的状态、材料齐缺、能力可用性都是纯函数，由领域层计算，用例层与读模型只调用，不另存可推出的状态；需要按状态筛选的列表由仓储按推出所需的事实列查询，不存派生列。

3. **编译期 AI 与执行期确定性引擎物理分离**：
   - AI 仅作用于 **Rubric 编译期**（解析 Excel 表格并推断每项的来源、种类、加分标记、主观通过规则、客观项先选公式模型再写公式），产出受 Zod/契约强校验的 `HybridRubricSchema`，保存为新的评分模型与初始基线（评审内导入时同时复制为本评审的临时基线并绑定），经业务管理员确认后才能开评；
   - 一旦进入 `SCORING`，校验、汇总、公式求值、通过项判定与结论判定 100% 由 `packages/rubric-core` 确定性执行。
   - 结果看板先用规则统计实现；之后引入 AI 做增强分析，作用范围不预先设限。评审判定仍由上述确定性引擎产生。
4. **纯内网零多余中间件基线（统一 Bun 运行时）**：
   - 保留零外部依赖运行模式（Bun 1.4+ + SQLite WAL + Hono + Vite/React 19；开发期 Vite `WEB_PORT`（默认 3000）+ API `API_PORT`（默认 3001），生产 `bun run start` 单进程），同时架构无缝扩展至 Bun + Hono + PostgreSQL 17 生产拓扑。

### 1.2 四层逻辑架构图

```text
┌──────────────────────────────────────────────────────────────────────────────────┐
│ 1. 边界接入层 (Interface Layer)                                                   │
│    • React 19 SDUI 终端：底座档案 / 任务调度树 / 评审与检查台 / 能力成果库 / 看板  │
│    • Hono REST 网关（Cookie + Memory Bearer + Origin CSRF + 角色/能力守卫）        │
├────────────────────────────────────────┬─────────────────────────────────────────┤
│                                        ▼ 调用按域划分的用例与窄端口                 │
│ 2. 用例编排与事件层 (Application & Harness)                                        │
│    • 事务边界协调（RepositoryContext.runInTx）、防篡改审计、DomainEventBus 事件派发 │
│    • 按 5 应用域隔离用例与窄仓储端口；packages/agent-harness 只读编译与看板分析     │
├────────────────────────────────────────┬─────────────────────────────────────────┤
│                                        ▼ 执行纯领域逻辑 (Pure Domain Logic)        │
│ 3. 核心业务层 (Domain & Core — 零外部依赖，5 应用域解耦)                           │
│    ├── ① 底座     : people/ · research/ (ProjectTermination) · materials/         │
│    ├── ② 调度引擎 : tasks/ (TaskExecutor · TaskItemConclusion · Barrier)          │
│    │                 └── 挂载执行器: review/ (+ rubric-core) · check/ · AFFAIR    │
│    ├── ③ 能力库   : capability/ (单向只读感知来源项目状态)                         │
│    └── ④ 通知服务 : notifications/ (订阅 DomainEventBus 派发通知与待办聚合)        │
├────────────────────────────────────────▲─────────────────────────────────────────┤
│                                        │ 实现窄仓储与网关端口 (Adapters)           │
│ 4. 基础设施适配层 (Infrastructure & Persistence)                                   │
│    • SqliteRepository / PgRepository（行锁、部分唯一索引约束轮次、Append-Only审计） │
│    • ExcelJS 解析与导出 / Argon2id / AES-256-GCM / OpenAI 兼容端点 / 文件内容寻址  │
└──────────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. 核心技术模型与一致性设计

### 2.1 环节、结局与任务调度

- **任务树由模板复制**：创建项目集时按任务模板复制出研发管理、五个环节与各环节下的任务；增加任务时复制任务模板与其预设的元任务模板。复制后与模板无关，模板的修改只影响之后新建的任务。目录（材料名录、能力目录）按编码或编号引用；任务的材料清单按任务模板的默认材料集复制。
- **环节与汇合点（Barrier）不存状态**：项目的当前环节由各环节关键任务项结论与决定性评审确认推出（`currentStage`）：立项确认登记为已立项前在立项；系统设计评审确认通过前在日常管理（评审只认确认后的结果）；初验测试确认与初验评审确认都完成前在初验；终验评审确认前在终验；此后在交付。每个环节任务在模板里写明结束点（`exitTaskIds`），构成该环节的汇合点（Barrier）；对一个项目，结束点都已完成，环节即完成。核心结束点均须业务管理员显式确认，不自动触发项目终止；收入稽核（未达约定）、静态/动态测试实时成绩等属于检查业务结果（作为评审依据），不是环节结束点或 Barrier。
- **结局由不可撤销终止与交付推出**：项目的结局（进行中 `ONGOING`、未立项 `NOT_INITIATED`、研发中止 `TERMINATED`、已交付 `DELIVERED`）不手工修改，由记录推出：
  - 立项退回（`INITIATION_RETURN`）、立项撤回（`INITIATION_WITHDRAW`）登记在 `ProjectTermination` 上，或立项确认结论为未立项，推出 `NOT_INITIATED`；
  - 业务管理员在项目上登记研发中止（`RESEARCH_TERMINATION`），存入 `ProjectTermination`，推出 `TERMINATED`；
  - 全部终止登记（立项退回、立项撤回、研发中止）均**不可撤销**，写入时经执行器钩子 `onProjectHalted` 统一移出未开始任务、作废准备中轮次、关闭未终结评审项并取消待开评日程；
  - 交付环节的成果归集确认完成即推出 `DELIVERED`（能力入库独立于研发交付流程，不阻断也不决定项目交付）。
  - 评审结果本身不决定结局：决定性评审次数用尽的项目停在所在环节，由业务管理员按规则另行决策是否登记研发中止。
- **不按时间推进**：第一项元任务完成或第一个任务项标记完成即开始，开始时间写入任务；已经完成的元任务不再改变，评审开评后评审模型与评审规则不再改变。任务按项目拆成任务项，前置任务按同一个项目判断：本项目的前置任务没有完成，本项目的任务项不能开始；次序只作提示，元任务之间不拦截。任务、任务项的状态都由完成记录推出，不另存。
- **月报检查范围**：所有已立项且处于运行中的有效项目（`initiation === 'INITIATED' && outcome === 'ONGOING'`），即从立项确认通过开始持续进行，直至项目已交付或研发中止结束（`isInMonthlyCheck`），每个月报检查每月至多一个检查轮次。
- **现状与收口目标**：五个环节已固定在领域层（`STAGES`），`stage_definition` 仅作外键参照；任务树、元任务、立项确认、检查任务、成果归集确认与能力库均已落地。当前所有确认与终止登记暂共用 `confirmation` 表且研发中止保留撤销，月报检查范围暂以终验评审确认为终点；目标重构将 `confirmation` 拆散为 `task_item_conclusion`、`project_termination`（不可撤销）及评审/检查轮次自持确认字段，并同步修正月报检查范围。

### 2.2 通用评分模型与确定性汇总引擎（`packages/rubric-core`）

评分模型为 3.0（`schemaVersion: '3.0'`），不兼容 2.0；升级到 3.0 时数据从种子重建，此后的结构变化都由迁移就地升级。业务含义见 `DOC-02-ONTOLOGY-DESIGN` §9.1。

| 维度                     | 设计规格                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| :----------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **评估项 (`item`)**      | `{ itemId, title, categoryTag?, sopAnchor, bonus?, scoring }`。`scoring` 是带 `method` 判别字段的计分方式对象，决定来源（主观/客观）与种类（计分/通过/意见）；`bonus = true` 只允许出现在计分项上                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **主观计分方式**         | `EXPERT_SCORE { maxScore }`：专家打分，按 `×100` 定点整数求均值，Half-Up 保留 2 位<br>`EXPERT_PASS { voteRule: UNANIMOUS \| MAJORITY, majorityRatio? }`：专家判断通过，全票或多数（通过人数 / 有效专家数 $\ge$ 比例，默认 `> 0.5`）<br>`EXPERT_COMMENT`：意见归集                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **客观计分方式**         | `OBJECTIVE { kind: SCORE \| PASS_FAIL, maxScore?, unit?, allowNotApplicable?, notApplicableScore?, formula }`。录入固定为两个个数：应完成、已完成；`formula` 为 Excel 式公式，只能引用 `应完成`、`已完成`、`完成率`（百分数）与 `满分`；`allowNotApplicable` 允许填「/」，计分项填「/」得 `notApplicableScore`（缺省满分，加分项缺省 0），通过项填「/」不参与判定                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **公式引擎**             | `formula.ts`：自写的分词 + 递归下降解析器，**不使用 eval**。按 Excel 写法，开头可带 `=`；支持四则运算、比较、`TRUE/FALSE`、`MIN/MAX/IF/IFS/ROUND/ABS/INT/AND/OR/NOT`，中文名称，长度与嵌套深度上限。`checkFormula` 做语法、名称、类型检查（计分项结果为数值、通过项为真假），错误带出错位置，编辑时即时检查；保存允许有错误的公式，确认与开评时拒绝；求值时除以零报错，比较带 `1e-9` 容差，计分结果须在 `0 ~ 满分`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **数值精度**             | 分数一律按十进制四舍五入保留 2 位（`numeric.ts` 的 `roundHalfUp` / `roundHalfUp2`，公式里的 `ROUND` 同一实现）：先取 15 位有效数字去掉运算误差，再按十进制移位舍入；负数按绝对值舍入（与 Excel 一致），不出现 `-0`；绝对值 ≥ 1e15 原样返回。不用「乘 100 加固定补偿」的写法，它在数值上百万后与负数时会舍错。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **公式模型**             | 按完成率分档（缺省）、按完成数分档、按完成率折算、按未完成数扣分、完成率达标、完成数达标；`FORMULA_MODELS` 只是起始公式文本（分档用 `IFS`），供编辑台与 AI 编译选用，存储与计算只认 `formula`，不记录来自哪个模型                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **方式注册表**           | 每种计分方式一个模块，提供参数校验、录入/打分表单描述、汇总算法与说明文字；`hybrid-schema.ts` 与 `hybrid-verdict.ts` 只按 `method` 分派，新增方式不改汇总主流程                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **总体判定 (`verdict`)** | 1. 全部通过项（主观、客观）必须通过，填「/」的客观通过项不参与判定；<br>2. 总分 = 全部计分项得分直接相加（含加分项），不设权重、不做归一化；满分只累计非加分项；<br>3. 按本次的分数上限（取自评审规则）截断总分得 `finalScore`（唯一的计分调整），校验 `finalScore >= passScore`；<br>4. 结果拆出主观分、客观分、加分；没有计分项时只看通过项                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **评审规则**             | 次数与各次分数上限、确认依据属于评审模型，不属于评分模型（建议性评审不限次数、不设上限）：评审选用评审模型（与评审任务同步，评审上不另改），开评前按评审模型的当前内容，第一次开评时记下为评审的评审规则（`domain/review/review-rules.ts` 的 `ReviewRule`，存 `review.review_rule_json`），之后不再改变；`rubric-core` 出分时只接收本次的分数上限 `scoreCap`、只给出是否通过，没有通过能否再评由领域层按评审规则判断（`outcomeOfRound`、`canReviewAgain`）；分数上限在开评时按评审规则写入执行节点                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **评分模型与评审**       | 评分模型（`rubric`）一行一个，只有编码、名称与绑定的评审（`boundReviewId`）；内容在基线（`rubric_baseline`）里。每个评分模型有一份初始基线，未绑定评审时可随时修改与确认；每个评审有一份评审基线，由所选基线复制而来（`copiedFromBaselineId` 记来源）或在评审里导入产生，评审首次开评前是临时基线，开评时冻结，此后不再修改，可被其他评审选用（复制）。保存基线时比对修订号（`revision`），不等即 `409 VERSION_CONFLICT`，不设修改锁；确认记下确认时的修订号，相等即有效，可多次确认，开评时须已确认且公式没有错误（`422 RUBRIC_NOT_CONFIRMED`），确认时用自动样例逐项求值，运行出错 `422 RUBRIC_FORMULA_INVALID`。在评审里导入时新建评分模型与初始基线并绑定本评审，评审确认时同步到它的初始基线，开评时解除绑定；再次导入覆盖同一份评审基线，原评分模型解除绑定、保留。评审项与执行节点引用本评审的评审基线（`rubricBaselineId`），指定别的基线即 `409`。新建评审可派生自往次评审（`derivedFromReviewId`，复制其评审基线）；未开评的评审可废弃，即删除评审及其评审项、节点、录入、任务与评审基线，绑定的评分模型解除绑定、保留，只留审计。有评审基线或绑定评审的评分模型不能删除（`409 RUBRIC_IN_USE`）。结构与事务见 `DOC-06-DB` §3.9 |
| **评分记录**             | 专家评分与总体评分是同一种逐项结构（`ItemScore`：分数或通过 + 说明）。专家评分只含主观项，提交时写入 `review_submission.score_json`，出分前可重新提交覆盖；总体评分含全部评估项（主观项为主观得分与通过票数，客观项抄录录入时算出的结果），出分时一次写入 `review_execution.overall_score_json`，同时写总分、最终分与结论列；不设草稿与单人退回                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **客观数据**             | 每个执行节点每个客观项一条（`review_execution_objective`：应完成、已完成或不适用），由业务管理员在 `PREPARING` 期间录入、自动保存；保存时按当前快照公式算出结果并存下，准备期更换评分模型时重算或清除不再适用的项；开评前必须齐全，开评时冻结；汇总出分时直接读取、不重算；新建执行节点时从同一评审项上一个节点带出                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

代码位置：`hybrid-schema.ts` 评分模型解析与校验，`hybrid-submission.ts` 专家评分提交校验与整理，`hybrid-verdict.ts` 正式出分（客观项求值与总体判定），`hybrid-simulation.ts` 确认评分模型前的试算与样例检查；分数比较容差在 `tolerance.ts`，仅供包内使用。四个文件都经 `index.ts` 对外导出。

### 2.3 评审轮次的一致性

评审项的每一次评审是一个**评审轮次**，按先后链接；作废只做标记，被标记的轮次成为旁枝，保留全部打分与意见。**现状**：轮次即执行节点 `ReviewExecution`，暂挂在旧表 `activity` 上，以分支链表存储；目标模型将其归属收口到与 `task_item` 1:1 绑定的 `review_item`（退役 `activity` 与 `review_activity_spec`），沿用同一套分支链表存储与物理约束。

1. **存储层部分唯一索引（SQLite 与 PostgreSQL 同构）**：
   - 每个评审项在根位置至多一个未作废的轮次，同一轮次之后至多一个未作废的轮次；
   - 每个评审项同时至多一个进行中（准备中或打分中）的轮次。
2. **行锁串行化**：开评、打分、更换专家、出分、作废与评审确认都在单事务内先锁住评审、评审项与目标轮次，再执行领域断言；涉及评分模型时按「评审 → 评分模型 → 基线 → 评审项 → 轮次」的顺序加锁，使开评与基线修改互斥且不互相等待成环。
3. **作废**（业务管理员纠正出错的一次，不受评审模型限制；接口与字段沿用 `revoke`、`isRevoked`）：只能作废主链最后一个未作废的轮次，须填写原因，不占用次数。
   - 已出分的轮次保留结果，只打上作废标记；
   - 还没有开评的准备轮次可以作废，写成已完成、未通过且已作废，总体评分里只记 `abortedBeforeCompletion`；
   - 打分中的轮次不能作废：打分不会中止，专家有变动时更换专家，全部有效专家提交后出分。从前打分中中止留下的记录照作废显示。
4. **轮次的结果只有通过与未通过**（`PASSED`、`FAILED`）：未通过之后能否再评由评审规则按次数推出（§2.4），不写在轮次上。

### 2.4 评审项状态与评审确认

评审项的状态由评审规则与轮次链推出，不手工修改，各环节相同：

```typescript
// 本体模型 review/logic.ts 的推出规则
function reviewItemStatus(rule: ReviewRule, rounds: RoundFact[]): ReviewItemStatus {
  const last = effectiveChain(rounds).at(-1); // 未作废的轮次链的末端
  if (!last) return 'PENDING';
  if (last.lifecycle !== 'COMPLETED') return 'IN_REVIEW'; // 准备中或打分中
  if (last.outcome === 'PASSED') return 'PASSED';
  return roundsExhausted(rule, rounds) ? 'ROUNDS_EXHAUSTED' : 'FAILED_ROUND'; // 建议性评审不会用尽
}
```

- **再评**：最后一轮未通过且次数未用尽时才能再评（建议性评审不限次数）；下一轮的分数上限按评审规则（`nextRoundCap`）。
- **环节与结局**：环节的推进只看决定性评审，建议性评审的结果只供参考。评审结果不决定结局：次数用尽的项目停在所在环节，立项由立项任务上的退回、撤回或立项确认终止，研发中止由业务管理员在项目上登记。项目的结局确定后，没有结论的评审项关闭（已关闭）。
- **评审确认归属评审轮次**：每一轮出分后，业务管理员经正式的评审确认节点按确认依据确认这一轮的结果：确认依据是签字材料时，须提交或选定本项目的签字材料；按评分结果确认的可以直接确认，支持一次确认整个评审。目标结构将确认字段（`confirmBasis`、`confirmMaterialIds`、`confirmNote`、`confirmedBy`、`confirmedAt`）直接归属 `ReviewRound` 自身（现状暂存于通用 `confirmation` 表），不在 `ReviewItem` 上额外增设「待确认」状态；评审确认完成时，结论才对项目人员可见并推动环节，评审项有结论时评审任务上本项目随之完成。规则在 `review/confirm.ts`，用例在 `application/review-confirmations.ts`。
- **结果的可见性**：组织评审的业务管理员与领导在出分后即看到结果；项目人员在评审确认后才收到通知、看到这一轮的结论与意见，之前评审项对他们显示为评审中，结果页与导出返回 `403 RESULT_NOT_CONFIRMED`，看板上打分中的轮次也只给提交人数（`seesUnconfirmedResults`、`sanitizeExecutionForRole`）。
- **现状**：评审项状态由 `projectReviewActivityState` 按分支链表投影在 `activity.status` 上，目标收口为 `review_item`（与 `task_item` 1:1 关联，消除 `activity` 与 `task_item` 双写）；项目进展由决定性评审已确认的评审项与任务项结论共同推出。

### 2.4a 评审会与日程（`review/sessions.ts`）

- **登记**：评审会（`review_session`）只登记线下已安排好的一场：序号、名称、时间、方式、地点、说明、通知发出时间与须重发标记；不删除，没有手动关闭。参加的项目各一条日程（`review_session_item`）：计划时间、开评的那一次、实际开评时间、取消时间与原因。
- **开评须先排日程**：开评（直接开评或从准备中开评）在同一事务内找这个评审项等待开评的日程（没有取消、还没记上一次），没有就拒绝（`409 EXECUTION_NOT_READY`），有就把这一次与开评时间记上（`attachExecutionToSchedule`）。评审准备可以先做。一个评审项同时只能有一条等待开评的日程；再评另记一场。
- **状态推出**：日程由那一次推出：未开评为已安排，打分中为进行中，出分后为已完成（不等确认，作废照旧）；一场的未取消日程都已完成即已完成，已完成的一场不能再排（`sessionItemStatus`、`sessionStatus`）。成绩仍在评审轮次上，日程只用于计划与实际对照。
- **专家**：评审会只看各项目有没有专家：等待开评的日程看评审现在的分派，开评过的看那一轮的专家。
- **通知**：发出通知给日程里（未取消）各项目的人员与分派到这些项目的专家，记下发出时间；之后改时间、方式、地点或日程即标出须重发，重发后清除。任务上的「通知与时间安排」按项目推出：项目排进的评审会最早发出通知的时间。
- **研发中止**：登记研发中止时，还在等开评的日程随之取消，原因记为研发中止。

### 2.5 评审分派、回避与兼任冲突（`review/assignments/`）

- **两种组织方式**：正式评审会在评审前挑选一组专家，各场评审会共用，全体专家评全部参评项目，回避由业务管理员线下掌握，系统只检查兼任冲突；专家组评审从专家组为每个项目分配专家，系统检查回避与兼任冲突。
- **回避规则库**：每条规则是纯函数 `(person, project, ctx) => AvoidanceReason | null`，`ctx` 提供项目人员。内置三条：`SAME_INDUSTRY`、`SAME_DEPT`、`PROJECT_MEMBER`；专家组评审使用全部三条。职级 `jobGrade` 不参与任何规则。
- **兼任冲突**：组织评审的业务管理员不担任该评审的专家，项目人员不担任本项目的专家，同一项目集中项目人员不担任业务管理员；分派、挑选专家、开评与更换专家处统一检查（`noRoleConflict`、`assertReviewBizAdminNoConflict`）。领导不兼任其他业务角色，也不担任项目人员。
- **分派引擎** `planDispatch(input) => DispatchPlan`：
  1. 对「项目 × 候选专家」逐对运行回避与兼任冲突规则，得到冲突矩阵与原因；
  2. 以每个项目所需人数为约束，在不冲突的候选专家中按本次预案内已分配数量平均分配，遵守每人最多承担的项目数（本评审中已锁定分派的项目计入上限，不读取其他评审的负荷）；每位专家分到的项目合成一个评审分派；
  3. 输出评审分派、被排除组合及原因、人数不足的项目。引擎为纯函数，不写库。
- **确认**：在单事务内重新运行回避与兼任冲突检查，校验每个项目的人数与每人上限（人工调整也不能突破），再写入评审分派与分派项目，并通知专家。分派台手动加项目时不列出该专家要回避的项目，所以正常只会出现人数不足。
- **与轮次的衔接**：开评时，轮次的专家由包含该项目的全部评审分派给出；再评时专家沿用（只在更换专家时变化），评分模型基线沿用；更换专家时把该项目移到新专家的分派（没有则新建），并再次检查回避与兼任冲突。
- **锁定**：评审分派内任一评审项开评后锁定，只有更换专家可改动。
- **专家组**：专家组（`expert_group`、`expert_group_member`）由业务管理员从在库专家中维护，只停用不删除；专家组评审必须选定一个专家组，分派预案、确认与换人候选都限定在专家组成员中。正式评审会按「1 组评全部项目」挑选专家（`POST /reviews/:reviewId/select-experts`，支持从已有专家组一键带入），不做同行业/同部门回避校验，只检查兼任冲突。

### 2.6 结果看板读模型

- 看板只读，不改变任何业务状态。用例层 `dashboard` 通过仓储端口的只读聚合查询计算，不在领域对象上增加统计字段：仓储端口 `DashboardRepository.listDashboardItems` 按筛选条件返回评审项行（状态、已开评轮次数、当前打分中的专家人数与已提交人数），分组汇总由领域纯函数（`review/dashboard.ts`）完成。
- **整体视图**：按项目集、环节、评审维度统计决定性评审的评审项状态分布（待评、评审中、通过、本轮未通过、次数用尽、已关闭），建议性评审的评审项另列已评与通过的项数（`advisory`）；再评次数（已开评且未废止的轮次减一，准备中的不计）、进行中评审的专家提交进度（只含人数，不含分数）；选定一次评审时另给出各评审项进度。
- **单项目视图**：项目在各环节的评审结果时间线与专家意见汇编，意见按轮次汇总（每轮只含本轮）。已出分轮次给结论、得分与本轮已提交专家的明细；打分中的轮次给提交人数，业务管理员与领导另看到已提交专家的明细（总分与总体意见），未提交的不显示，本轮分配的专家（含已被更换的）看这一轮时只给提交人数、不给明细；还没有评审确认的轮次，项目人员只看到等待确认，不给结论与意见；已废止的轮次只给状态与原因。明细按提交先后编号，不署名。
- **可见性**：整体视图仅 `BIZ_ADMIN`；单项目视图对 `BIZ_ADMIN` 与该项目成员开放（系统管理员拒绝）。这是盲评隔离的一个明确例外（用户确认）：打分期间，看板对业务管理员与领导显示已提交专家的明细，未提交专家的分数与意见仍看不到，同组专家也看不到本轮明细，项目人员在确认后才看到；评审结果页、执行详情与导出的盲评规则不变。不提供按专家统计的打分数据。
- **AI 增强分析**：仅 `BIZ_ADMIN`，手动生成，范围为整体视图的当前筛选或单个项目。用例层 `dashboard-analysis` 先做权限、范围与模型检查（没有启用的模型返回 `409`），再按范围装配只读数据源（领域端口 `DashboardAnalysisDataSource`），经 `PlatformServices.runDashboardAnalysis` 交给 `agent-harness` 的 `DASHBOARD_ANALYSIS` 智能体按模型优先顺序调用；生成以长任务在后台执行（任务对象为范围键），页面轮询进度，离开再回来时接着显示进度或补一次结果。
  - 数据源只读、只含本范围：看板统计、项目列表、单项目评审明细（已出分轮次的结论、得分、逐项汇总与材料清单；打分中的轮次只给人数；已废止的只给原因）、已出分轮次的专家逐项填报（按编号不署名）。不含专家姓名、账号与部门，越出范围或读打分中的轮次会被拒绝。
  - 输出固定为概况、问题或风险、建议关注；确定性校验要求每条注明本范围内的项目或评审编号，不合格时让模型修正（最多 2 次），仍不合格则本次不保存。
  - 成功的分析写入 `dashboard_analysis`（范围、生成时底层数据的指纹、输入摘要、输出、模型、追溯记录）；查询时重算指纹，与保存时不同即提示数据已变动。分析只作附加内容，不改变规则统计与评审判定。

## 3. 安全基线与工程内建支撑

1. **认证与 CSRF 防护**：Argon2id（64MB / 3 次迭代）密码哈希，由 Bun 内置的 `Bun.password` 计算，只认 `$argon2id$` 哈希（不依赖 npm `argon2`，不兼容旧 scrypt，2026-12-18）；批量导入人员时同一次导入里相同的初始口令只算一次哈希（在事务外），导入的账号都须首次登录改口令，改后各自生成新哈希；`POST /api/v1/auth/login` 按来源 IP 限流（每分钟 30 次，超限返回 `429 RATE_LIMITED`，在密码哈希之前拦截）；连续 5 次错密锁定 15 分钟（失败次数原子累加，并发错密不漏计；锁定提示按剩余分钟显示；不存在的账号同样做一次哈希比对，且账号不存在与密码错误返回统一提示「账号或密码错误」，避免以响应时间或提示语探测账号）；`HttpOnly; SameSite=Lax` Cookie（HTTP 与 HTTPS 一致）+ 内存 Bearer 降级通道（登录响应回传 `sessionToken`，仅存内存，供 iframe 等 Cookie 受限场景）；靠 Cookie 鉴权的状态变更请求必须带同源 `Origin` 或 `Referer`，两者都缺即 `403`，带 Bearer 的请求不受此限；禁用/重置密码即时吊销全部会话，本人改密码吊销本会话以外的全部会话。
   - 安全响应头：`X-Content-Type-Options: nosniff`、`X-Frame-Options: SAMEORIGIN`、`Content-Security-Policy: frame-ancestors 'self'`、`Referrer-Policy: same-origin`。
   - 客户端 IP 与代理头（审计记录、登录/前端错误限流、Cookie Secure 与来源校验）：默认取连接的对端地址，不信任任何转发头；部署在反向代理之后时用 `TRUST_PROXY_HOPS` 声明代理层数，仅当 `TRUST_PROXY_HOPS > 0` 时才读取 `X-Forwarded-For`（从右往左第 N 个地址）、`X-Forwarded-Proto` 与 `X-Forwarded-Host`，更左边由客户端自填的值一律不采用。
   - 未知的 `/api/*` 路径返回 `404 NOT_FOUND`（JSON），不回落到前端页面。
2. **双层权限与盲评隔离**：
   - **权限只定义在一处**：`packages/domain/src/common/permissions.ts` 的 `ROLE_DEFINITIONS` 列出每个角色的能力（闸门能力与范围能力），路由用 `requireCapability(能力)` 放行，用例与领域规则用 `can` / `assertCan` / `isScoreBlind` 判断，角色目录页（`GET /admin/roles`）与前端的角色、能力名称也取自这里；其他代码不得拿账号种类与字面量比较，判断管理账号用 `isAdminAccount`（一致性检查第 17 条；前端另由第 25 条限制：页面不读角色标记，角色名称经 `roleLabelOf` 显示）。范围能力（如「获派评审独立打分填报」）只作说明，是否可做由领域规则按数据范围判断；
   - **角色在人员上**：领导、业务管理员、专家是人员的角色，项目人员是人员与项目的关系；能力按角色并集计算（`rolesOf`、`can`），兼任冲突在领域层与用例层检查：不依赖范围的（领导不兼任其他业务角色、管理账号没有业务角色）由 `roleConflictOf` 检查，领导不担任项目人员由 `assertLeaderNotProjectMember` 检查，按范围的（组织评审的业务管理员与参评项目的项目人员不担任专家，同一项目集中项目人员不担任业务管理员）在分派、挑选专家、开评与换人处检查。系统管理员使用单独的管理账号，不在人员库中，没有业务角色；管理账号与人员的账号同表存储（`sys_user.account_kind`），会话、审计等外键不必分开。每位人员另有「人员」这一基本角色，审计的操作人角色记为各角色以「+」连接。
   - 系统管理员负责系统设置（AI 模型配置）、账号的启用与停用、重置口令与授权业务管理员，**接口与审计日志中严禁回传任何具体评审分数与专家意见**；
   - `SCORING` 期间：专家仅能读写本人提交；项目成员与非相关人员被 `403 SCORING_IN_PROGRESS` 拦截（例外：单项目看板对 `BIZ_ADMIN` 与项目成员显示已提交专家的不署名明细，本轮同组专家除外，见 §2.6）；`BIZ_ADMIN` 进度接口仅返回状态标记而不含分数，且换人审计日志不含分值。
3. **资料与版本**：
   - 资料由外部以文件或链接提供（`form: FILE | LINK`），归属项目，按材料归类，记下提供人与时间；提供后不改，更新即为这一份新增一个版本（同一份的各版本共用 `seriesId`）。用例在 `packages/application/src/materials.ts`，提交的校验与分组、最新基线在 `packages/domain/src/materials/materials.ts`。
   - 文件经 `MaterialFileStorage`（`packages/infrastructure/src/material-storage.ts`）存在存储目录 `STORAGE_ROOT` 的 `materials/` 下，按内容寻址，内容相同只存一份；数据库只存文件信息与存放位置。扩展名、文件内容与大小在存盘前检查，大小上限与扩展名取系统参数，上限不超过请求体上限。清理即删除记录，文件不再被引用时一并删除，先删记录、再删文件，删文件失败只留下多余的文件。
   - 本应用只托管资料：评审在线下进行，始终以最新基线为准，开评不引用资料。材料齐缺按材料清单与最新基线推出，只提示不拦截。
   - 材料清单的维护、发布与按清单提交的检查在 `packages/application/src/material-lists.ts`，规则在 `packages/domain/src/materials/material-lists.ts`。元任务的 `materialRole` 把元任务与清单连起来：完成元任务的用例在写完成记录前调用检查，同一事务内发布清单；撤回时清单回到编辑中。任务树与我的待办读取项目已有资料的材料（每个项目、每种材料一行）推出齐缺。
   - **现状**：旧的材料说明 `MaterialRef` 仍存在 `activity.materials_json`，有 `isOnline` 开关与预留的 `artifactId` / `previewUrl`，开评时深拷贝到 `review_execution.materials_snapshot_json`；暂不迁移。
4. **双轨可观测性**：`X-Trace-Id` 贯穿结构化运行日志（`pino`）；关键状态变更同事务写入只追加防篡改 `AuditRecord`（`business_audit_log`）。
   - 运行日志写入 `LOG_DIR`，由 `pino-roll` 按本地日期切分为 `<LOG_FILE_NAME>.YYYY-MM-DD.<序号>.log`，只保留最近 `LOG_RETAIN_DAYS` 天；与 API 共用日志目录的独立 Worker 用不同的 `LOG_FILE_NAME`。日志目录不可写时退回标准输出并在启动时提示，运行中写盘失败只提示、不中断服务。
   - **事件式日志**：业务代码只用 `packages/infrastructure/src/logger.ts` 导出的 `log`（或请求内的 `requestLog(c)`），写法为 `log.warn('事件名', { 字段 })`。事件名是小写点分的「领域.动作」（如 `auth.login_failed`、`backup.failed`、`agent.run_completed`），同时写进 `event` 字段与 `msg`，按事件名检索与统计；不得直接 `import 'pino'`，除两个进程入口外不得用 `console.*`（一致性门禁第 14 条检查，事件名格式也由门禁检查）。每条日志自带 `service`、`pid`、`role`（api / worker）与 ISO 时间；请求内另带 `traceId`。
   - **等级约定**：`info` 记正常的关键节点（进程启停、每个接口请求一条 `http.request`、登录成功、备份与模型调用完成）；`warn` 记可自行恢复或由用户操作引起的异常（登录失败与锁定、权限拦截、模型降级、单个模型调用失败 `model.call_failed`、数据列解析失败、可预期的长任务失败 `long_job.failed`）；`error` 记需要人处理的故障（未预期异常、备份失败、启用的模型全部调用失败 `agent.run_failed`、Worker 循环出错）；`fatal` 只用于进程即将退出。一次失败只记一条 `error`：`http.request` 始终是 `info`，原因由对应的 `warn` / `error` 事件承担，按 `traceId` 关联。
   - **字段约定**：异常对象放在 `err` 字段（`log.error('x.y', { err })`），按 `errWithCause` 序列化，保留堆栈、`cause` 链与 `DomainError` 的 `code` / `httpStatus`。`http.request` 带方法、接口模板（`route`，如 `/api/v1/reviews/:id`）、实际路径、状态码、错误码、耗时、用户与 IP。口令、哈希、令牌、密钥、Cookie 等字段在任意一层都会被替换为 `[REDACTED]`；日志里不写用户名明文（登录失败只记原因与已知用户的 ID）、不写评分与专家意见、不写 JSON 列原文。
   - **限流与兜底**：可能反复出现的告警用 `createLogThrottle` 按键限流（磁盘统计失败、备份客户端不匹配、Worker 同一错误 1 小时一条，数据列损坏同一列 1 分钟一条），恢复记录时带 `suppressedSinceLast` 说明期间压掉了多少条。每日备份失败后 30 分钟内不再重试并记 `backup.failed`（含下次尝试时间）。两个进程入口安装 `unhandledRejection`、`uncaughtException`、`warning` 处理，未捕获异常记 `fatal` 后刷盘退出。
   - **前端错误**：前端每次请求生成追踪号经 `X-Trace-Id` 发出，服务端沿用，所以拿不到 JSON 响应（网络不通、代理 502）时前端也知道这次请求的追踪号。界面上的错误提示一律用 `src/lib/errors.ts` 的 `errorMessage`：服务端故障（5xx）、网络失败与长任务失败时在提示后附上追踪号前 8 位（日志按前缀检索），业务校验类（4xx）提示不附。页面渲染异常由错误边界接住（整个应用一层，主内容区按路由一层，侧边栏不受影响），显示错误编号并可重试；未捕获的异常与未处理的 Promise 拒绝由全局监听接住。两者都回报到 `POST /api/v1/client-errors`（同一错误每页只报一次，每页最多 20 条），服务端记 `client.render_failed`（error）或 `client.error`（warn），日志的 `traceId` 就是界面上的错误编号（一致性门禁第 15 条：前端不得直接用 domain 的 `errorMessage`）。
   - 需要一句话的消息（界面提示、接口响应、日志摘要）统一用 `errorMessage(err, 默认文案)`（`packages/domain/src/common/errors.ts`）；它只负责文案，不代替把 `err` 交给日志。
5. **跨平台与语义函数**：开发在 Windows、部署在 Linux 容器，同一份数据库可在两边迁移，因此基础操作不手写字符串拼接：
   - 路径一律用 `pathe`（任何系统都输出 `/`），不直接引入 `node:path`；判断路径是否在某目录内、把请求路径或相对路径接到某目录下，用 `packages/infrastructure/src/paths.ts` 的 `isInside` / `resolveInside`（按相对路径判断，正确处理反斜杠、盘符与同名前缀目录），不用字符串前缀比较。这两条由一致性门禁检查。
   - 写进数据库的附件路径 `storageUri` 一律用 `/` 分隔（`toStorageUri`）；读取时兼容早先在 Windows 上写入的反斜杠路径。
   - 生产模式的静态文件服务（`apps/api/src/static-files.ts`）用 `resolveInside` 定位 `dist/` 内文件，越界回 `403`，找不到回落 `index.html`。
   - 仓储的「按补丁更新一行」用 `UpdateBuilder`（`packages/infrastructure/src/repositories/update-builder.ts`）生成 SQL：SQLite 与 PostgreSQL 的占位符、JSON、布尔与时间写法差异收在一处，列名只接受小写标识符，值一律走参数；SQLite 备份 `VACUUM INTO ?` 同样走参数。
   - 日期键与可放进文件名的时间戳用 `packages/infrastructure/src/time.ts` 的 `localDateKey` / `fileSafeTimestamp`。
6. **输入输出边界（IO）**：
   - **请求体上限**：`apps/api/src/body-limits.ts` 统一设置。JSON 等非上传请求 5 MB；`multipart/form-data` 以 `MAX_REQUEST_BODY_MB`（默认 60 MB）为整个请求的上限，同一数值也设为 `Bun.serve` 的 `maxRequestBodySize`，超大请求在读入内存前就被拒绝；单个上传文件的上限取系统参数 `upload.maxSizeMb`（默认 50 MB），且不超过整个请求上限减 1 MB。超限一律 `413 PAYLOAD_TOO_LARGE`，提示写明上限。
   - **请求时长上限**：`Bun.serve` 的 `idleTimeout` 取 `HTTP_IDLE_TIMEOUT_SECONDS`（默认 120 秒，0 为不限，最大 255；Bun 自带默认只有 10 秒）。这个上限按整个请求计时，响应在持续往外写数据（包括 SSE）也不会延长；会跑很久的操作做成长任务（见下一条），请求只负责发起和查询。
   - **长任务**：评分模型 AI 调整、Excel 导入、看板 AI 分析与手动备份是长任务（`long_job` 表，用例 `packages/application/src/long-jobs.ts`；种类与对象类型的对应在 `packages/domain/src/ports/long-jobs.ts`，库里不用 CHECK 限定种类，加一种任务不必改表）。发起接口在同步检查（权限、评审是否已开评、文件类型、指令）通过后写入任务行并立即返回 `{ job }`，任务在同一 API 进程内以脱离请求的 Promise 执行，进度与结果写回任务行，页面轮询 `GET /jobs/{jobId}`。原则是「网络问题次要，业务完整性优先」：请求断线、页面刷新都不影响结果，AI 调整的结果只作为建议存着，由用户采纳后再保存。执行中约每 20 秒刷新心跳；心跳超过 90 秒未刷新的任务（进程重启、崩溃）在下一次查询或发起时标为失败，不做启动时清扫，多实例部署也安全。同一对象同一种任务只允许一个在执行（部分唯一索引兜底，返回 `409 JOB_IN_PROGRESS`）。只有发起人能查询自己的任务。执行放到下一轮事件循环才开始（`setTimeout 0`），任务里同步的重活（如 SQLite 备份）不会推迟发起请求的响应。页面重新打开时经 `GET /jobs/latest` 找回自己最近一次同类任务：执行中的接着轮询，24 小时内结束且没看过的补一次结果或失败原因（「看过」的任务号记在浏览器 `localStorage`，只存编号，最多 100 个）；AI 调整离开期间完成的结果不自动应用，作为待应用的建议由用户决定。已结束的任务保留 7 天，在发起新任务时顺带删除，不另设定时清理。
   - **Excel 解析**：上传的 `.xlsx` 先经 `packages/infrastructure/src/excel/xlsx-guard.ts` 读 zip 目录检查（声明的解压总大小 200 MB、条目 2000 个，不支持 zip64），再交给 ExcelJS 载入，载入后检查工作表 30 张、每张 5000 行、200 列；合并单元格的展开范围限在工作表实际行列内。不是有效工作簿时提示用 Excel 另存为 `.xlsx`。人员批量导入只收 `.xlsx`（不再收 CSV：Excel 另存的 CSV 在中文 Windows 上是 GBK 编码，且前导零、长数字与日期会被改写）。ExcelJS 4.4.0 依赖的 unzipper、glob、uuid 有已知漏洞，`package.json` 的 `overrides` 把它们升到修复版本（unzipper 0.12、glob 15、uuid 11，均超出 exceljs 声明的范围）；本系统只用 `xlsx.load` / `xlsx.writeBuffer`（走 JSZip），碰不到这三个包，升版后 exceljs 仍可用由 `packages/infrastructure/tests/exceljs-overrides.test.ts` 验证（2026-12-18）。
   - **数据库备份**：PostgreSQL 备份调用 `pg_dump` 时，口令经 `PGPASSWORD` 环境变量传入（`pg-dump.ts` 的 `pgDumpInvocation`），命令行只带去掉口令的连接串，避免口令出现在进程列表与错误日志里。子进程环境用 `env.ts` 的 `childProcessEnv` 生成。
   - **静态文件**：生产模式下以流的方式发送 `dist/` 内文件并带 `Content-Length`；`index.html` 为 `Cache-Control: no-cache`，`assets/` 下带哈希的文件为一年且 `immutable`，其余一小时。`/assets/` 下或带已知静态扩展名的路径找不到时回 `404`，只有页面路由回落 `index.html`，避免缺失的脚本被当成 HTML 返回。
   - **导出下载**：前端经 `src/lib/api.ts` 的 `apiDownload`（`DownloadButton` 组件）以请求方式下载导出文件，带登录凭据与 `X-Trace-Id`；失败时在按钮旁显示与其他接口相同的错误提示，而不是把浏览器带到一页 JSON。
7. **时间统一为 ISO 8601 UTC**：接口里的时间字段一律是 `2026-12-17T03:00:00.000Z` 这种带 `Z` 的写法，PostgreSQL 与 SQLite 一致。
   - SQLite 的 `datetime('now')` 与列默认值 `CURRENT_TIMESTAMP` 存的是不带时区的 UTC 文本（`2026-12-17 03:00:00`），应用层写入的过期时间等是 `toISOString()`。存储保持原样（旧库的列默认值改不了，改写入会让同一列混着两种写法、排序出错），SQLite 仓储读出时间列时一律经 `sqliteTimeToIso`（`packages/db/src/pg/converters.ts`）补上 UTC 并转成 ISO。
   - 前端解析与显示服务端时间只用 `src/lib/api.ts` 的 `parseServerTime` / `formatDateTime` / `formatDate`（按浏览器本地时区显示；不带时区的旧写法也按 UTC 解析）。不要 `new Date(字段)` 或 `iso.slice(0, 10)` 取日期：前者把 UTC 文本当本地时间，后者取到的是 UTC 日期，东京 0~9 点会差一天。
   - 一致性门禁第 16 条检查：SQLite 仓储里映射 `*_at` / `*_until` 列必须经 `sqliteTimeToIso`；`src/` 下除 `api.ts` 外不得 `new Date(参数)` 或调用 `toLocaleDateString` / `toLocaleTimeString`。
8. **列表读取不逐条查询**：列表与详情接口里「每行再查一次」的写法（N+1）在本机数据库上感觉不到，库放到另一台机器后每次往返多 0.5~1 ms，几百次就是几百毫秒。
   - 需要按一组 id 取关联数据时，用仓储的批量方法：`findProjectsByIds`、`findUsersByIds`、`findReviewsByIds`、`listProjectMemberIdsByProjectIds`、`listReviewSpecsByActivityIds`、`listExecutionSummariesByActivityIds`、`listExecutionsByActivityIds`、`listActiveAssignmentsByExecutionIds`、`listAssignmentsByExecutionIds`、`listSubmissionsByExecutionIds`。SQLite 按 500 个一块拼 `IN (?, …)`（单条语句的参数个数有上限），PostgreSQL 用 `= ANY($1::uuid[])`；空列表直接返回、重复 id 只查一次、不存在的 id 略过。
   - 取回后在应用层按 id 建 `Map` 或用 `groupBy`（`assignments/review-tasks.ts`）分组，再组装视图。
   - 任务列表（`buildTaskViews`）、评审详情（`getReview`）、项目详情（`getProjectDetail`）与单项目看板（`getProjectDashboard`）的查询次数为常数级，不随项目数、评审项数或任务数线性增长，由 `apps/api/tests/query-count.test.ts` 守住。
   - 事务里的写入循环（通知、审计、逐个改任务）条数少且要逐条校验，不在此列。
   - **列表不读大 JSON 列**：执行节点的三份快照（评分模型、SOP、材料）开评时整份复制，单份可达十几 KB；只看状态、轮次与分数的地方用 `listExecutionSummariesByActivityIds` 取概要（列清单在 `repositories/columns.ts`，测试守住它覆盖表里其余全部列），要快照时按单个评审项或单个节点取。看板 AI 分析的历史只取编号、模型与时间（`listAnalysisHeads`），全文只读最新或打开的那一次。
   - **JSON 列只整份存取**：SQL 不查 JSON 内部（不用 `->>`、`json_extract`，不建 GIN 索引）；要按某个值筛选、排序或统计时，把它做成正式列或子表（如总分、结论、客观项个数），两种数据库各写一套 JSON 查询不值得。PostgreSQL 的 `jsonb` 读回时键的顺序与写入时不同（SQLite 保持原样），判断内容是否变化不要直接比较 `JSON.stringify` 的结果。
   - **PostgreSQL 的 jsonb 只编码一次**：postgres.js 取数时已把 jsonb 解析成 JS 值，读取用 `readJsonbColumn`（不再 `JSON.parse`，否则顶层是字符串的值如系统参数里的日期会读成默认值）；SQLite 的 TEXT 列才用 `parseJsonColumn`。写入用 `q.json(值)`，或 `UpdateBuilder.setJson`（生成 `$n::text::jsonb`）；不要把 `JSON.stringify` 的结果配 `$n::jsonb` 传入，驱动会再序列化一次，存成「内容是 JSON 文本的字符串」。设了 `TEST_PG_URL` 时 `pg-jsonb.test.ts` 会在真实 PostgreSQL 上检查这两点。
   - **测试按功能命名、放在被测代码旁**：测试文件放在被测包或应用的 `tests/` 目录下（worker 的调度测试在 `apps/worker/tests/`，用例的单元测试在 `packages/application/tests/`），文件名与 `describe` / `test` 标题写测的是什么功能（如 `review-rubric.test.ts`、`tasks-and-dispatch.test.ts`），不带版本或阶段标签（如 `v6-`、`v7.3`、`P3.3`）。版本号随迭代失效，按功能命名才能从名字找到测试（一致性检查第 19 条；`packages/db/tests` 的迁移测试暂时例外）。
   - **代码与文档不写版本标签**：代码注释与文档 DOC-01~DOC-07 的正文说明系统现在怎么做、为什么（`DOC-01-BUSINESS-MODEL` 与 `DOC-02-ONTOLOGY-DESIGN` 写目标模型，实施状态标在本体模型上），不写是哪一版加的（如 `v7.3：`、`P5.2 之前`）；版本史在 git 记录、`DOC-08-IMPL-PLAN` 与各文档末尾的「修订记录」里（一致性检查第 20、21 条；行内代码里的举例不算）。
   - **单个源文件不超过 500 行**：前端 `src/` 与后端 `apps/*/src`、`packages/*/src` 都按此检查（一致性检查第 26 条；单测、测试辅助与脚本不算）。前端按下文第 9 点「大组件的拆法」拆；后端按职责拆成同目录的几个文件或子目录，入口文件保留原名，调用方改引用，不留转发文件。例外列在 `scripts/consistency/file-length.ts` 并注明原因，目前只有演示种子数据 `packages/db/src/seed-data.ts` 是长期例外，另两个标为待拆；例外文件已不超长时检查会报错，提醒从表里删掉。
   - **部署端口四层同源**：自研 API 服务的监听端口在根 `docker-compose.yml`（`environment.PORT` 与 `ports`）、`docker/Dockerfile`（`EXPOSE` 与健康检查探活端口）、`packages/infrastructure/src/env.ts` 的 `PORT` 默认值与 `.env.example` 的 `PORT=` 取同一个默认值；编排里一律写成 `${VAR:-默认值}`，出现纯数字即报错（一致性检查第 27 条）。部署时只改 `.env` 的 `PORT`：容器内监听、宿主机映射与健康检查一起跟随。第三方镜像的固定端口与测试编排为避开本机端口写死的 55432 不在此列——测试环境要可预测，部署环境要可覆盖。
   - **开发端口与监听地址单一来源**：开发期的端口与主机地址只有 `scripts/ports.ts` 一个出处（`DEFAULT_WEB_PORT` / `DEFAULT_API_PORT` / `DEFAULT_WEB_HOST` / `DEFAULT_API_HOST`），`vite.config.ts` 与 `scripts/dev.ts` 一律引用它，不再内联字面量；服务端的监听地址走环境变量 `SERVER_HOST`（默认 `0.0.0.0`），不写死。`.env.example` 与文档里记录的取值必须与当前默认值一致（一致性检查第 28 条）。判据是「这个值会不会随环境变」：随环境变的必须可覆盖，不随环境变的不变量（容器健康检查探自己、编排里的服务名）保持字面量。
   - **一致性检查按范围分文件**：入口 `scripts/check-consistency.ts` 只依次调用各分区并汇总，规则在 `scripts/consistency/` 下：`project.ts`（包元数据、脚手架残留、离线资源、环境变量、文档引用的脚本）、`boundaries.ts`（分层与依赖边界）、`conventions.ts`（请求校验、路径、日志、时间、权限）、`version-labels.ts`（不带版本标签）、`frontend.ts`（前端专有的规则）、`file-length.ts`（文件长度）、`deploy.ts`（部署端口在各层的默认值一致且可覆盖）、`dev-ports.ts`（开发端口与监听地址同源且可覆盖）、`ontology.ts`（本体文档第 3 节与本体模型的对象清单一致，第 29 条）。规则编号全局连续，新规则接着编号，放进对应分区。
   - **接口测试共用 `apps/api/tests/support/`**：`createApiHarness(name)` 建临时库与应用、提供登录、带令牌请求、确认评审评分模型等步骤，`review-steps.ts` 放导入 Excel、分派专家等评审流程步骤，`seed.ts` 放种子编号与演示密码（接口测试不能引用 `packages/db`，由 `packages/db/tests/seed-test-ids.test.ts` 核对与种子一致）。新接口测试从这里取，不要在文件里再抄一份登录或种子编号。
   - **端到端测试共用 `tests/e2e/support/`**：`env.ts` 的 `startE2eEnv()` 建临时目录、仓储与服务并登录七个种子账号（种子编号也在此），`http-client.ts` 是带 Cookie 的请求客户端，`review-steps.ts` 放确认评分模型、分派、建评审项、提交评分等评审流程步骤，`sample-excel.ts` 生成样例评分表。登录与账号安全场景单独放在 `auth-security.test.ts`，不依赖其他场景；`full-regression.test.ts` 的场景 2–5 共用一套数据、按顺序依赖，所以留在同一个文件。
   - **用例单元测试用假仓储**：`packages/application/tests/support/fake-context.ts` 的 `fakeUseCaseContext` 只按端口给出测试用到的仓储方法，没给出的方法一被调用就报错（写明是哪个方法）。用例层的测试检查编排：读写顺序、何时写审计与通知、出错时不写库；规则本身（确认是否有效、回避、评分校验）在领域层测，完整流程在接口测试里测。
   - **测试在两种数据库上都跑**：两种数据库的仓储各自手写，只在 SQLite 上测会漏掉只在 PostgreSQL 上出现的问题。API 与端到端测试统一用 `packages/infrastructure/tests/support/test-repos.ts` 的 `createTestRepositoryContext(dbPath)` 建仓储：默认 SQLite；`TEST_DB_DRIVER=postgres` 时在 `TEST_PG_URL`（有建库权限的连接）上为每个测试文件临时建库、自动迁移并写种子数据，`repos.maintenance.close()` 时删库。`bun run test:pg` 即按此跑 `apps/`、`tests/e2e/` 与 `pg-jsonb.test.ts`，持续集成的 PostgreSQL 17 任务也跑这一步。测试里与库有关的预期（如备份文件扩展名）从 `repos.maintenance` 取，不写死。本机没有 PostgreSQL 17 时用 `bun run test:pg:docker`：`docker/compose.test.yml` 起与生产同一镜像的 PostgreSQL 17（数据放内存），测试容器用 `docker/Dockerfile` 的 `deps` 阶段（自带 Bun、依赖与 pg_dump 17），源码从本机挂进去跑 `bun run test:pg`，结束或中断都会收掉容器；只要数据库时用 `bun run db:test-pg:up`，本机连 `127.0.0.1:55432`。
   - **仓储按领域分文件**：`repositories/sqlite/` 与 `repositories/pg/` 下文件名一一对应，每个文件导出一个 `createXxxRepositories(db 或 q)`，返回一组仓储（如 `reviews.ts` 返回评审与任务两个仓储，它们共用任务关联项目的读取）。入口 `sqlite-repositories.ts` / `pg-repositories.ts` 只管连接锁与事务、组装和维护端口；行到领域对象的转换只写一份（`repositories/row-mappers.ts` 的 `createRowMappers`），两种数据库的差别（时间列、JSON 列）由各自目录 `row-mappers.ts` 里的 `RowCodec` 提供，新增字段只改共用的那份。新增仓储方法时两个目录的同名文件一起改。端口也按聚合分文件：`packages/domain/src/ports/` 下一个聚合一个文件（如 `users.ts`、`system-config.ts`、`models.ts`、`executions.ts`），`repository-context.ts` 只组装 `RepositoryBundle` 与 `RepositoryContext`；`maintenance.ts`（连通延迟、备份、关闭连接）是运维端口，不进事务。不设「管理」这类按页面归类的杂项仓储；仓储方法不写成可选，两种数据库都必须实现，用例里不留“没实现就跳过”的分支。
   - 按外键取多行的列要有普通索引：`review_execution(activity_id, sequence_no, depth, created_at)` 与 `review(rubric_id)` 由迁移 `0012_query_indexes.sql`（SQLite 在基线 `0001_baseline.sql` 里）补上；部分唯一索引只覆盖满足条件的行，按外键取全部行时用不上。
9. **前端按页面加载与大组件拆分**：
   - **应用外壳与路由表**（`src/app/`）：`App.tsx` 只管启动、登录与强制改密码，登录后交给 `AppShell.tsx`（侧栏、顶栏、手机端导航与主内容区）。网址、页面标题、谁能进、侧栏入口都在 `route-table.ts` 一处定义（纯数据与纯函数，配单测），网址对应的页面组件在 `pages.tsx`；没有匹配或没有权限进的网址显示工作台，标题也随之显示「工作台」。登录者经 `session.tsx` 的 `SessionProvider` 提供，页面用 `useCurrentUser()` 取，不再由 App 层层传 `currentUser`；页面按能力判断能不能显示某个入口或按钮：`can(user, 能力)`、`isScoreBlind(user)`（经 `permissions.ts` 从 `packages/domain/src/common/permissions.ts` 转出，与服务端用同一份能力表），再加 `canOpenRubrics`；路由表的 `allow` 与侧栏入口也按能力给出，单测检查两者一致。页面不判断「是哪个角色」，也不比较 `platformRole` 字符串：除 `permissions.ts` 与系统管理里编辑用户角色的 `admin/console/UserModals.tsx` 外，前端不写 `'SYS_ADMIN'` / `'BIZ_ADMIN'`，读 `platformRole` 只为经 `PLATFORM_ROLE_LABELS[…]` 显示角色简称（一致性检查第 25 条）。这些只决定界面显示哪些入口与按钮，真正的权限仍由服务端校验。新增页面：在 `route-table.ts` 加一项（需要侧栏入口时在 `navItemsFor` 加一项），在 `pages.tsx` 加对应渲染。
   - **路由级按需加载**：登录、改密码与工作台（登录后首页）随入口加载，其余页面在 `src/app/pages.tsx` 用 `lazyPage(() => import(...), '导出名')`（`src/lib/lazy-page.ts`）声明，进入时才下载，主内容区在按路由重建的错误边界内包一层 `Suspense`。`lucide-react` 图标合成一个 `icons` 文件（`vite.config.ts` 的 `codeSplitting`），免得拆出十几个几百字节的小文件。
   - **重新部署后的旧页面**：带哈希的旧文件在新部署后不存在（§3 第 6 条的缓存规则），已打开的页面再进入没加载过的页面会取不到文件。`lazyPage` 与 `vite:preloadError` 认出这类失败后整页刷新一次拿新版本；60 秒内刷新过仍失败（断网或文件确实缺失）就不再刷新，由页面错误边界显示「页面代码加载失败」并回报。
   - **大组件的拆法**：一个页面组件超过约 500 行、同时管状态、业务规则和大段界面时，按三部分拆：规则写成纯函数（输入当前数据、返回新数据，不改入参，配单测），有副作用的流程（如 AI 对话的发起与轮询）放进自定义 Hook，界面拆成只收数据与回调的展示组件；原组件只管状态、保存与组装。评分模型工作台即按此拆在 `src/features/rubrics/workshop/`（`rubric-draft.ts` 为结构编辑规则）。按同一拆法拆过的还有：评审执行结果页（`src/features/executions/result/`）、活动分支页（`executions/branch/`）、项目详情页（`projects/detail/`）、评审里的评分模型面板（`reviews/rubric-panel/`，读取、保存与修订号冲突时的重新载入在 `useReviewRubric.ts`）、评分模型页的单个评分模型（`rubrics/model/`，权限与删除限制规则在 `rubric-model.ts`）、分派台（`tasks/dispatch/`，预案草稿规则在 `dispatch-draft.ts`）。页面入口文件保留原名原位置，路由表不变；子目录内为 `xxx.ts`（规则）、`useXxx.ts`（数据读写）、展示组件，单测放在子目录的 `tests/`。数据读写的 Hook 只管请求、忙碌与提示，弹窗开关、表单输入等界面状态留在页面组件里。评审面板与评分模型页共用的基线编辑部件放在 `src/features/rubrics/baseline/`：`BaselineWorkbench.tsx`（摘要、公式错误、打开工作台、逐项确认）、`ExcelImportModal.tsx` 与 `useResumedExcelImport.ts`（导入与断线后续接）、`ConfirmBaselineModal.tsx`，共同规则在 `baseline.ts`；两处只在 AI 对话的长任务目标、导入接口与提示文字上不同，由调用方传入。前后端源文件均受 500 行检查（一致性检查第 26 条），仅演示种子数据等明确登记项例外。
   - **一个文件一个页面入口，弹窗与标签页各自成文件**：`lazyPage` 按模块拆包，两个页面放在一个文件里，进其中一个也会下载另一个，所以每个页面入口单独一个文件（如 `admin/AdminConsoleView.tsx` 与 `experts/ExpertsPoolView.tsx`、`reviews/ReviewsView.tsx` 与 `reviews/ReviewDetailView.tsx`）。页面里的弹窗、标签页已是独立函数的，放到同目录或页面子目录的独立文件（如 `admin/console/` 下各标签页、`executions/ActivityModals.tsx`），几个页面共用的小组件与接口类型放共用文件（如 `reviews/ReviewFormParts.tsx`、`reviews/review-types.ts`）。这类搬动只移文件、补导入导出，不改逻辑，与上一条的拆法分开提交。
   - **页面按业务概念分目录**（`src/features/`，与后端领域划分一致）：`projects/`（项目列表与详情、项目集、新建活动）、`executions/`（活动的执行链时间线、评审准备编辑与客观数据录入、专家打分台、进度监控与结果页）、`reviews/`（评审列表与详情、评分模型面板）、`tasks/`（任务派发台）、`experts/`（专家库）、`rubrics/`（评分模型工作台）、`stages/`、`review-kinds/`、`dashboard/`（工作台待办与结果看板）、`admin/`（系统管理与审计）、`auth/`（登录与改密码）。一个页面用到的弹窗放在页面所在目录；别的目录要用时跨目录导入，不为此复制一份。
   - **页面经 `src/api/` 调接口，类型从用例推出**：`src/api/` 按业务分模块（`account`、`admin`、`projects`、`executions`、`reviews`、`rubrics`、`tasks`、`catalog`、`dashboard`、`inbox`、`experts`），每个接口一个函数，页面只调这些函数，不直接写网址、不直接调 `apiFetch` / `apiUpload` / `apiDownload` 或浏览器的 `fetch`（一致性检查第 23 条；例外两处：下载按钮 `DownloadButton.tsx` 收下载路径后自己调 `apiDownload`，前端错误回报 `error-report.ts` 直接用 `fetch`，免得回报失败又回报自己）。`src/api/` 里不写 `any`，拿不准的形状用 `unknown` 再收窄（第 24 条）。请求体用 `Body<'请求名'>`（`packages/contracts/src/requests.ts` 的 `Req` 里同名 zod 结构的输入类型，与服务端校验同一份；各请求体按接口分区写在 `requests/` 下，`Req` 把各分区合并，`tests/requests.test.ts` 检查分区之间没有重名、每个分区都并进了 `Req`），查询参数用 `QueryParams<'请求名'>`；返回值类型不手写，用 `UseCaseResult<typeof 用例函数>` 从 `packages/application` 对应用例的返回值推出，服务端改了返回内容，前端编译即报出所有用到的地方。前端对 `packages/application` 只许 `import type`，且只在 `src/api/` 里引用，打包时不会带进服务端代码（一致性检查第 22 条）。下载按钮收 `src/api/` 给出的下载路径（如 `executionExportPath`）；长任务的发起接口返回 `{ job }`，结果经 `src/api/jobs.ts` 的 `waitForJob<结果类型>` 取得，结果类型同样从用例推出。页面需要的局部形状从这些类型取（`Pick`、`Omit`、`['字段']`），不另抄一份接口。
   - **弹窗、提示条与确认框用共用组件**（`src/components/`）：弹窗一律用 `Modal`（标题、关闭按钮、可滚动内容区与可选底部按钮栏；按 Esc 关闭，叠着几个时只关最上面一个；点遮罩不关闭，免得误点丢掉填了一半的表单；正在提交时传 `closeDisabled`；打开时焦点移进弹窗、Tab 在弹窗内循环、关闭后焦点回到原处；叠放与焦点循环的规则在 `dialog-stack.ts`，配单测）。出错、成功、说明、提醒四种提示条用 `Notice`，操作结果用 `Feedback` 类型存、`FeedbackNotice` 显示。需要用户确认的操作用 `useConfirm()` 给出的 `confirm` / `confirmWithReason`（需要填原因的，如废弃评审），不用 `window.confirm` / `window.prompt`；危险操作的确认框焦点默认在「取消」上。应用内跳转时的「未保存修改」询问必须同步返回，仍用浏览器自带的确认框（`src/lib/unsaved.ts`）。表格里的行内错误、列表区的「加载失败」占位不属于提示条，不在此列。
   - **有筛选或搜索的列表只认最后一次请求**：筛选连续切换时多个请求同时在路上，先发的晚到会把旧结果盖到新筛选上。这类列表用 `src/lib/latest-query.ts` 的 `useLatestQuery(load, deps, { initial, errorText })`：每次加载取消上一次（`AbortController` 的 `signal` 经 `src/api/` 函数的选项传给浏览器），只有最后一次的结果、错误与「加载中」结束会写回页面，页面卸载时取消进行中的请求；被取消的请求不算出错。返回的 `error` 已按 `errorMessage` 转好，列表处显示。字典等只需取一次的数据不放进列表加载里。详情页按路由整页重建，不在此列。

---

## 4. 部署拓扑与演进定位

- **原型运行期（`only-review` 默认开箱即用）**：`bun run dev` 同时启动 Vite 前端开发服务器（`WEB_PORT` 默认 3000 端口）与 Bun 原生 Hono `/api/v1`（`API_PORT` 默认 3001 端口，Bun 1.4+ + SQLite WAL + 嵌入式 Worker），生产则由 `bun run start` 单进程托管 `dist/` 与 `/api/v1`，Excel 解析与出分全流程同步闭环，无需启动外部队列、Python 或 Docker 即可完成开发与演示验证。
- **生产兼容演进**：保持 `RepositoryContext` 异步仓储抽象，完整兼容后续切换至 `DB_DRIVER=postgres`（PostgreSQL 17）与独立 `Bun` API 进程。

## 5. 业务流程的结构

### 5.1 流程的组织

业务模型中的流程按以下结构组织：

- **任务的层级**：研发管理、环节、任务都是任务，可以嵌套，最下一级由元任务搭建；研发管理下的五个任务是环节，项目所处的环节就是它正在进行的那一个。
- **主线**：立项、日常管理、初验、终验、交付依次进行；环节内的任务、任务内的元任务也有先后，但前一个没有完成不拦截后一个，只提示。
- **平行**：月报检查不属于某个环节，从项目立项开始，只要项目处于进行中就一直持续，直到项目已交付或研发中止结束，与主线同时进行；初验测试与初验评审也同时进行。能力与成果库独立于交付流程，不作为交付环节的并行子任务。
- **屏障**：每个环节的结束是一道屏障（Barrier），即业务模型中「进入下一个环节的条件」。核心结束点须由业务管理员显式确认，项目通过屏障才进入下一个环节；屏障之内的整改、复测、再评不影响屏障之外。拦截只发生在屏障与评审实施的前提条件上；收入稽核、测试实时成绩等检查结果作为评审依据，不构成自动屏障。
- **中止**：未立项或研发中止的项目停在当时的位置，不再进入后续环节；立项退回、立项撤回与研发中止均记为不可撤销的终止登记（`ProjectTermination`），评审结果本身不中止项目，不在流程中另设分支。
- **元任务与三段**：元任务是定义好的一项工作，写明执行人员、资料清单、完成条件与通知，业务管理员可以修改或新增。评审与检查类任务分准备、实施、确认三段，三段固定，各段之下是预设的元任务，组织任务时可以照预设创建，也可以挑选、增删。任务的规则（前提条件、次数、分数上限、屏障）挂在段与评审模型上，不挂在元任务上，所以增删元任务不改变规则；任务开始后所用的元任务与评审模型不再改变。
- **资料**：资料都由外部以文件或链接提供，两者同等对待；元任务的资料清单分提供与引用，后面的元任务引用前面已提供的资料，跨环节的关系落在引用上，不另画资料流。文件提供后不变，链接指向的内容可能被修改，因此评审依据的材料与签字材料宜用文件。

### 5.2 AI 的位置

- 评分模型：上传 Excel 评分表，由 AI 解析成评分模型，业务管理员检查、确认后才能使用。
- 执行：打分、录入、汇总与判定全部按确认后的规则确定性计算，不由 AI 临时判断。
- 本版不提供面向其他应用的 AI 访问出口。
- 以后可以把准备与确认中的事务性元任务交给 agent 执行；评审打分与结果确认仍由人完成。

## 修订记录

本文正文写目标架构，与现有实现不同处写明「现状」，不标注版本。以下是原文头部的版本说明，保留作为设计演进的索引（其中说的「标注」指旧版正文里的版本字样）；逐次改动见 `DOC-08-IMPL-PLAN` 与 git 记录。

- **2026-12-31（五域解耦架构设计）**：§1.1 与 §1.2 确立五个解耦应用域（① 项目与组织底座、② 研发过程任务调度引擎 + `REVIEW`/`CHECK`/`AFFAIR` 挂载执行器、③ 能力与成果资产库、④ 事件驱动通知与待办中心、⑤ 只读看板与 AI 决策分析），引入 `TaskExecutor` 契约、窄仓储端口与 `DomainEventBus`；§2.1 更新不可撤销的 `ProjectTermination`、成果归集即交付及月报检查覆盖全部已立项且进行中的项目；§2.3/§2.4 明确评审确认归属 `ReviewRound` 自身及 `review_item` 取代旧 `activity` 的目标方案，统一「评审准备 / 准备中」术语；§5.1 同步月报范围、Barrier 与交付解耦。
- **2026-12-29（评审会）**：新增 §2.4a 评审会与日程：开评须先排日程，日程与评审会的状态由那一次推出，通知与须重发，研发中止取消等开评的日程；§2.5 正式评审会的专家改为评审前挑选、各场共用。
- **2026-12-29（评审确认）**：§2.1 环节只认确认了的评审结果，研发中止的登记移出还没有开始的任务；§2.4 评审确认改为每一轮出分后确认，补充结果的可见性，已关闭已用到；§2.6 项目人员在确认后才看到结论与意见，打分中的明细只给业务管理员与领导。
- **2026-12-29（评审轮次）**：§2.1 结局改为由登记推出，评审结果不决定结局；§2.3 轮次结果只有通过与未通过，作废可以作废已出分的或还没有开评的筹备，打分不会中止，去掉中止；§2.4 评审项状态不再按环节区分、去掉研发中止，加已关闭；§2.6 状态分布同步；§5.1 中止的成因改为登记。
- **2026-12-29（建议性评审）**：§2.3 撤回改称作废，不受评审模型限制；§2.4 推出规则去掉已出意见、立项环节次数用尽改为次数用尽，再评不限建议性评审的次数，环节与结局只看决定性评审；§2.6 看板分布只算决定性评审，建议性评审另列。
- **2026-12-29（评审规则）**：§1.1 `review/` 的现状改为评审规则在 `review-rules.ts`；§2.3 评审规则改为评审引用评审模型、开评时记下，`rubric-core` 只按本次上限给出是否通过；§2.4 现状改为能否再评按评审规则。
- **2026-12-29（评审接入评审任务）**：§1.1 `tasks/` 的现状加上评审推出的元任务完成，`review/` 的现状加上一个评审任务一个评审。
- **2026-12-29（元任务）**：§1.1 `tasks/` 的现状加上任务项的状态推出、元任务的调整（`progress.ts`、`meta-tasks.ts`）；§5.1「不按时间推进」改写为按完成记录开始、前置任务按同一个项目判断。
- **2026-12-29（任务树）**：§1.1 `research/` 写明项目建立后不改项目集；`tasks/` 的现状加上项目集的任务树；`review/assignments/` 的现状写明评审分派改名。
- **2026-12-29（材料名录与材料集）**：§1.1 `materials/` 的现状加上材料名录与材料集的维护；§2 写明任务的材料清单按默认材料集复制。
- **2026-12-29（元任务模板）**：§1.1 `tasks/` 的现状加上元任务模板的维护。
- **2026-12-29（任务模板）**：§1.1 `tasks/` 的现状加上任务模板的维护；§2.1 写明评审种类即评审类的任务模板。
- **2026-12-29（评审模型）**：§1.1 `review/` 的现状加上评审模型的维护。
- **2026-12-29（环节）**：§1.1 与 §2.1 的现状改为五个环节固定、研发阶段目录退役，当前环节与结局暂由评审项的结果推出。
- **2026-12-28（本体三层）**：§1.1 增加本体的语义层、动作层、动态层与代码分层的对应：两套层各管一件事，名称不重叠，本体的一层可以落在几个代码层里。
- **2026-12-28（P7.3）**：领域层按模块重排：`skeleton/` 改为 `research/`，`activities/review/` 改为 `review/`，`tasks/` 改为 `review/assignments/`，用例层的评审分派移到 `assignments/`；§1.1 的对照表写明已重排，一致性检查第 11 条改为领域模块边界。
- **2026-12-28（目标架构）**：按业务模型、本体设计与新版需求改为目标架构：领域层按本体模块分子域，任务与任务种类的边界取代骨架与活动；§2.1 改为环节、结局与任务的推出；评审规则从评分模型移到评审模型；§2.3、§2.4 改为评审轮次与评审项状态、评审确认；§2.5 改为评审分派、回避与兼任冲突；§3 第 2、3 条改为人员上的角色与资料版本；与现状不同处写明「现状」。
- **2026-12-28**：新增 §5 业务流程的结构：流程的组织（任务层级、主线、平行、屏障、中止、元任务与三段、资料）与 AI 的位置，自业务模型移入。
- **2026-12-25（重新编号）**：本文由 DOC-02 改为 DOC-04；原 `DOC-00` 拆为业务模型 `DOC-01-BUSINESS-MODEL` 与本体设计 `DOC-02-ONTOLOGY-DESIGN`，本文的上游依据与引用随之改指，其他文档的编号同步顺延。
- **原文档版本说明**：v7.4（在 v6 上把 `rubric-core` 升级为通用评分模型：主观/客观 × 计分/通过/意见、加分、Excel 式公式引擎；v7.2 客观项改为录入应完成/已完成个数，可不适用；v7.3 评分模型只有内容、版本号与是否完成，修改、锁定与确认归评审，公式引擎加 `IFS` 与错误位置；v7.4 评审派生、再评规则归入评分模型、评审修改锁、废弃评审、确认时跑自动样例、开评先锁评审）
- **原实现状态说明**：标注「v6」的内容为 2026-12-13 业务对齐后的设计，已在 v6 第 1~6 步（P4.1~P4.6）全部实现。标注「v7」的内容（§2.2 及相关条目）为 2026-12-15 确认、2026-12-16 修订的设计：评分核心 3.0 与主观评分已在 P5.1 实现；客观数据录入（v7.2）已在 P5.2 实现；评分模型版本、评审内修改与确认、公式编辑与 AI 编译（v7.3）已在 P5.3 实现。标注「v7.4」的内容（§2.2 评分模型与评审、§2.3 第 2 点）已在 P5.4 实现。实施步骤见 `DOC-06` 阶段 P5。
- **2026-12-24（模型核对）**：§3 一致性检查分区新增 `ontology.ts`（第 29 条）。
- **2026-12-24（后）**：§1 第 1 条新增本体模型 `packages/ontology` 的分层位置与门禁。
- **2026-12-24**：§3 第 8 条注明 `DOC-02-ONTOLOGY-DESIGN` 正文写目标业务模型、每节标实施状态；对它的引用改为改写后的节号。
- **2026-12-19（后）**：全仓审查更新安全基线（登录限流、统一登录错误提示、`TRUST_PROXY_HOPS` 代理头门控）、批量仓储方法与查询次数守卫、再评策略位置及 500 行规则表述。
- **2026-12-19**：大组件的拆法一条补充评分模型页的 `rubrics/model/` 与两处共用的 `rubrics/baseline/`。
- **2026-12-18（后）**：§2 评分模型与评审一行改写为基线设计（已实施）；加锁顺序、长任务的同步检查、测试支撑与评分模型面板的说明去掉修改锁。
- **2026-12-18**：§2 评分模型与评审一行注明已确定改为基线设计，实施见 `DOC-08-IMPL-PLAN` 阶段 P6。

> AI生成
