# foliover — 系统设计与架构文档（ARCH）

> **文档编号**：DOC-04-ARCH
>
> **上游依据**：业务模型 `DOC-01-BUSINESS-MODEL` $\cdot$ 本体设计 `DOC-02-ONTOLOGY-DESIGN` $\cdot$ 业务需求 `DOC-03-PRD`
>
> **下游承接**：接口契约 `DOC-05-API` $\cdot$ 数据持久化 `DOC-06-DB` $\cdot$ 智能体与规则编译 `DOC-07-AI-HARNESS` $\cdot$ 界面设计 `DOC-09-UI-DESIGN` $\cdot$ 公共能力 `DOC-10-COMMON-CAPABILITIES` $\cdot$ 实施排期 `DOC-08-IMPL-PLAN`
>
> **文档定位**：分为**第一部分「系统设计」**（阐述设计思路、设计原则与系统要求）与**第二部分「架构设计与关键机制」**（阐述架构边界、核心运行流程以及逐一承接设计原则的关键技术机制）。业务规则以 `DOC-01` / `DOC-02` 为准，SQL DDL 见 `DOC-06`，HTTP 细节见 `DOC-05`，界面交互见 `DOC-09`，部署与运行指南见 `tutorial.md` 与 `README.md`。

---

## 第一部分：系统设计

### 1.1 设计思路

foliover 面向纯内网科研项目管理，核心不是一套通用的 CRUD 表单，而是围绕研发管理本体组织的确定性协作系统。系统设计遵循四条主思路：

1. **以本体与业务事实为中心**：
   - 领域模型、持久化存储、站内通知、权限裁剪与前端展示共享同一套本体概念（`DOC-02-ONTOLOGY-DESIGN`），避免各层各自发明别名并靠胶水代码互相转换；
   - 一次业务推进（发布要求、评审开评与出分、确认结论、终止或交付）是同一件业务事实，在存储上按本体对象与坐标直接落盘，在交互上分别呈现为个人待办/通知与不同范围的进展履历。
2. **编译期 AI 与执行期确定性计算分离**：
   - AI 只介入高熵、非结构化的前置编译与只读分析（如外部 Excel 评分表解析、异名表头映射、只读看板风险分析），输出必须经结构校验与人工确认；
   - 评审打分、客观项公式求值、总分截断、通过判定与状态推进 100% 由确定性纯函数计算，不依赖模型临场判断。
3. **服务端裁决安全与一致性，前端承接轻量计算与展示**：
   - 权限范围过滤、盲评隔离、未确认结果屏蔽、专家匿名化与事务一致性全部在服务端完成；
   - 服务端通过批量装载与游标流减少冗余 SQL，脱敏后的安全数据交由前端做轻量缓存与本地筛选，兼顾响应速度与边界安全。
4. **纯内网低运维基线**：
   - 统一 Bun 运行时，默认支持零外部中间件的 SQLite 单进程开箱运行，同时通过异步仓储抽象平滑切换至 PostgreSQL 17 生产部署。

### 1.2 设计原则

1. **四层单向依赖倒置**：
   - 依赖方向严格单向收敛：接口层 $\rightarrow$ 应用编排层 $\rightarrow$ 领域核心层 $\leftarrow$ 基础设施层；
   - 领域核心、评分计算内核、本体宣告与公共数据交换层均保持零 Web 框架与零数据库驱动反向依赖（具体包与目录映射见 §2.1）。
2. **五个应用域解耦与窄端口**：
   - 在纵向四层之外，按业务内聚横向切分为 5 个应用域（项目与组织底座、研发过程任务调度引擎、能力与成果资产库、通知与待办中心、只读看板与 AI 分析），仓储接口按域拆分为窄端口，防止用例越界耦合。
3. **推出值不落派生列**：
   - 项目的当前环节与结局、任务/任务项状态、评审项状态、材料齐缺与能力可用性均由领域纯函数按事实记录实时推出，不手工修改、不另存易漂移的冗余状态列。
4. **三域分层约束（构造即正确）**：
   - 不同性质的问题在对应层用最直接的机制解决，不把所有约束都堆进事后检查脚本：

   | 约束域            | 管辖范围                                                                       | 约束手段                                                                                                                               |
   | :---------------- | :----------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------- |
   | **业务域**        | 研发实体、状态流转、兼任冲突、评审/检查/交付规则、业务事实坐标                 | **本体逻辑 + 编译期类型 + 领域不变量**：事务入口纯函数拒绝非法状态；业务事实发射器按本体对象做判别联合类型，编译期强制提供对应坐标。   |
   | **技术 / 配置域** | 认证安全、脱敏、请求与文件边界、日志、时间精度、系统运维配置（账号/模型/模板） | **技术规则与运行时契约**：Zod 边界校验、数据库防篡改触发器与唯一索引、确定性脱敏策略；全局运维配置留痕与业务本体显式分立。             |
   | **Repo 域**       | 跨包依赖方向、代码格式、单文件长度、本体文档与模型清单核对                     | **最薄静态底线**：`pre-commit` 与 `check:consistency` 只守类型系统管不到的跨文件静态结构，凡能用类型或运行时契约解决的问题不堆入脚本。 |

