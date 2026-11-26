# foliover

> **项目定位**：面向企业纯内网私有化部署的研发项目全生命周期治理与评审平台，覆盖**关键节点评审**（立项、系统设计、初验、终验）、**日常研发管控**（月报防注水交叉核查）与**组织级能力成果治理**（全要素台账、血缘图谱与防重复建设查重）。
>
> **工程基线**：V1 阶段坚持**零 Python、零 Redis、零 DuckDB、零 LibreOffice、零外部 SSO** 的极致低运维基线——仅需 **Bun 全栈进程 + PostgreSQL 16/17 + 本地磁盘/MinIO** 即可在物理断网内网稳健运行；企业内部大模型统一通过标准 OpenAI 兼容协议（`base_url` + `api_key`）由内建**模型管理组件**接入并受 **Agent Harness** 护栏管控。

---

## 1. 核心架构理念与演进全景

### 1.1 四大核心架构支柱

1. **业务本体驱动（Ontology-First Modeling）**：
   以贯穿全生命周期的统一业务本体（`Objects` — `Links` — `State Machines` — `Domain Actions` — `Domain Events`）刻画业务语义，不依赖重型 OWL/RDF 框架，也不向领域层泄露物理数据库表细节。
2. **四层依赖倒置隔离（Strict Layer Isolation）**：
   严格遵循 `边界接入层 (Interface)` $\rightarrow$ `用例编排层 (Application & Harness)` $\rightarrow$ `核心业务本体层 (Domain & Ontology)` $\rightarrow$ `基础设施适配层 (Infrastructure)` 单向依赖规则，确保核心业务规则零外部框架耦合。
3. **人机同构（Human-AI Isomorphism）**：
   人类评审专家（V1）与 AI 辅助预审员（V2）在领域模型中抽象为同构评审提交主体，共享同一套评审单契约、校验器与 React 19 Schema 驱动动态表单（SDUI），AI 建议分与最终算分物理隔离。
4. **资产化规则与 Agent Harness 工程护栏**：
   所有评审表、动态评价口径与核查规则均沉淀为不可变版本的 `SkillPackage`（结构层 `schemaJson` + 语义层 `sopMarkdown`）；所有内部模型调用均收敛于 `@foliover/agent-harness` 之内，受动态模型路由、确定性校验自愈、权限门控、全链路追踪与离线回归评测护栏约束。

### 1.2 三阶段平滑演进路线图

| 演进阶段 | 核心业务目标 | AI / 模型能力边界 | 基础设施增量 |
| :--- | :--- | :--- | :--- |
| **V1（当前首期）**<br>人工评审闭环 + 基础支撑 + 配表副驾驶 | • 立项、系统设计、初验、终验四类静态文档评审（纯项目级上传、创建轮次时一次性锁定绑定、附件下载）。<br>• 背靠背盲评（`BlindScoring` $\leftrightarrow$ `Sealed` 两态）、纯粹算术均分 + 轮次自动折扣、文字意见汇总与导出、独立人工定论。<br>• 业务管理员“撤回特定专家意见 / 反封板撤回轮次”逃生舱。<br>• 可视化配表工作台 + 上传旧表/对话辅助改规则。<br>• 用户导入、双层权限、双轨日志、模型管理组件、字典配置、站内待办与自动双备份。 | **仅启用 `RUBRIC_COPILOT`**：管理员在模型管理组件配置内部 `Chat` 端点，基于标准 Tool Calling 辅助冷启动导入旧表与润色 `sopMarkdown`；**AI 绝不参与项目打分与审批**。 | **零新增中间件**：仅需 `Bun`（API + Worker）+ `PostgreSQL 17` + 本地磁盘/MinIO。 |
| **V2（AI 增强）**<br>多模态辅助预审与动态评价 | • 按需启用 Word/PPT 离线转 PDF（含 Noto CJK 字体与离线 `pdf.js` 防泄密水印预览），接入多模态文档解析提取文本、表格与架构图。<br>• AI 作为预审员输出带原文页码证据锚点的初评建议分。<br>• 引入动态评价政策规则包，辅助起草独立评价结论建议。 | **受控辅助预审 + 独立评价**：新增 `Vision` 视觉模型端点；激活 Harness 页码真实性校验器、HITL 专家改分采集与黄金样本回归门禁。 | 按需挂载离线 `LibreOffice` 与 `MinerU/Docling` 解析 Sidecar 容器。 |
| **V3（研发生态）**<br>日常研发管控与能力成果治理 | • 日常研发内容与月报自动检查评分（通过只读 MCP 对接 Git/工单系统防注水）。<br>• 基于轻量本体递进构建：① 能力全要素台账（生产方、归属方、交付形态、技术路线、依赖要求）$\rightarrow$ ② 血缘图谱 $\rightarrow$ ③ 权限感知混合检索与两阶段判重。 | **多源核查 + 资产抽取 + 语义判重**：新增 `Embedding` 向量模型端点；受 `domain_ontology.yaml` 与 `visibility_scope` 双重约束。 | 开启 PG `pgvector` 扩展并执行 V3 能力表增量迁移；挂载内网只读 MCP Server。 |

