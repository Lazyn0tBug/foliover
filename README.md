# foliover

> **项目定位**：面向企业纯内网私有化部署的研发项目全生命周期治理与评审平台，覆盖**项目节点评审**（立项、设计、研发、验收测试、初验、终验）、**日常研发管控**（月报防注水交叉核查）与**组织级能力成果治理**（全要素台账、血缘图谱与防重复建设查重）。
>
> **工程基线（V0 单机回退底座 vs V1 目标架构）**：
> - **V0 单机零依赖运行模式**：支持直接通过 `npm run dev` / `npm start`（Node 22 + `node:sqlite` WAL + Hono `/api/v1` + Vite/React 19 + 嵌入式 Worker）单进程开箱即用，并作为全栈演进的稳定回退锚点；
> - **V1 目标运行架构（已完成 Phase 1~3）**：支持 **Bun + Hono（`apps/api/src/index.ts`）+ PostgreSQL 17（`pgvector`）+ 独立 Worker 守护进程（`apps/worker/src/index.ts` + 每日定时 Cron）+ 离线容器拓扑（`docker/Dockerfile` & `docker-compose.yml`）**，双向迁移与回退机制见 **[`migration-rollback.md`](migration-rollback.md)**；
> - **大模型接入基线**：坚持零 Python、零 Redis、零外部 SSO，企业内部大模型统一通过标准 OpenAI 兼容协议（`base_url` + `api_key`）由内建**模型管理组件**接入并受 **Agent Harness** 护栏管控。

---

## 1. 核心架构理念与演进全景

### 1.1 四大核心架构支柱

1. **业务模型驱动**：
   以统一业务模型（对象 — 关系 — 状态 — 业务动作 — 业务事件）刻画业务，业务人员与研发使用同一套大白话术语（见 `DOC-01-PRD` 术语表），不向业务层泄露物理数据库表细节。
2. **四层依赖倒置隔离（Strict Layer Isolation）**：
   严格遵循 `边界接入层 (Interface)` $\rightarrow$ `用例编排层 (Application & Harness)` $\rightarrow$ `核心业务层 (Domain)` $\rightarrow$ `基础设施适配层 (Infrastructure)` 单向依赖规则，确保核心业务规则零外部框架耦合。
3. **专家评分与 AI 参考分同结构、严隔离**：
   人类专家（V1）与 V2 的 AI 预审使用同一种评分结构、校验器与 React 19 动态评分表（SDUI）；出分只统计人类专家评分，AI 参考分永不计入成绩。
4. **资产化规则与 Agent Harness 工程护栏**：
   所有评审表、动态评价口径与核查规则均沉淀为不可变版本的 `SkillPackage`（结构层 `schemaJson` + 语义层 `sopMarkdown`）；所有内部模型调用均收敛于 `@foliover/agent-harness` 之内，受动态模型路由、确定性校验自愈、权限门控、全链路追踪与离线回归评测护栏约束。

### 1.2 三阶段平滑演进路线图

| 演进阶段 | 核心业务目标 | AI / 模型能力边界 | 基础设施增量 |
| :--- | :--- | :--- | :--- |
| **V1（当前首期）**<br>人工评审闭环 + 基础支撑 + 评审模板 AI 助手 | • **流程与评审解耦**：项目按可配置的流程推进（默认 立项 → 设计 → 研发 → 验收测试 → 初验 → 终验），评审以“评审模板”挂接在节点上（0 项或多项），所挂评审全部合格后节点完成。<br>• **评审模板 = 评分表 + 计分规则**：专家独立打分 → 取算术平均（不加权）→ 按本次满分阈值截断 → 与合格线比较；默认最多 3 次、满分阈值 100 / 85 / 85、合格线 85，达到最多次数仍不合格则项目中止推进。<br>• 按行业回避；专家手动分配或系统推荐后由业务管理员确认。<br>• 纠错：出分前退回专家修改、更换专家；出分后撤回评审结果（本次作废、不计次数，可重新发起，也用于恢复已中止的项目），全部留痕。<br>• 评审模板可视化配置 + AI 辅助：上传旧表转评分表、对话修改评分表、大白话描述转计分规则并自动试算。<br>• 用户导入、双层权限、双轨日志、模型管理组件、字典配置、站内待办与自动双备份。 | **仅启用 `RUBRIC_COPILOT`**：管理员在模型管理组件配置内部 `CHAT` 端点，基于标准 Tool Calling 辅助导入旧表、修改评分表与计分规则（附试算样例）；**AI 绝不参与项目打分与判定**。 | **零新增中间件**：仅需 `Bun`（API + Worker）+ `PostgreSQL 17` + 本地磁盘/MinIO。 |
| **V2（AI 增强）**<br>多模态辅助预审 | • 按需启用 Word/PPT 离线转 PDF（含 Noto CJK 字体与离线 `pdf.js` 防泄密水印预览），接入多模态文档解析提取文本、表格与架构图。<br>• AI 输出带原文页码依据的参考分，供专家参考，不计入成绩。<br>• AI 辅助起草评审意见汇总，由业务管理员确认。 | **受控辅助预审**：新增 `VISION` 视觉模型端点；激活 Harness 页码真实性校验器、HITL 专家改分采集与黄金样本回归门禁。 | 按需挂载离线 `LibreOffice` 与 `MinerU/Docling` 解析 Sidecar 容器。 |
| **V3（研发生态）**<br>日常研发管控与能力成果治理 | • 日常研发内容与月报自动检查评分（通过只读 MCP 对接 Git/工单系统防注水）。<br>• 基于轻量本体递进构建：① 能力全要素台账（生产方、归属方、交付形态、技术路线、依赖要求）$\rightarrow$ ② 血缘图谱 $\rightarrow$ ③ 权限感知混合检索与两阶段判重。 | **多源核查 + 资产抽取 + 语义判重**：新增 `EMBEDDING` 向量模型端点；受 `domain_ontology.yaml` 与 `visibility_scope` 双重约束。 | 开启 PG `pgvector` 扩展并执行 V3 能力表增量迁移；挂载内网只读 MCP Server。 |