### 1.3 系统设计要求

| 维度           | 必须满足的系统要求                                                                                                                      |
| :------------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| **安全与盲评** | 角色与能力单一定义；系统管理员对评审分数、评分模型及检查敏感结论完全盲视；打分期间专家互不可见；项目人员仅在评审确认后见结论与意见。    |
| **事务一致性** | 评审轮次分支链表、评审基线冻结、客观数据冻结与不可撤销终止均须在单事务内按固定加锁顺序串行执行，并由存储层部分唯一索引兜底。            |
| **不可篡改**   | 轮次、打分、资料版本、终止登记与审计日志只追加不修改；作废仅做标记并保留原始记录；审计日志由数据库触发器防修改、防删除。                |
| **双栈同构**   | SQLite 与 PostgreSQL 共用同一套仓储端口与行映射契约，表结构、索引、UTC ISO 时间格式与测试套件在双库上保持一致。                         |
| **性能与缓存** | 列表与详情查询次数为常数级（无 N+1、列表不读大 JSON 快照）；前端缓存仅用于低频目录与允许短延迟的动态流，强状态流转页默认不进 TTL 缓存。 |
| **工程可维护** | 前后端接口类型从契约与用例单一推导；业务代码统一受单文件 500 行上限守卫；离线内网可用，无外网 CDN 依赖。                                |

### 1.4 系统级核心业务主流程

下图承接 `DOC-01-BUSINESS-MODEL` 展示系统的端到端业务流转（纯业务与系统领域视角，具体技术实现流程见第二部分 §3）：

```mermaid
flowchart LR
  subgraph Main["研发管理主线（按项目集与五个环节推进）"]
    PS["建立项目集与项目"] --> Tree["生成任务树与材料要求"]
    Tree --> Work{"环节内业务推进"}
    Work -->|"评审"| Rev["准备 · 专家打分 · 出分 · 评审确认"]
    Work -->|"检查"| Chk["月报 · 初验测试 · 成果检查 · 确认"]
    Work -->|"线下事务"| Aff["办理步骤 · 结论登记"]
    Rev & Chk & Aff --> Gate{"环节结束点汇合"}
    Gate -->|"全部通过"| Next["进入下一环节 / 成果归集交付"]
    Gate -.->|"异常终止"| Halt["不可撤销终止（退回 / 撤回 / 研发中止）"]
  end

  subgraph Cross["并行沉淀与多视角观测"]
    Asset["能力与成果库（任意阶段独立登记与版本血缘）"]
    Obs["待办 · 站内通知 · 按角色隔离的进展动态与决策看板"]
  end

  Work -.->|"可选沉淀"| Asset
  Rev & Chk & Aff & Next & Halt -.->|"同一业务事实多视角呈现"| Obs
```

---

## 第二部分：架构设计与关键机制

### 2.1 四层依赖边界与五应用域划分

```text
┌───────────────────────────────────────────────────────────────────────────────┐
│ 1. 边界接入层 (Interface)                                                     │
│  • 无侧栏沉浸式前端（AppShell / CommandPalette / src/lib/data-engine）        │
│  • Hono REST 网关（Cookie/Bearer · Origin CSRF · Zod 边界 · 能力守卫）        │
├──────────────────────────────────────┬────────────────────────────────────────┤
│                                      ▼ 调用按域划分的用例与窄端口              │
│ 2. 用例编排与数据访问层 (Application & Harness)                               │
│  • 事务协调（runInTx）· 数据访问（EntityLoader / CursorFeedLoader）· 长任务    │
│  • 双轨事实发射（emitWorkflowFact / emitGovernanceFact）· DomainEventBus      │
│  • 5 应用域窄端口用例 · packages/agent-harness（只读编译与看板分析）           │
├──────────────────────────────────────┬────────────────────────────────────────┤
│                                      ▼ 执行纯领域逻辑（零外部依赖）            │
│ 3. 核心领域层 (Domain & Core)                                                 │
│  • ① 底座     : people/ · research/ · materials/                              │
│  • ② 调度引擎 : tasks/（TaskExecutor · TaskItemConclusion · Barrier）         │
│                 └── 挂载执行器：review/（+ rubric-core）· check/ · AFFAIR     │
│  • ③ 能力库   : capability/（单向只读感知来源项目状态）                       │
│  • ④ 通知服务 : notifications/（订阅 DomainEventBus 派发通知与待办聚合）      │
│  • ⑤ 公共内核 : common/（permissions · audit-policy · audit-translator）      │
├──────────────────────────────────────▲────────────────────────────────────────┤
│                                      │ 实现窄仓储与网关端口（Adapters）        │
│ 4. 基础设施与公共数据交换层 (Infrastructure · Persistence · packages/data-io) │
│  • SqliteRepository / PgRepository（行锁 · 部分唯一索引 · 防篡改审计）        │
│  • packages/data-io（JSON 安全原语 · 表格探针 / DuckDB / ExcelJS / AI 路由）  │
│  • BlobStorage（SHA-256 内容寻址）· Argon2id / AES-256-GCM · pino 事件日志     │
└───────────────────────────────────────────────────────────────────────────────┘
```

