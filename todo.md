# foliover — 任务与演进清单（TODO）

> 状态图例：
>
> - `[x]` **Finished**（已完成并验证）
> - `[ ]` **Unfinished**（当前分支待实施 / 验证项）
> - `[~]` **Deferred / Reserved**（已保留接口与模型扩展位，不在原型期强制实现）

> **说明**：本清单记录 P0 ~ P4 阶段的历史落地条目（均已完成归档）；P5 ~ P6（评分模型 3.0、客观数据录入、评审基线与全仓审查）及后续演进排期详见 [`docs/08_impl_plan.md`](docs/08_impl_plan.md)。

---

## 一、底层工程底座（沿用已验证能力）

- [x] 开发入口 `scripts/dev.ts`（Vite 前端 `3000` + Bun 原生 Hono `/api/v1` `3001`，SQLite WAL）与生产单进程入口 `apps/api/src/index.ts`与分层隔离门禁 `scripts/check-consistency.ts`
- [x] 认证与会话安全：Argon2id 哈希、5 次错密锁定 15 分钟、`HttpOnly; SameSite=Lax` Cookie + 内存 Bearer、Origin CSRF 校验、强制改密与禁用即时吊销
- [x] 内部模型管理组件：`ai_model_config`（`AES-256-GCM` 静态加密）、连通性探针、按优先顺序的主备模型清单（全部 AI 工作共用）与 `agent_run_trace` 追踪
- [x] `exceljs` 表格读取/导出与 `xlsx` 合并单元格/批注提取基础能力

---

## 二、`only-review` 原型规划任务（P0 ~ P3）

### P0：本体与规范文档重构（自内向外收敛）

- [x] 新增领域本体基准 `docs/00_ontology.md`（确立 `Project — 有序 Stage — 多态 Activity` 极简骨架、AI 编译与确定性汇总边界、材料 `isOnline` 属性、`ReviewExecution` 完成态/三结果/撤回标记分支链表模型）
- [x] 依次更新业务与工程文档：`docs/01_prd.md`、`docs/02_arch.md`、`docs/03_api.md`、`docs/04_db.md`、`docs/05_ai_harness.md`、`docs/06_impl_plan.md`、`README.md`、`todo.md`

### P1：核心契约与领域内核重构

- [x] **升级 `@foliover/rubric-core`（异构评价模型与确定性裁决）**：支持 `SCORE` / `PASS_FAIL` / `THRESHOLD` / `TEXT` 4 类条目、一票否决（`isVeto`）、多专家聚合规则（`MEAN` / `UNANIMOUS_PASS` / `MAJORITY_PASS` / `AVG_THEN_COMPARE` / `COLLECT_COMMENTS`）及混合判定 `evaluateExecutionVerdict` + 单元测试
- [x] **重构 `@foliover/domain`（极简骨架 + `REVIEW` 活动插件）**：拆分 `skeleton/`（`Project`, `StageDefinition`, `Activity`, `MaterialRef`）与 `activities/review/`，实现分支链表投影 `projectReviewActivityState`、Leaf-only `RevokeExecution`、`AbortAndRevokeExecution`、行业回避与盲评隔离 + 单元测试

### P2：持久化、同步 Excel AI 编译与 Hono API 落地

- [x] **数据库与仓储重构（`packages/db` & `packages/infrastructure`）**：落地新版核心表与 `uq_exec_active_root` / `uq_exec_active_child` / `uq_exec_in_flight` 部分唯一索引，更新 `SqliteRepository` / `PgRepository` 及幂等 `seed` 数据
- [x] **Excel AI 编译与离线降级（`packages/agent-harness`）**：实现 `POST /api/v1/rubrics/compile-excel`（`exceljs` 预处理 + `RUBRIC_COPILOT` 结构化编译与有限自愈 + `aiInferences[]` 说明 + 无模型确定性降级）及交互微调原子工具
- [x] **Hono 接口与异构汇总导出（`apps/api`）**：实现 `/stages`、`/rubrics`、`/projects`、`/activities`（含 `isOnline` 材料说明）、`/executions`（筹备/发起/打分/退回/换人/汇总出分/撤回/结果/导出 `.xlsx`）及用户/角色/专家池/模型等全套接口