---

## 2. 按角色阅读导航（Quick Start Reading Guide）

无论你是人类工程师还是接入仓库的 AI 编程助手，请按角色优先阅读对应规范文档：

* **业务负责人 / PMO / 评审专家代表**：
  直接阅读 **[`01_prd.md`](docs/01_prd.md)**（DOC-01 业务需求与规则规格书），核对 7 条核心业务规则、双层角色权限边界与各工作台交互流程。
* **系统架构师 / Tech Lead**：
  优先阅读 **[`02_arch.md`](docs/02_arch.md)**（DOC-02）与 **[`06_impl_plan.md`](docs/06_impl_plan.md)**（DOC-06），把握四层依赖倒置规范、统一业务本体模型、支撑工程保障与 6 周里程碑排期。
* **后端全栈开发工程师**：
  按 **[`02_arch.md`](docs/02_arch.md)**（领域动作与不变量）$\rightarrow$ **[`03_api.md`](docs/03_api.md)**（接口契约与错误码）$\rightarrow$ **[`04_db.md`](docs/04_db.md)**（PostgreSQL DDL 与事务边界）的顺序自顶向下实现。
* **前端开发工程师**：
  重点阅读 **[`01_prd.md`](docs/01_prd.md)**（工作台交互）与 **[`03_api.md`](docs/03_api.md)**（共享 DTO 契约、`@foliover/rubric-core` 校验接口与 REST/SSE 协议）。
* **AI / 智能体工程师**：
  重点阅读 **[`02_arch.md`](docs/02_arch.md)**（统一业务本体）与 **[`05_ai_harness.md`](docs/05_ai_harness.md)**（模型动态路由、`SkillPackage` 双层规范与 Harness 五大工程护栏）。
* **运维 / SRE 工程师**：
  重点阅读 **[`02_arch.md`](docs/02_arch.md) 第 3 节与第 5.3 节**（内网安全、双轨日志、`postgresql-client-17` 自动双备份、健康探针与 Docker Compose 拓扑）。

---

## 3. 核心工程规范文档地图（Documentation Map）

本仓库设计文档严格遵循**关注点分离与单向依赖原则**，共由 **6 份正式定稿规范**组成，彻底消除了业务规则、边界接口、物理数据库表与智能体逻辑之间的跨层污染：