#### 五个应用域边界对照

| 应用域                       | 包含子域                                            | 职责边界                                                                                     | 依赖约束                                                                  |
| :--------------------------- | :-------------------------------------------------- | :------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------ |
| **① 项目与组织底座**         | `people/`、`research/`、`materials/`                | 人员/角色/专家组、项目集/项目/不可撤销终止登记、材料名录/清单与资料版本托管                  | **零业务反向依赖**，不引用调度引擎、执行器、能力库与看板                  |
| **② 研发过程任务调度引擎**   | `tasks/` + 挂载执行器 `review/`、`check/`、`AFFAIR` | 任务树、元任务三段结构、前置依赖、环节 Barrier 与 `TaskItemConclusion`；按任务种类挂载执行器 | `tasks/` 只依赖底座与 `TaskExecutor` 契约，不反向引用具体执行器与评分内核 |
| **③ 能力与成果资产库**       | `capability/`                                       | 能力清单、能力目录、无环血缘关系、成果目录与可用性推出                                       | 单向只读依赖 `research/`（项目状态摘要），完全解耦于任务树与交付流程      |
| **④ 通知与待办中心**         | `notifications/`                                    | 订阅 `DomainEventBus` 派发站内通知并按角色聚合待办                                           | 仅通过领域事件与窄端口接收业务事实，业务用例不直接写通知表                |
| **⑤ 只读看板与 AI 决策分析** | `dashboard`（用例）+ `agent-harness`                | 整体统计、单项目时间线、领导只读视图与 AI 增强分析                                           | **纯只读聚合**，仅依赖只读查询端口，不改变任何业务状态                    |

#### 本体三层与代码分层的对应

| 本体层 | 内容                   | 代码承载                                                                               |
| :----- | :--------------------- | :------------------------------------------------------------------------------------- |
| 语义层 | 对象、属性、关系、状态 | 领域层类型与状态定义、基础设施层表结构与仓储                                           |
| 动作层 | 逻辑与动作             | 推出值、不变量与前提条件在领域层；权限、事务、事实留痕与事件编排在用例层               |
| 动态层 | AI 辅助决策            | `packages/agent-harness`，经用例层调用，只读语义数据，写操作一律回流至动作层与人工确认 |

`packages/ontology` 作为独立宣告包描述本体三层与 `implementedBy` 映射，不执行业务逻辑，与领域层同样禁止引用框架与数据库驱动。

---

## 3. 关键系统机制（与第一部分原则/要求对照）

下表列出第一部分确立的设计思路、设计原则与系统要求分别由哪项关键机制落地：

| 对应的设计思路 / 原则 / 要求                    | 落地的系统机制                                                                                  |
| :---------------------------------------------- | :---------------------------------------------------------------------------------------------- |
| 以本体为中心 + 双栈同构 + 不可篡改要求          | **§3.1 本体对齐的数据存储设计**（三类存储分层、去多态化、正式列 + 受控 JSON、文件与结构分离）   |
| 编译期 AI 与执行期确定性分离 + 推出值不落派生列 | **§3.2 确定性评分计算内核**（无 `eval` 公式引擎、十进制舍入、乐观并发基线）                     |
| 五应用域解耦 + 事务一致性要求                   | **§3.3 并发一致性、锁顺序与任务执行器**（分支链表部分唯一索引、固定锁顺序、`TaskExecutor`）     |
| 以本体与业务事实为中心 + 三域分层约束           | **§3.4 业务事实存储、统一通知与确定性脱敏**（双轨发射、同事务事件通知、四角色脱敏裁决矩阵）     |
| 服务端裁决安全、前端轻量计算 + 性能与缓存要求   | **§3.5 数据交换、批量装载与前端缓存**（`data-io`、`data-access`、`data-engine` 及缓存克制边界） |
| 安全与盲评 + 不可篡改要求                       | **§3.6 安全、盲评与 IO 边界**（认证/CSRF/代理头、双层权限、内容寻址与请求体上限）               |
| 纯内网低运维 + 工程可维护要求                   | **§3.7 长任务、可观测性与前端类型边界**（`long_job`、事件日志与追踪号、`src/api/` 单一推导）    |

