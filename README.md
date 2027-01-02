# foliover

> **定位**：面向纯内网环境的科创项目全流程研发质量管理平台——以**项目集（批次）— 五个环节（立项、日常管理、初验、终验、交付）— 任务树与办理步骤**组织研发全过程，统一承载**评审、检查、线下事务、资料托管、能力与成果库、待办通知与多粒度进展观测**。

---

## 1. 快速开始

```bash
bun install
bun run setup  # 由 .env.example 生成 .env，并生成 APP_MASTER_KEY，同时启用 .githooks
bun run dev    # 浏览器打开 http://localhost:3000（默认 WEB_PORT=3000，可用环境变量覆盖）
```

首次启动自动建库并写入演示数据（默认 SQLite，零外部依赖）。使用 `pmo` / `Foliover@2026` 登录即可体验业务管理员功能；预置账号、环境配置、远端 PostgreSQL 连接与演示走查见 [`tutorial.md`](tutorial.md)。

---

## 2. 核心设计特点

1. **以本体与业务事实为中心（`DOC-02` / `DOC-04`）**：
   - 五个应用域解耦（项目与组织底座、研发过程任务调度引擎与挂载执行器、能力与成果资产库、通知与待办中心、只读看板与 AI 分析）；
   - 项目的当前环节与结局、任务状态、材料齐缺与能力可用性均由领域纯函数按事实记录实时推出，不手工修改；立项退回、立项撤回与研发中止一经登记均不可撤销；
   - 业务动作事实携带本体坐标与公开/敏感显式分区，同源挂靠站内通知并按角色确定性脱敏。
2. **编译期 AI 与执行期确定性计算分离（`DOC-04` / `DOC-07` / `DOC-10`）**：
   - 外部 Excel 表格经 `packages/data-io` 安全检查与结构探针自动分流（元数据精确读回 / DuckDB + AI 表头映射 / AI 语义抽取强制人工预览）；
   - 评分模型支持主观/客观 × 计分/通过/意见与加分项，客观项通过无 `eval` 的 Excel 式公式引擎确定性计算；开评后基线与评审规则冻结，打分与汇总 100% 确定性执行。
3. **分支链表评审轮次与双层隔离**：
   - 评审轮次归属评审项（`review_item`），以只追加分支链表存储，支持末端作废与再评追溯；每次出分后须经评审确认，项目人员在确认后才见结论与意见；
   - 全程盲评隔离与系统管理员成绩盲视由统一权限定义与确定性脱敏策略守卫。
4. **纯内网低运维与双栈同构**：
   - 统一 Bun 运行时，支持单机 SQLite WAL 开箱运行与 PostgreSQL 17 生产部署，无外网 CDN 依赖。

---

## 3. 文档导航

### 仓库协作与运行手册

| 文档                                             | 职责与受众                                                    |
| :----------------------------------------------- | :------------------------------------------------------------ |
| [`AGENTS.md`](AGENTS.md)                         | 仓库协作规范、三段式同步协议、改动—文档同步矩阵与术语分层红线 |
| [`tutorial.md`](tutorial.md)                     | 本机启动、`.env` 配置、远端 PostgreSQL 连接、预置账号与走查   |
| [`migration-rollback.md`](migration-rollback.md) | SQLite 与 PostgreSQL 双栈互迁及回退操作手册                   |

### 设计规范文档（`docs/`）