| 文档编号 | 文件名 | 抽象层级 | 核心涵盖内容 | 关键约束边界 |
| :--- | :--- | :--- | :--- | :--- |
| **DOC-01** | [`01_prd.md`](docs/01_prd.md)<br>业务需求与规则规格书 | **业务需求层**<br>(What & Why) | 建设背景、三阶段全景、7 条锁定业务规则、全局 RBAC + 上下文 ABAC 双层权限矩阵、端到端状态流转及 V1 六大工作台需求规格。 | 纯业务语言，零技术栈、API 或数据库实现细节。 |
| **DOC-02** | [`02_arch.md`](docs/02_arch.md)<br>系统架构与业务本体设计 | **架构与领域层**<br>(Architecture & Domain) | 四层依赖倒置架构、贯穿 V1 $\rightarrow$ V3 的统一业务本体（`Objects`、`Links`、`State Machines`、`Domain Actions`、`Domain Events`）、8 大内建支撑工程规范与内网部署拓扑。 | 核心本体层零外部依赖，**不包含任何物理表名或 SQL 语句**。 |
| **DOC-03** | [`03_api.md`](docs/03_api.md)<br>接口契约规格书 | **边界接入层**<br>(Interface Contract) | `/api/v1` REST/SSE 协议规范、Cookie + `Origin` 防伪约定、错误码字典、`@foliover/rubric-core` 共享 DTO 契约及 7 大模块全量接口清单。 | 严格以领域动作和 DTO 描述边界行为，**零持久化存储细节**。 |
| **DOC-04** | [`04_db.md`](docs/04_db.md)<br>数据持久化设计 | **基础设施存储层**<br>(Persistence & Storage) | 业务本体到 PostgreSQL 16/17 的映射、全库 4 大数据域（24 张表）DDL 与索引、`JSONB` 结构契约、领域动作原子事务边界、免 DuckDB 明细分析查询及存储布局。 | 专注物理落库、事务锁与存储布局，不涉及前端或 Prompt 逻辑。 |
| **DOC-05** | [`05_ai_harness.md`](docs/05_ai_harness.md)<br>智能体工程设计 | **智能编排层**<br>(AI & Harness) | 内部模型动态路由层、`SkillPackage` 双层资产规范、`@foliover/agent-harness` 五大工程支柱，以及 V1 配表副驾驶、V2 预审/动态评价、V3 月报核查与本体能力治理智能体设计。 | 严格受限于 `READ_ONLY` 与 `DRAFT_WRITE` 工具权限，不涉及建表 DDL。 |
| **DOC-06** | [`06_impl_plan.md`](docs/06_impl_plan.md)<br>研发实施与排期规划 | **工程实施层**<br>(Delivery Plan) | V1 6 周四里程碑（M0 $\sim$ M3）拆解、三轨并行研发路径、自动化质量门禁以及 V2/V3 平滑演进检查清单。 | 指导代码仓库初始化、任务排期与交付验收。 |

> **命名约定**：`docs/` 下正式文档统一采用 `{两位编号}_{小写英文简称}.md` 命名（如 `03_api.md`），编号与文档内的 `DOC-0X` 文档编号一一对应；文档之间以 `DOC-0X` 编号互相引用，与文件名解耦。
>
> **归档说明**：历史评审与架构决策演进记录不纳入 `docs/` 正式目录，**所有工程实现请一律以上表 6 份正式定稿文档为准**。

---

## 4. `foliover` 仓库目录与文档映射地图（Repository Map）

未来代码仓库采用 Bun Monorepo 组织，每个目录与上述设计文档建立一一对应的映射关系：