### P3：前端工作台与全链路回归验证

- [x] **动态异构评分表与评分体系工坊**：升级 `<RubricFormRenderer />` 支持 4 种条目填报，重构 `RubricsView` 聚焦“Excel 上传解析 $\rightarrow$ 人工调整项类型/聚合规则/阈值 $\rightarrow$ 即时生成评分表预览”（P5 后已改：评分模型改为 3.0，新建、导入与修改都在评审里进行，评分模型页只看不改）
- [x] **项目—阶段分组—活动管理与分支链表视图**：按有序阶段分组展示项目下评审活动，支持材料 `isOnline` 维护、评分表/专家并行筹备、进度监控、退回/换人、汇总出分、分支链表（主链与 `revoked` 旁枝）可视化与末端撤回/再评
- [x] **专家打分台、操作手册同步与全链路验证**：打分台支持异构表单与自动草稿保存（后改为不保存草稿，提交即生效，可重新提交）；同步更新 `tutorial.md`（从 v4.0 对齐至 `only-review` 演示路径）；补齐并跑通 `bun run lint`、`bun run check:consistency`、`bun run build`、`bun test`、`bun run test:e2e`

---

## 三、四维正交与看板阶段落地项（P4，已归档，详见 `docs/08_impl_plan.md`）

- [x] 设计文档更新：项目批次、评审种类、跨项目阶段评审、通用任务与分派、三条回避规则（人员记录职级，暂不处理）、结果看板、业务边界（2026-12-13）
- [x] P4.1 回避规则与职级：三条回避规则统一用于候选、开评与更换专家；人员记录职级
- [x] P4.2 项目批次与评审种类：`project_batch`、`review_kind` 与 `project.batch_id`，`/batches`、`/review-kinds` 接口，批次作为项目属性在项目列表里筛选、批量设置（不设停用，空批次可删），项目状态改由研发阶段评审通过推出（立项→开始、初验→研发完成、终验→交付），种子含立项 / 系统设计 / 初验 / 终验 4 个评审种类；数据搬移脚本补齐职级、模型优先顺序与新表
- [x] P4.3 跨项目评审（收口旧入口）：`review` 表与 `activity.review_id`，`/reviews` 建立、调整项目、修改、关闭；评审项只能经评审创建，评分体系与再评约定只在评审层设定（开评后锁定）；项目页只建月度检查与检查点；评审列表与详情页；种子含 3 个评审。专家仍手选，开评后加入项目的重新分派留到 P4.4
- [x] P4.4 任务与分派：`task`、`task_project` 与评审的分派参数；分派预案（回避、每项目人数、每人上限、可选人少的项目先排）与确认；开评专家取自任务，不再手选（`expertUserIds` 返回 400）；任务锁定与完成投影；更换专家移动任务；立项评审中途加入项目后按上次参数人工确认重新分派；评审详情的分派台与专家待办「我的评审任务」；种子含设计评审的两个任务
- [x] P4.1~P4.4 审查修正：确认分派与调整任务校验每个项目人数与每人上限（计入锁定任务）；评审移出项目后重算任务状态；更换专家的负荷只算未结束项目；PG 按项目查已通过阶段；PRD、本体、架构、API 文档去掉手选专家、推荐与自动重排等过时说法
- [x] P4.5 结果看板（规则统计）：`/dashboard/overview`（按批次、阶段、评审筛选与分组：结果分布、再评次数、打分进度人数，选定评审时列各评审项）与 `/dashboard/projects/{projectId}`（阶段时间线，意见按轮次汇总；打分中的轮次也显示已提交专家的明细，不署名，本轮同组专家不可看）；只读聚合查询走仓储端口；业务管理员「结果看板」页与项目页入口
- [x] P4.6 看板 AI 增强分析（第二步）：`GET/POST /dashboard/analyses`、`GET /dashboard/analyses/{id}`（仅业务管理员；手动生成，长任务轮询进度）；`DASHBOARD_ANALYSIS` 智能体经只读工具读取本范围底层数据（已出分轮次明细、专家逐项填报不署名，打分中只给人数）；输出概况、问题或风险、建议关注并注明编号；新表 `dashboard_analysis`（PG 迁移 `0007`）保存每次结果与数据指纹，数据变动提示重新生成；看板两种视图加 AI 分析面板
- [x] 分派台手动加项目不列出该专家要回避的项目（用户确认：回避的专家不会被派出，只会出现人数不足；基础数据在一次评审中视为不变，回避错误码维持原样）
- [x] 编号入口校验：请求体与查询里的编号经 zod 检查 UUID 格式（不对回 `400`），路径上的编号经 `pathId` 检查（不对回 `404`），一致性门禁禁止路由直接读 `c.req.param`；编号列表只收字符串。修正 PostgreSQL 下无效编号导致的 `500`