### 3.1 本体对齐的数据存储设计

持久化层不采用“万能多态表 + 事后拼装”的做法，而是直接按本体对象边界与数据生命周期设计存储模型（具体 DDL 与迁移见 `DOC-06-DB`）：

1. **三类数据生命周期与存储边界**：
   - **模板表（复制即独立）**：任务模板、元任务模板、评审模型、评分模型初始基线、材料集；创建项目集或选用时整份复制为实例快照，此后修改模板绝不反向影响已有项目集。
   - **共享目录表（按 ID 引用、全局生效）**：人员与账号、专家组、材料名录、能力与成果目录；跨项目集直接引用，修改后立即对全局可见。
   - **项目集事务表（按 5 域物理隔离）**：项目集、项目、任务树、评审轮次、检查轮次与记录、任务项结论、项目终止登记；外键边界严格对齐应用域，禁止跨项目集耦合。
2. **「正式列 + 受控 JSON 扩展列 + 只追加事实表」混合范式与取舍**：
   - **为什么不把所有属性塞进 JSON，也不全做成 EAV 键值对**：凡用于过滤、排序、聚合统计或唯一约束的字段（如 `project_set_id`、`project_id`、`final_score`、`outcome`、`lifecycle_status`）必须做成**正式列并建索引**；新增查询**禁止在 SQL 中查 JSON 内部**（避免 SQLite 与 PostgreSQL 出现两套方言；历史遗留的 `dashboard` / `projects` 4 处 `review_rule_json` `nature` 查询视作待收敛例外）。
   - **受控 JSON 扩展列（Schema-on-Write）**：`task_template.config_json`、`task.config_json`、`task_item_conclusion.detail_json`、`capability.metadata_json`、`achievement.metadata_json` 等低频扩展结构，读写基元（`parseJsonWithSchema` / `mergeJsonPatch`）已收口在 `packages/data-io/json`，供业务写点按需逐步接入强 Schema 校验。
   - **大快照列与列表摘要物理分离**：评审执行的评分模型快照、SOP 与材料快照单份可达数十 KB，列表与看板查询一律走不含快照列的摘要查询，仅在详情页按单节点读取。
3. **去多态化设计（为什么拆散 `confirmation` 与 `activity` 万能表）**：
   - 早期通用 `confirmation` 与 `activity` 表通过 `(target_type, target_id)` 多态关联，导致数据库外键失效、单表承担 10 种业务语义、查询充斥分支判断；
   - 重构后拆为领域自持列与专用表：评审确认归属 `review_execution` 自身、月报轮次确认归属 `check_round` 自身、任务项结论独立存于 `task_item_conclusion`、不可撤销终止独立存于 `project_termination`、`review_item` 取代旧 `activity` 与 `review_activity_spec`，让外键约束与部分唯一索引重新在数据库层生效。
4. **结构化数据与二进制文件分离 + 双栈同构**：
   - 关系库只存文件元数据与逻辑路径（`storageUri` 统一 `/` 分隔），二进制文件经 `BlobStorage` 按 SHA-256 内容寻址去重存于本地文件系统 `STORAGE_ROOT`，避免大 BLOB 拖垮备份与 WAL；
   - SQLite（`bun:sqlite` WAL）与 PostgreSQL 17（`postgres.js`）共享同一套仓储端口、领域行映射器（`row-mappers.ts`）与补丁构造器（`UpdateBuilder`），仅在 `RowCodec` 层封装方言差异（ISO 8601 UTC 时间转换、`jsonb` 单次编码读写），由列结构快照（`structure-snapshot.json`）与双库测试套件守卫同构。

### 3.2 确定性评分计算内核（`packages/rubric-core`）

评分模型的业务含义与规则见 `DOC-02-ONTOLOGY-DESIGN` §9.1–§9.2；技术内核只关心结构校验、公式求值与确定性汇总，不感知评审规则、轮次与环节：