---

## 2. 按角色阅读导航（Quick Start Reading Guide）

无论你是人类工程师还是接入仓库的 AI 编程助手，请按角色优先阅读对应规范文档：

* **业务负责人 / PMO / 评审专家代表**：
  直接阅读 **[`01_prd.md`](docs/01_prd.md)**（DOC-01 业务需求与规则规格书），核对 7 条核心业务规则、双层角色权限边界与各工作台交互流程。
* **系统架构师 / Tech Lead**：
  优先阅读 **[`02_arch.md`](docs/02_arch.md)**（DOC-02）与 **[`06_impl_plan.md`](docs/06_impl_plan.md)**（DOC-06），把握四层依赖倒置规范、统一业务模型、支撑工程保障与 6 周里程碑排期。
* **后端全栈开发工程师**：
  按 **[`02_arch.md`](docs/02_arch.md)**（领域动作与不变量）$\rightarrow$ **[`03_api.md`](docs/03_api.md)**（接口契约与错误码）$\rightarrow$ **[`04_db.md`](docs/04_db.md)**（PostgreSQL DDL 与事务边界）的顺序自顶向下实现。
* **前端开发工程师**：
  重点阅读 **[`01_prd.md`](docs/01_prd.md)**（工作台交互）与 **[`03_api.md`](docs/03_api.md)**（共享 DTO 契约、`@foliover/rubric-core` 校验接口与 REST/SSE 协议）。
* **AI / 智能体工程师**：
  重点阅读 **[`02_arch.md`](docs/02_arch.md)**（统一业务模型）与 **[`05_ai_harness.md`](docs/05_ai_harness.md)**（模型动态路由、`SkillPackage` 双层规范与 Harness 五大工程护栏）。
* **运维 / SRE 工程师**：
  重点阅读 **[`02_arch.md`](docs/02_arch.md) 第 3 节与第 5.3 节**（内网安全、双轨日志、`postgresql-client-17` 自动双备份、健康探针与 Docker Compose 拓扑）。

---

## 3. 核心工程规范文档地图（Documentation Map）

本仓库设计文档严格遵循**关注点分离与单向依赖原则**，共由 **6 份正式定稿规范**组成，彻底消除了业务规则、边界接口、物理数据库表与智能体逻辑之间的跨层污染：

