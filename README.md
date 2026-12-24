# foliover

> **定位**：聚焦企业研发评审核心闭环的轻量化原型分支——以 **项目（工作单元）— 有序阶段（流程脉络）— 活动（细节封装）** 为极简骨架，跑通 **Excel AI 编译生成异构评分模型 $\rightarrow$ 生成评分表 $\rightarrow$ 分配专家 $\rightarrow$ 独立打分与评审意见 $\rightarrow$ 确定性汇总、再评与分支链表撤回追溯**。
>
> **材料策略**：材料上传与预览不阻塞评审发起；统一采用带 `isOnline` 属性的 `MaterialRef` 材料说明模型，为后续无缝映射线上附件与文档预览保留完整扩展能力。

---

## 1. 快速开始

```bash
bun install
bun run setup  # 由 .env.example 生成 .env，并生成 APP_MASTER_KEY
bun run dev    # 浏览器打开 http://localhost:3000（默认 WEB_PORT=3000，可用环境变量覆盖）
```

第一次启动自动建库并写入演示数据。用 `pmo` / `Foliover@2026` 登录即可体验业务管理员的全部功能；预置账号、演示数据和完整的评审走查见 [`tutorial.md`](tutorial.md)。

---

## 2. 核心设计亮点

1. **三元极简骨架 + 插件化活动（`DOC-00-ONTOLOGY`）**：
   - `Project` 为顶级工作单元，`StageDefinition` 为严格有序的阶段坐标轴，`Activity` 承载具体业务细节（本原型聚焦 `REVIEW` 评审活动，预留 `MONTHLY_AUDIT` 等研发管理活动插槽），彻底剥离僵化的阶段锁死机制。
2. **通用评分模型（3.0）+ 确定性汇总判定**：
   - 评估项分 **主观**（专家填报）与 **客观**（业务管理员录入应完成、已完成个数）两种来源，种类分 **计分 / 通过 / 意见**，另可标 **加分项**；客观项用 Excel 式公式（如 `IFS`）把个数换算成得分或通过判定。
   - 异构 Excel 经 `exceljs` 预处理后由 `RUBRIC_COPILOT` 编译成评分模型（没有可用模型时退回启发式解析），人工调整、确认后才能开评；打分、录入与汇总全部按确认后的规则确定性计算，不由模型临时算分。
3. **分支链表执行记录（仅追加、不覆盖）**：
   - 单次评审节点严格分离 **活动完成态（`COMPLETED`）**、**结果三态（`PASSED` / `FAILED_RETRYABLE` / `FAILED_FINAL`）** 与 **撤回效力标记（`isRevoked`）**；支持仅末端节点的整体撤回与再评新建，历史记录永久不可覆盖。

---

## 3. 设计规范文档地图（`docs/`）

| 文档编号   | 文件                                                   | 职责与核心内容                                                                                                                             |
| :--------- | :----------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------- |
| **DOC-00** | [`docs/00_ontology.md`](docs/00_ontology.md)           | 本体设计（目标模型，每节标实施状态）：业务场景与流程、项目集·环节·研发管理活动、评审三层、材料、人员与账号、能力与成果、评分模型与分支链表 |
| **DOC-01** | [`docs/01_prd.md`](docs/01_prd.md)                     | 业务需求规格：5 步评审闭环、11 条业务规则、角色权限与工作区                                                                                |
| **DOC-02** | [`docs/02_arch.md`](docs/02_arch.md)                   | 系统架构：骨架/活动隔离、`HybridRubricSchema`、分支链表并发防线与状态投影                                                                  |
| **DOC-03** | [`docs/03_api.md`](docs/03_api.md)                     | 接口契约：`/api/v1` REST 规范与长任务、异构 DTO 与分支链表动作契约                                                                         |
| **DOC-04** | [`docs/04_db.md`](docs/04_db.md)                       | 数据持久化：28 张表、SQLite 与 PostgreSQL 双栈迁移、部分唯一索引与关键事务边界                                                             |
| **DOC-05** | [`docs/05_ai_harness.md`](docs/05_ai_harness.md)       | 智能编译与 Harness：模型优先顺序与失败处理、Excel 编译、对话调整工具、看板 AI 分析                                                         |
| **DOC-06** | [`docs/06_impl_plan.md`](docs/06_impl_plan.md)         | 实施规划：P0~P6 已完成，及其后的工程整理与审查修正（历史进度见 [`todo.md`](todo.md)）                                                      |
| 导读       | [`docs/business-model.md`](docs/business-model.md)     | 业务模型说明：面向汇报与新成员，介绍业务内容与本体模型，是 DOC-00 与 `packages/ontology` 的导读                                            |
| 业务分析   | [`docs/business-process.md`](docs/business-process.md) | 业务场景与流程：工作对象（项目集）、节点三种类型、研发管理三层流程图与步骤表；概念与模型按它调整                                           |

可点击的 H5 原型放在 [`prototype/`](prototype/README.md)，是设计讨论的快照，不参与构建与检查；与本体设计的差异写在它的说明里。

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

# 4. PostgreSQL 17 / 独立 API & Worker 运行支持命令（目标部署拓扑）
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

- 预置账号与完整的使用走查见 [`tutorial.md`](tutorial.md)，双栈迁移回退手册见 [`migration-rollback.md`](migration-rollback.md)。

> AI生成