| 文档编号   | 文件                                                               | 职责与核心内容                                                                         |
| :--------- | :----------------------------------------------------------------- | :------------------------------------------------------------------------------------- |
| **DOC-01** | [`docs/01_business_model.md`](docs/01_business_model.md)           | 业务模型：建设目标、业务板块、核心概念、角色可见范围、业务流程与附录总表               |
| **DOC-02** | [`docs/02_ontology_design.md`](docs/02_ontology_design.md)         | 本体设计：语义层（对象/属性/关系/状态）、动作层（逻辑/动作）、权限与对齐               |
| **DOC-03** | [`docs/03_prd.md`](docs/03_prd.md)                                 | 业务需求：分领域功能需求与实现状态、非功能需求与界面入口范围                           |
| **DOC-04** | [`docs/04_arch.md`](docs/04_arch.md)                               | 系统设计与架构：设计思路/原则/要求、四层五域边界、核心流程图与关键系统机制             |
| **DOC-05** | [`docs/05_api.md`](docs/05_api.md)                                 | 接口契约：`/api/v1` REST 规范、聚合读模型、进展语义流与长任务契约                      |
| **DOC-06** | [`docs/06_db.md`](docs/06_db.md)                                   | 数据持久化：表结构、SQLite 与 PostgreSQL 双栈迁移、部分唯一索引与事务边界              |
| **DOC-07** | [`docs/07_ai_harness.md`](docs/07_ai_harness.md)                   | 智能编译与 Harness：模型路由与失败感知、Excel 编译、对话微调与看板 AI 分析             |
| **DOC-08** | [`docs/08_impl_plan.md`](docs/08_impl_plan.md)                     | 实施规划：各阶段已完成记录与演进路线（历史进度见 [`todo.md`](todo.md)）                |
| **DOC-09** | [`docs/09_ui_design.md`](docs/09_ui_design.md)                     | 界面设计：无侧栏沉浸式顶栏、OKLCH 令牌、核心页面蓝图与业务语言规范                     |
| **DOC-10** | [`docs/10_common_capabilities.md`](docs/10_common_capabilities.md) | 公共能力规范：`data-io`（JSON + 表格三级路由）、`data-access`/`data-engine` 与演进边界 |
| **DOC-11** | [`docs/11_ontology_automation.md`](docs/11_ontology_automation.md) | 本体演进规范：受控部分一致性、AI 提案、影响面分析与可审计演进闭环                      |
| **DOC-12** | [`docs/12_fde_delivery_guide.md`](docs/12_fde_delivery_guide.md)   | FDE 现场交付手册：生产部署与反代、L0/L1/L2 客户定制决策树、排障与备份升级              |

---

## 4. 本地开发、校验与运行命令

```bash
# 1. 生成配置并安装依赖
bun install
bun run setup

# 2. 类型检查、架构一致性校验与测试
bun run lint               # tsc --noEmit + oxlint
bun run format             # oxfmt 统一格式（CI 用 bun run format:check 检查）
bun run check:consistency
bun run test
bun run test:e2e
# API 与端到端测试在 PostgreSQL 17 上再跑一遍（需 Docker；数据库与测试都在容器里，跑完自动清掉）
bun run test:pg:docker

# 3. 本地开发启动：Vite 前端开发服务器（默认 WEB_PORT=3000）+ Bun 原生 Hono API（默认 API_PORT=3001，含嵌入式 Worker）
#    浏览器只开 http://localhost:3000，/api 由 Vite 转发给 API；端口默认值集中在 scripts/ports.ts
bun run dev
# 或生产构建后单进程启动（Bun 同时托管 dist/ 与 /api/v1，端口 3000）：
bun run build && bun run start

# 4. PostgreSQL 17 / 独立 API & Worker 运行支持命令
bun run db:migrate
bun run db:seed
bun run db:migrate:sqlite-to-pg -- --auto-migrate
bun run db:export:pg-to-sqlite -- --target ./data/foliover_rollback.sqlite
# 改了迁移后，对刚迁移完的 PostgreSQL 库更新列结构快照（--check 只核对）
bun run db:structure:write
# 清空当前数据库（DB_DRIVER 指定 sqlite 或 postgres）并按迁移与种子重建；生产环境拒绝执行
bun run db:reset -- --yes
SERVE_STATIC=true EMBEDDED_WORKER=false bun run api:bun
bun run worker:bun
# 只起 PostgreSQL 17 容器、应用在别的机器上连（用法见 tutorial.md「连接远端 PostgreSQL」）
docker compose -f docker/compose.pg.yml up -d --wait
```

> AI生成