- **无 `eval` 公式引擎**：自研分词与递归下降解析器，支持 Excel 语法、`IFS`/`IF` 等内置函数与中文指标名，设长度与嵌套深度上限；编辑期即时做语法/名称/类型检查，确认与开评前按自动样例试算拦截除以零或越界。
- **十进制精度保障**：所有得分经 `roundHalfUp` / `roundHalfUp2` 按 15 位有效数字消误差后十进制 Half-Up 舍入，避免浮点累加与负数舍入偏差。
- **计分方式注册表**：按 `method`（`EXPERT_SCORE` / `EXPERT_PASS` / `EXPERT_COMMENT` / `OBJECTIVE`）分派校验、表单描述与汇总算法；客观数据在准备期录完并按当前快照计算存盘，开评冻结后出分直接读取、不重算。
- **基线乐观并发**：评分模型基线通过修订号 `revision` 做乐观锁（冲突回 `409 VERSION_CONFLICT`），不设人工编辑锁；确认绑定 `confirmedRevision`，开评时冻结评审基线并写入当次 `scoreCap`。

### 3.3 并发一致性、锁顺序与任务执行器

评审轮次、日程与任务调度的业务语义见 `DOC-02-ONTOLOGY-DESIGN` §3.2–§3.3 与 §9.3；并发一致性由以下机制保证：

1. **分支链表存储约束（SQLite 与 PostgreSQL 同构）**：
   - 轮次（`review_execution`）归属 `review_item`（旧表 `activity` 与 `review_activity_spec` 已退役），通过部分唯一索引保证：每个评审项在根位置及同一父轮次之后至多一个未作废轮次，同时至多一个进行中（准备中/打分中）轮次；
   - 作废只允许作废主链最后一个未作废轮次（打分中不可作废，只可更换专家），作废仅做标记并保留原记录。
2. **统一加锁顺序（防死锁）**：
   - 涉及评审与基线的写事务统一按 `review` $\rightarrow$ `rubric` $\rightarrow$ `rubric_baseline` $\rightarrow$ `review_item` $\rightarrow$ `review_execution` 顺序加锁，确保开评、基线修改、换人、出分与确认互斥且不成环。
3. **`TaskExecutor` 挂载契约**：
   - 调度引擎 `tasks/` 通过统一生命周期钩子（`onTaskCreated`、`onProjectJoined`、`onProjectRemoved`、`onProjectHalted`、`onTaskDiscarded`）与进度推导钩子（`deriveProgress`）驱动 `REVIEW` / `CHECK` / `AFFAIR` 执行器；
   - 项目终止登记（`project_termination`，全部不可撤销）写入时经 `onProjectHalted` 同事务作废准备中轮次、关闭未终结评审项、取消待开评日程并移出未开始任务。

```mermaid
flowchart TB
  Sched["tasks/ 调度引擎"] -->|"onTaskCreated / onProjectJoined"| Exec{"TaskExecutor 分派"}
  Exec -->|"REVIEW"| Rev["review/ 执行器（review_item · review_execution）"]
  Exec -->|"CHECK"| Chk["check/ 执行器（check_round · check_record）"]
  Exec -->|"AFFAIR"| Aff["affair 执行器（task_item_conclusion）"]
  Rev & Chk & Aff -->|"deriveProgress / 结论事实"| Sched
  Sched -->|"exitTaskIds Barrier"| Stage["explainProjectStage 推出当前环节"]
  Halt["project_termination 写入"] -->|"onProjectHalted"| Exec
  Halt -->|"移除未开始 task_item"| Sched
```

### 3.4 业务事实存储、统一通知与确定性脱敏

研发过程的发布、执行、通知与审计是同一件业务事实在不同视角下的呈现，设计上围绕**「双轨强类型事实 → 同事务同源通知 → 确定性角色裁剪」**收口：

1. **双轨发射边界（`packages/application/src/workflow-fact.ts`）**：
   - **业务域 `emitWorkflowFact`**：通过 TypeScript 判别联合类型按本体对象层级编译期强制坐标——项目级对象（`Project` / `ProjectTermination` / `ReviewRound` / `ReviewItem` / `Score` / `Material` / `CheckRecord`）必填 `projectId`，项目集/任务级对象（`ProjectSet` / `Task` / `MetaTask` / `Review` / `CheckRound`）必填 `projectSetId`，资产库级对象支持可选来源项目坐标；载荷显式分为 `{ public, sensitive? }`；
   - **技术/配置域 `emitGovernanceFact`**：专用于账号、AI 模型、系统参数、模板目录与备份维护等无项目归属的全局配置变更（本体动作、对象与坐标恒为 `null`），不污染业务本体；
   - **零 SQL 坐标落盘**：仓储写入（`extractAuditCoordinates`）直接按写入方提供的显式坐标落盘 `business_audit_log`，淘汰 SQLite/PG 双栈 17 表反查胶水。