---

## 四、架构预留项（Deferred / Reserved）

- [~] **线上材料存储与文档预览映射**：`MaterialRef.isOnline = true` 时映射真实对象存储与 `pdf.js` 带水印预览、多模态 `VISION_PARSER` 与带页码 `PRE_REVIEW`
- [~] **其他研发管理活动插件接入**：在统一 `Project -> Stage -> Activity` 骨架下接入研发月报审查（`MONTHLY_AUDIT`：收集月报 $\rightarrow$ 量化评估 $\rightarrow$ 整理通报）等活动类型

---

## 五、后续待办与演进项（阶段 R / U / C 之后收口）

### 验证与同步

- [ ] **PostgreSQL 17 实跑验证**：在有 Docker / PG 17 的环境执行 `bun run test:pg:docker`，验证 `0041`–`0046` 迁移、4 项 PG `jsonb` 用例及全量接口/E2E
- [x] **`packages/ontology` 状态、`implementedBy` 与受控差异清单门禁（M2）**：已落地 `drift-ledger.ts` 与一致性检查第 29 条四方双向核对
- [ ] **远端分支推送**：确认后将本地 `only-review` 分支推送至远端

### 代码质量与安全加固（独立评审建议）

- [x] **`emitWorkflowFact` 的 `publicFact` 编译期敏感键防呆与 `SYS_ADMIN` fail-closed 脱敏**：在类型层禁止把 `finalScore` / `totalScore` / `score` / `outcome` / `overallScore` 等敏感键误写入 `publicFact`，且 `audit-policy.ts` 对 `SYS_ADMIN` 默认永不透出 `sensitive`
- [x] **前端 `data-engine` 写后失效与 `epoch` 防陈旧回写硬单测**：已覆盖 `clear`、`invalidatePrefixes`、`bypassCache` 并发防回写路径

### 公共能力与底座接入（按需推进）

- [ ] **外部 Excel 导入全量接入 `packages/data-io`**：将评分模型 Excel 导入及未来项目/月报/收入稽核/能力清单导入接入三级路由引擎，并补齐 `startSpreadsheetImportJob`（`SPREADSHEET_IMPORT`）的 API 路由与前端预览核对弹窗
- [ ] **前端状态文案切换为本体字典单一信源**：让 `src/lib/labels.ts` 按需复用 `packages/ontology/src/dictionary.ts`（`stateLabelsOf` / `propertyLabelsOf` / `allStateLabels`）
- [ ] **`CapabilityRegistry` 扩展与正式 MCP Server 暴露**：接入更多写动作，并在独立传输层暴露标准 MCP Tool 清单（基于 `exportMcpTools` / `invokeCapability`）

### 后续演进（Deferred / 不在当前阶段）

- [~] **语义面包屑级联下拉横跳**：顶栏/内容区 `项目集 ▾ / 环节 ▾ / 任务 ▾ / 对象` 下拉快速切换（当前已由顶栏空间切换 + 子空间切换条 + `Ctrl+K` 快速定位覆盖主要导航）
- [~] **作废一次评审之后的处理**
- [~] **月报检查各评价项的具体指标**
- [~] **立项能力查重**：需要时在立项环节增加检查任务
- [~] **事务性元任务交给 Agent 执行**：评审打分与结果确认仍由人完成
- [~] **资料在线预览与水印**（以及 AI 辅助预审页码定位）
- [~] **以 Skill 或 MCP 对外提供只读数据与报告生成**
- [~] **本体驱动的自动化代码生成线（`DOC-11` 阶段 O）**：`DOC-11` 规范与 M2 漂移台账门禁已落地；`ontology:gen` 字典/契约确定性生成与 AI 提案工具按需推进