| 文档编号 | 文件名 | 抽象层级 | 核心涵盖内容 | 关键约束边界 |
| :--- | :--- | :--- | :--- | :--- |
| **DOC-01** | [`01_prd.md`](docs/01_prd.md)<br>业务需求与规则规格书 | **业务需求层**<br>(What & Why) | 建设背景、三期范围、术语表、7 条评审基本规则、角色与权限、业务流程与状态、V1 工作台需求及待确认事项。 | 纯业务语言，零技术栈、API 或数据库实现细节。 |
| **DOC-02** | [`02_arch.md`](docs/02_arch.md)<br>系统架构与业务模型设计 | **架构与领域层**<br>(Architecture & Domain) | 四层依赖倒置架构、业务术语与代码标识对照、贯穿 V1 $\rightarrow$ V3 的统一业务模型（对象、关系、状态、业务动作、业务事件）、8 大内建支撑工程规范与内网部署拓扑。 | 核心业务层零外部依赖，**不包含任何物理表名或 SQL 语句**。 |
| **DOC-03** | [`03_api.md`](docs/03_api.md)<br>接口契约规格书 | **边界接入层**<br>(Interface Contract) | `/api/v1` REST/SSE 协议规范、Cookie + `Origin` 防伪约定、错误码字典、`@foliover/rubric-core` 共享 DTO 契约及 7 大模块全量接口清单。 | 严格以领域动作和 DTO 描述边界行为，**零持久化存储细节**。 |
| **DOC-04** | [`04_db.md`](docs/04_db.md)<br>数据持久化设计 | **基础设施存储层**<br>(Persistence & Storage) | 业务对象到 PostgreSQL 16/17 的映射、全库 4 大数据域（28 张表，V1 建 26 张）DDL 与索引、`JSONB` 结构契约、业务动作事务边界、免 DuckDB 明细分析查询及存储布局。 | 专注物理落库、事务锁与存储布局，不涉及前端或 Prompt 逻辑。 |
| **DOC-05** | [`05_ai_harness.md`](docs/05_ai_harness.md)<br>智能体工程设计 | **智能编排层**<br>(AI & Harness) | 内部模型动态路由层、`SkillPackage` 双层资产规范、`@foliover/agent-harness` 五大工程支柱，以及 V1 评审模板 AI 助手、V2 辅助预审与意见汇总、V3 月报核查与能力治理智能体设计。 | 严格受限于 `READ_ONLY` 与 `DRAFT_WRITE` 工具权限，不涉及建表 DDL。 |
| **DOC-06** | [`06_impl_plan.md`](docs/06_impl_plan.md)<br>研发实施与排期规划 | **工程实施层**<br>(Delivery Plan) | V1 6 周四里程碑（M0 $\sim$ M3）拆解、三轨并行研发路径、自动化质量门禁以及 V2/V3 平滑演进检查清单。 | 指导代码仓库初始化、任务排期与交付验收。 |

> **命名约定**：`docs/` 下正式文档统一采用 `{两位编号}_{小写英文简称}.md` 命名（如 `03_api.md`），编号与文档内的 `DOC-0X` 文档编号一一对应；文档之间以 `DOC-0X` 编号互相引用，与文件名解耦。
> >
> > **基线说明**：上表 6 份文档为业务规则、接口契约与 V1+ 目标架构（Bun + Hono + PostgreSQL 17）的权威规范；工作区 V0 单机基线（`node:sqlite` WAL）与目标架构的双模式适配、回退保障及三阶段迁移验收记录，统一以 **[`migration-rollback.md`](migration-rollback.md)** 与 **[`todo.md`](todo.md)** 为准。

---

## 4. `foliover` 仓库目录结构（Repository Map）

当前仓库已完成四层依赖倒置隔离与双模式运行时收敛（单进程开发态与 Bun + PG17 拆分部署态共享同一套领域与仓储接口）：

```text
foliover/
├── docs/                                   # [DOC-01 ~ DOC-06] 业务规范、接口契约与目标技术栈设计文档
├── docker/
│   └── Dockerfile                          # [DOC-06 W1.6] oven/bun:1-debian + postgresql-client-17 离线生产镜像
├── docker-compose.yml                      # [DOC-02 §5.3] pgvector:pg17 + 独立 api + 独立 worker 离线编排
├── server.ts                               # V0/本地开发单进程入口（Vite/静态托管 + 挂载 Hono /api/v1 + 可选嵌入式 Worker）
├── src/                                    # [DOC-01 / DOC-03] React 19 + Tailwind CSS 前端单页应用
│   ├── components/                         # 布局外壳 & Schema 驱动动态表单引擎 (<RubricFormRenderer />) 与 V2 预留插槽
│   ├── features/                           # auth / dashboard / projects / process / rubrics / reviews / admin 工作台页面
│   └── lib/                                # apiFetch / SSE 客户端、内存会话降级凭证与中文字典映射
├── apps/
│   ├── api/src/                            # [DOC-03 / DOC-02] 纯 Hono /api/v1 网关（app.ts、index.ts Bun/Node 独立入口、middleware 与三大路由模块）
│   └── worker/src/                         # [DOC-02 / DOC-05] 独立/嵌入式后台 Worker（index.ts 守护入口、async_job、outbox、每日凌晨 Cron 备份与 GC）
├── packages/
│   ├── domain/                             # [DOC-02] 核心业务层（纯 TypeScript，零外部依赖：common / process / review / ports 异步仓储契约 + 单元测试）
│   ├── rubric-core/                        # [DOC-02 / DOC-03] 前后端单一共享契约包（RubricSchema 守恒校验、算分/试算、SOP 锚点解析）
│   ├── agent-harness/                      # [DOC-05] Agent Harness 底座（通过 RepositoryContext 访问模型路由与执行追踪）
│   ├── infrastructure/                     # [DOC-02 / DOC-04] 基础设施适配层（repositories/sqlite & repositories/pg & factory、Bun.password/Argon2id、AES-256-GCM、内容寻址存储与 Pino 日志）
│   └── db/                                 # [DOC-04] V0 SQLite DDL + pg/ Drizzle PG17 26 表 Schema、0001_init_v1.sql、migrate/seed 与 V3 预留类型
├── scripts/
│   ├── check-consistency.ts                # 架构隔离、仓储边界、Hono 网关与文档/环境变量一致性门禁校验脚本
│   ├── migrate-sqlite-to-pg.ts             # V0 SQLite -> PostgreSQL 17 拓扑迁移与一致性核对 CLI
│   └── export-pg-to-sqlite.ts              # PostgreSQL 17 -> V0 SQLite 应急反向导出回退 CLI
├── drizzle.config.ts                       # Drizzle PostgreSQL 17 迁移配置
├── tutorial.md                             # 运维部署与分角色交互使用教程
├── migration-rollback.md                   # V0 回退保障与向 Bun + Hono + PostgreSQL 17 三阶段迁移方案
└── todo.md                                 # 工程任务清单与演进状态追踪
```