2. **统一通知机制与架构取舍（`DomainEventBus` + `sys_notification`）**：
   - **为什么采用同事务同步派发而非外部 MQ**：本系统面向纯内网单机/中小规模团队（单次事务通知接收人通常在个位数至数十人），在 `runInTx` 内经 `DomainEventBus` 同步写入 `sys_notification` 可保证**业务状态、审计事实与站内通知强一致（同生共死、不丢不重）**，避免引入外部消息队列与 Outbox 补偿的运维复杂度；
   - **同源事实挂靠（`event_id`）**：`emitWorkflowFact` 先写入 `business_audit_log` 拿到自增 `eventId`，再同事务透传给 `publishDomainEvent` 写入 `sys_notification.event_id`；通知表自身只维护个人收件箱状态（接收人、分类 `category`、跳转路由 `targetUrl`、已读态），不重复拷贝大段业务快照；
   - **接收人解析与防骚扰规则**：按业务范围解析接收人（项目负责人、项目全员、分派专家、活跃业务管理员），统一执行去空、去重，并默认排除当前操作人本人（仅在特定强提醒场景显式 `includeActor: true`）；
   - **通知与待办（Inbox）的职责分离**：站内通知只记录「已发生的事件推送（只读已读/未读）」，我的待办（待打分、待出分、待确认、待办步骤）则由当前业务状态实时聚合推出，绝不把待办完成态硬塞进通知表。
3. **确定性脱敏裁决矩阵（`audit-policy.ts` + `audit-translator.ts`）**：
   读侧按四种观看者视角执行统一裁决，彻底替代散落的正则猜字段：

   | 观看者视角       | 范围隔离                 | `rawDetail` 事实投影                                        | 专家身份         | 未确认评审（`AFTER_CONFIRMATION`） |
   | :--------------- | :----------------------- | :---------------------------------------------------------- | :--------------- | :--------------------------------- |
   | `BIZ_ADMIN`      | 全局 / 项目集 / 单项目   | 完整合并 `{ ...public, ...sensitive }`                      | 真实姓名         | 可见                               |
   | `SYS_ADMIN`      | 全局 / 项目集 / 单项目   | 评审与检查类事件**确定性丢弃 `sensitive`**，仅保留 `public` | 匿名「评审专家」 | 可见（不含分值与结论）             |
   | `LEADER`         | 全局 / 项目集 / 单项目   | 不返回 `rawDetail`（`undefined`），仅看业务摘要             | 匿名「评审专家」 | 需已确认才可见（fail-closed）      |
   | `PROJECT_MEMBER` | SQL 下推仅限本人参与项目 | 不返回 `rawDetail`（`undefined`），屏蔽所有治理类事件       | 匿名「评审专家」 | 需已确认才可见（fail-closed）      |
   - **复合角色匿名化**：操作人同时具备多个角色（如 `EXPERT+MEMBER`）时，按 `actorRole.split('+')` 判定，只要含 `EXPERT` 且不含 `BIZ_ADMIN`，对非业务管理员一律匿名化；
   - **诚实的风险边界**：当前 `public` / `sensitive` 分区的正确归口仍依赖写入方纪律（确定性脱敏保证“按分区裁剪”，不自动纠正“分错区”）；除由 `ForbiddenPublicFactKey` 编译期禁键与 `SYS_ADMIN` Fail-Closed 集成测试守卫外，**显式约定：新增敏感业务事实字段时，须同步补充 `ForbiddenPublicFactKey` 枚举与 `audit-policy` 脱敏单测**；其余演进边界见 `DOC-10-COMMON-CAPABILITIES` §5.6。

```mermaid
flowchart LR
  UC["业务用例 runInTx"] -->|"编译期强制坐标"| WF["emitWorkflowFact"]
  Cfg["运维配置用例"] -->|"坐标恒为 null"| GF["emitGovernanceFact"]
  WF -->|"返回自增 eventId"| Log[("business_audit_log（fact_json）")]
  GF --> Log
  WF -->|"同事务透传 eventId"| Bus["DomainEventBus"] --> Notif[("sys_notification")]
  Log --> Proj["audit-policy + audit-translator"]
  Proj -->|"BIZ_ADMIN"| R1["public + sensitive"]
  Proj -->|"SYS_ADMIN"| R2["仅 public（丢弃 sensitive）"]
  Proj -->|"MEMBER / LEADER"| R3["无 rawDetail + 专家匿名 + 确认门控"]
```

### 3.5 数据交换、批量装载与前端缓存