```text
foliover/
├── docs/                                   # 本套设计规范文档目录（DOC-01 ~ DOC-06：01_prd / 02_arch / 03_api / 04_db / 05_ai_harness / 06_impl_plan）
├── docker/                                 # [DOC-02 / DOC-06] 离线 Dockerfile（含 postgresql-client-17）与 docker-compose.yml
├── apps/
│   ├── web/                                # [DOC-01 / DOC-03] React 19 + Tailwind CSS + shadcn/ui 前端单页应用
│   │   └── src/
│   │       ├── components/sdui/            # Schema 驱动动态表单引擎 (<RubricFormRenderer />)、SOP 提示气泡、V2 预留插槽
│   │       ├── features/reviews/           # 专家盲评工作台、管理员封板对比矩阵、独立定论卡片、撤回逃生舱弹窗
│   │       ├── features/rubrics/           # 双栏可视化配表编辑器、版本 Diff 对比、左侧 AI 配表副驾驶
│   │       └── features/admin/             # 员工批量导入、模型管理端点/路由台、配置字典、审计日志与健康探针面板
│   ├── api/                                # [DOC-03 / DOC-02] Bun + Hono HTTP/SSE 网关服务（统一前缀 /api/v1）
│   │   └── src/
│   │       ├── middleware/                 # X-Trace-Id 注入、Session 鉴权、Origin 校验、双层权限守卫、Pino 日志
│   │       └── modules/                    # auth / admin / models / skills / projects / tasks / rounds / artifacts / jobs / notifications
│   └── worker/                             # [DOC-02 / DOC-04 / DOC-05] Bun 独立后台守护进程
│       └── src/
│           ├── consumers/                  # async_job 队列消费者（RUBRIC_IMPORT 旧表导入、V2 解析预审等）
│           ├── outbox-relay.ts             # domain_event_outbox 消费与站内待办通知分发
│           └── cron/                       # 每日凌晨 pg_dump 双备份、孤儿附件安全 GC 清理
├── packages/
│   ├── domain-ontology/                    # [DOC-02] 核心业务本体层（纯 TypeScript，零外部框架依赖）
│   │   └── src/
│   │       ├── objects/                    # Project, ReviewTask, ReviewRound, ReviewSubmission, SkillPackage, Capability
│   │       ├── actions/                    # CreateReviewRound, SubmitReview, SealRound, WithdrawSubmission, RollbackRound, EvaluateReviewTask
│   │       └── ports/                      # Repository / ModelRouter / Storage / AuditLogger 抽象端口契约
│   ├── rubric-core/                        # [DOC-02 / DOC-03] 前后端单一共享契约包
│   │   └── src/
│   │       ├── schema.ts                   # RubricSchema 数学守恒校验器 & buildSubmissionValidator 动态校验生成器
│   │       ├── calculator.ts               # resolveRoundDiscount 轮次折扣派生 & calculateRoundScore 确定性均分核算器
│   │       └── sop-parser.ts               # <!-- item:xxx --> 语义口径锚点切片解析器
│   ├── agent-harness/                      # [DOC-05] 系统化 Agent Harness 工程底座
│   │   └── src/
│   │       ├── model-router.ts             # 动态解析主备模型端点与 AES-256-GCM 凭证解密
│   │       ├── runner.ts                   # 非流式 Tool Calling 受控执行与 Verify-and-Repair 有限自愈循环
│   │       ├── permission-gate.ts          # READ_ONLY / DRAFT_WRITE 工具权限沙箱门控
│   │       └── eval/                       # (V2 启用) 黄金评测集离线回归与 MAE/页码有效率计算器
│   ├── infrastructure/                     # [DOC-04 / DOC-02] 基础设施适配层（实现 Domain Ports）
│   │   └── src/
│   │       ├── repositories/               # PostgreSQL 原子事务仓储实现（含 review_score_item 双写与审计落库）
│   │       ├── security/                   # Bun.password (Argon2id) 与 AES-256-GCM 加密原语
│   │       └── storage/                    # Magic Bytes 文件头校验与 SHA-256 内容寻址去重存储适配器
│   └── db/                                 # [DOC-04 / DOC-05] Drizzle ORM Schema、SQL 迁移脚本、db:seed 与 domain_ontology.yaml
└── services/                               # [DOC-02 / DOC-05] (V2 按需启用) mineru-parser 离线多模态文档解析 Sidecar
```

---

## 5. 本地开发与纯内网环境启动约定

### 5.1 环境变量配置（`.env` 核心项）

```env
# PostgreSQL 17 连接串
DATABASE_URL=postgres://foliover_app:change_me_in_prod@localhost:5432/foliover_core

# 32 字节（64 位十六进制）主密钥，用于静态加密内部模型网关 API Key
APP_MASTER_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef

# 纯内网本地文件存储与日志路径
STORAGE_ROOT=./data/artifacts
BACKUP_DIR=./data/backups
LOG_DIR=./data/logs

# 纯内网 HTTP 部署时设为 false，HTTPS 网关下设为 true
COOKIE_SECURE=false
```

### 5.2 标准研发工作流命令（遵循 `DOC-06` M0 门禁）

```bash
# 1. 安装全量 Monorepo 依赖
bun install

# 2. 执行数据库迁移并初始化默认管理员、业务字典与模型路由占位（幂等可重复执行）
bun run db:migrate
bun run db:seed

# 3. 运行核心领域契约与算法单元测试（@foliover/rubric-core & @foliover/domain-ontology）
bun test

# 4. 并行启动前端（Web）、网关（API）与后台任务进程（Worker）
bun run dev
```