---

## 5. 本地开发、校验与纯内网启动约定

### 5.1 环境变量配置（`.env` 核心项）

```env
# HTTP 服务监听端口（默认 3000）
PORT=3000

# 32 字节（64 位十六进制）主密钥，用于 AES-256-GCM 静态加密内部模型网关 API Key
APP_MASTER_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef

# 数据库引擎驱动开关（sqlite | postgres，默认 sqlite；Phase 2 接入 PG17 后可切 postgres）
DB_DRIVER=sqlite

# V0 单机 SQLite(WAL) 数据文件、纯内网本地文件存储与日志路径
DB_PATH=./data/foliover.sqlite
STORAGE_ROOT=./data/artifacts
BACKUP_DIR=./data/backups
LOG_DIR=./data/logs

# 纯内网 HTTP 部署时设为 false，HTTPS 反向代理下设为 true
COOKIE_SECURE=false

# [目标架构 Phase 2 启用] PostgreSQL 17 连接串
# DATABASE_URL=postgres://foliover_app:change_me_in_prod@localhost:5432/foliover_core
```

### 5.2 标准研发与部署命令（V0 单机 & V1 Bun/PG17 目标架构）

V0 单机模式**无需预先安装 PostgreSQL**，数据库建表（`runMigrations`）与初始账号/模板引导（`seedDatabase`）在服务启动时自动幂等执行：

```bash
# 1. 复制环境变量配置（生产请务必配置固定 APP_MASTER_KEY）
cp .env.example .env

# 2. 安装依赖（Node.js >= 22.14 或 Bun >= 1.2）
npm install

# 3. 运行类型检查、一致性门禁、单元测试与 W3.1 全链路 E2E 回归
npm run lint
npm run check:consistency
npm test
npm run test:e2e

# 4. V0 开发与单进程运行模式（Hono /api/v1 + 嵌入式 Worker + Vite，端口 3000）
npm run dev
# 或：生产构建并启动单进程全栈服务
npm run build && npm start

# 5. [Phase 2 PostgreSQL 17 切换] 配置 DB_DRIVER=postgres 与 DATABASE_URL 后执行：
npm run db:migrate
npm run db:seed
# 或从已有 V0 SQLite 一键正向迁移 / 应急反向导出回退：
npm run db:migrate:sqlite-to-pg -- --auto-migrate
npm run db:export:pg-to-sqlite -- --target ./data/foliover_rollback.sqlite

# 6. [Phase 3 Bun + Hono + 独立 Worker 与离线 Docker 交付]
npm run build
SERVE_STATIC=true EMBEDDED_WORKER=false npm run api:bun
npm run worker:bun
# 或使用 Docker Compose 一键拉起 pgvector:pg17 + api + 独立 worker（内含 postgresql-client-17）：
# DB_PASSWORD=change_me APP_MASTER_KEY=<64位hex> docker compose up -d --build
```

---

## 6. 快速体验与操作指引

* **访问地址**：启动后访问 `http://localhost:3000`
* **预置体验账号（默认密码 `Foliover@2026`）**：`pmo`（业务管理员）、`li_sec` / `zhang_arch`（专家）、`chen_dev`（项目负责人）、`admin`（系统管理员）。
* **完整使用教程**：各角色操作闭环、评审模板 AI 助手试算及内网大模型接入步骤请阅读 **[`tutorial.md`](tutorial.md)**。