详细组件 API、TTL 与演进边界见 `DOC-10-COMMON-CAPABILITIES` §2–§4、§5.5–§5.6；系统级职责与取舍如下：

1. **数据交换（`packages/data-io/`，零业务依赖）**：
   - `json/` 统一提供安全解析、PG `jsonb` 单次读取、Zod 扩展列校验/补丁合并与脱敏；
   - `spreadsheet/` 按「`xlsx-guard` 安全检查（防 Zip 炸弹与行列上限）→ `profiler` 结构探针 → 三级路由（Tier 1 自描述元数据 / Tier 2 `@duckdb/node-api` + AI 表头映射 / Tier 3 AI 语义抽取强制预览）→ `ImportPreview<T>`」处理全部 `.xlsx` 导入，前端 React 不直接解析 Excel。
2. **服务端批量装载与游标流（`packages/application/src/data-access/`）**：
   - `EntityLoader` 在单次请求内按需收集 ID、去重并走单次 `IN (...)` / `= ANY(...)` 缓存至请求内 `Map`；`CursorFeedLoader` 跳过无用 `COUNT(*)`（`skipCount`）并在权限过滤后精准推进 `nextCursor`，配合 `(project_set_id, id DESC)` / `(project_id, id DESC)` 索引避免额外排序；
   - 列表查询不读大 JSON 快照列，核心列表接口的查询次数保持常数级（由 `query-count.test.ts` 守卫）。
3. **前端轻量缓存与本地筛选（`src/lib/data-engine/`）**：
   - `DataCache` 提供同 URL 并发去重（in-flight dedup）、`epoch` 防陈旧回写、分级 TTL、写后按前缀自动失效与 401/登出全量清空；`DataPipeline` 在本地内存完成已脱敏安全数据的多维筛选与搜索（0 次 SQL）；`useDataView` 整合缓存、`AbortController` 竞态取消与游标分页；
   - **缓存克制原则**：浏览器内存缓存与服务端实时推出状态存在天然张力，因此仅缓存低频静态目录与允许短延迟的动态流/摘要（配手动刷新），评审打分、结果确认、任务树等强状态流转页面默认不进 TTL 缓存；写后失效与 `epoch` 防陈旧回写须由单元测试硬验收。

```mermaid
flowchart LR
  Xlsx[".xlsx 输入"] --> Guard["xlsx-guard"] --> Prof["profiler 探针"]
  Prof -->|"Tier 1"| M1["元数据直读"]
  Prof -->|"Tier 2"| M2["DuckDB（异名由 AI 映射表头）"]
  Prof -->|"Tier 3"| M3["AI 语义抽取"]
  M1 & M2 & M3 --> Prev["ImportPreview 确认"] --> Tx["runInTx 落库"] --> DB[("SQLite / PG")]
  DB --> DA["EntityLoader / CursorFeedLoader"] --> Pol["服务端权限与脱敏"]
  Pol --> Cache["DataCache（去重 · TTL · epoch）"] --> Pipe["DataPipeline（0-SQL 筛选）"]
  Tx -.->|"写后按前缀失效"| Cache
```

### 3.6 安全、盲评与 IO 边界

1. **认证、CSRF 与代理头**：
   - Argon2id（`Bun.password`）密码哈希；登录按来源 IP 限流（30 次/分钟）、连续 5 次错密锁定 15 分钟且统一错误提示；`HttpOnly; SameSite=Lax` Cookie 搭配内存 Bearer 降级通道，Cookie 写请求强制校验同源 `Origin` / `Referer`；禁用或改密即时吊销会话；
   - 仅当 `TRUST_PROXY_HOPS > 0` 时按从右往左第 N 跳读取转发头，默认只信任连接对端地址。
2. **双层权限与盲评隔离**：
   - 角色与能力唯一定义在 `packages/domain/src/common/permissions.ts`（`ROLE_DEFINITIONS`），路由以 `requireCapability` 放行，领域/用例以 `can` / `isScoreBlind` 判定，兼任冲突在领域层与事务入口拦截；
   - 评审打分中专家仅读写本人提交，结果看板对业务管理员与领导展示已提交专家的不署名明细（同组专家除外），系统管理员全程盲视。
3. **内容寻址文件托管与 IO 边界**：
   - 项目资料与附件经统一 `BlobStorage` 按 SHA-256 去重存于 `STORAGE_ROOT`，存盘前校验扩展名、大小与魔数，支持孤儿文件扫描清理；
   - 非上传请求体上限 5 MB，上传上限由 `MAX_REQUEST_BODY_MB`（默认 60 MB）与 `upload.maxSizeMb`（默认 50 MB）联合约束；生产静态资源流式输出并对带哈希资源设长缓存。

### 3.7 长任务、可观测性与前端类型边界

1. **异步长任务（`long_job`）**：
   - 评分模型 AI 调整、大表/AI Excel 导入、看板 AI 分析与手动备份统一走 `startLongJob`：同步前置检查后落库立即返回，后台脱离请求执行并每 20 秒刷新心跳，超时 90 秒判为中断（多实例安全），同对象同类型由部分唯一索引互斥（`409 JOB_IN_PROGRESS`），页面刷新可经 `GET /jobs/latest` 续接，已结束任务保留 7 天。
2. **可观测性与跨平台约定**：
   - 全链路 `X-Trace-Id` 贯穿事件式 `pino` 日志（敏感字段自动 `[REDACTED]`、反复告警按键限流）与前端错误边界回报（`POST /api/v1/client-errors`）；
   - 路径一律用 `pathe` 与 `isInside` / `resolveInside` 防穿越；所有接口时间统一 ISO 8601 UTC（SQLite 读出经 `sqliteTimeToIso` 补齐，前端统一经 `parseServerTime` 转本地时区）。
3. **前端架构边界与类型单一信源**（布局、视觉令牌与交互详见 `DOC-09-UI-DESIGN`）：
   - 路由、标题、权限与顶栏入口唯一定义在 `src/app/route-table.ts`；页面只按 `can` / `isScoreBlind` 控制展示，不直接比较角色字符串；运行时 UI 禁止暴露「元任务」内部抽象术语；
   - 页面只能经 `src/api/` 调接口（禁止 `any`）；请求参数复用 `packages/contracts` 的 Zod 推导类型，返回值通过 `UseCaseResult<typeof 用例函数>` 直接从 `packages/application` 推导（仅允许 `import type`）；
   - 非首屏页面经 `lazyPage` 按需加载并内置部署刷新兜底；源文件统一受 500 行上限守卫；分页流优先使用 `useDataView`，其余异步筛选查询使用 `useLatestQuery`。

---

## 修订记录

本文正文写当前系统设计与目标架构，不标注版本标签；逐次演进见 `DOC-08-IMPL-PLAN` 与 git 记录。

- **2027-01-02（系统设计与架构文档重整）**：按「上篇：系统设计（设计思路、设计原则、系统要求）+ 下篇：架构设计与关键机制」重构全文结构；以平实工程语言阐述「以本体与业务事实为中心」的设计思路与三域分层约束；补齐业务事实与数据流向图、同源通知与确定性脱敏边界、统一数据访问与前端缓存克制原则；删去与 `DOC-01`/`DOC-02` 重复的业务规则复述及与 `DOC-09` 重复的前端目录流水账。
- **2026-12-31（五域解耦架构设计）**：确立五个解耦应用域（底座、任务调度引擎 + 挂载执行器、能力资产库、通知中心、只读看板与 AI 分析），引入 `TaskExecutor` 契约、窄仓储端口与 `DomainEventBus`；同步不可撤销的 `ProjectTermination`、成果归集即交付、月报覆盖全部已立项且运行中项目、评审确认归属 `ReviewRound` 自身及 `review_item` 取代旧 `activity`。
- **2026-12-29（评审会）**：新增评审会与日程机制：开评须先排日程，状态由执行轮次推出，正式评审会专家评审前统一挑选、各场共用。
- **2026-12-29（评审确认）**：环节只认确认后的评审结果；评审确认改为每轮出分后确认；项目人员确认后见结论与意见。
- **2026-12-29（评审轮次与建议性评审）**：轮次结果收敛为通过与未通过；打分不中止，准备中与已出分主链末端可作废；建议性评审不限次数与上限，不决定环节与结局。
- **2026-12-29（评审规则、任务树与材料体系）**：评审规则从评分模型移至评审模型并在首次开评冻结；引入项目集任务树、元任务与材料名录/材料集/材料清单；评分模型与基线机制独立化。
- **2026-12-28（本体三层与目录重排）**：补充本体三层与代码分层的对应关系；领域层按本体子域重排（`research/`、`review/`、`review/assignments/`）。
- **2026-12-25（重新编号）**：由 DOC-02 改为 DOC-04；原 DOC-00 拆为 `DOC-01-BUSINESS-MODEL` 与 `DOC-02-ONTOLOGY-DESIGN`。
- **2026-12-18–24（安全、性能与评分基线）**：确立通用评分模型 3.0 与无 eval 公式引擎、评分基线乐观并发、登录限流与代理头门控、批量仓储查询守卫、500 行规则与本体一致性门禁。

> AI生成
