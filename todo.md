# foliover — 任务与演进清单（TODO）

> 状态图例：
> - `[x]` **Finished**（已完成并验证）
> - `[ ]` **Unfinished**（未完成 / 待实施，含 V1 后续加固及 V2/V3 演进项）
> - `[~]` **Deprecated / Superseded**（已调整或被当前运行时方案替代的旧设想）
> - `[-]` **Canceled**（已明确取消或不纳入建设范围）

---

## 一、已完成（Finished — V1 核心交付与验证）

### 1.1 M0：工程底座、领域内核与数据初始化
- [x] 建立四层隔离模块结构：`packages/rubric-core`、`packages/domain`（`process/` 与 `review/` 严格隔离）、`packages/infrastructure`、`packages/agent-harness`、`packages/db`、`apps/api`、`apps/worker`、`src/`
- [x] 实现 `@foliover/rubric-core` 零依赖契约包：`RubricSchema`（100 分守恒校验）、`buildSubmissionValidator`（步长与低分理由校验）、`calculateSubmissionTotal`、`calculateRoundResult`（半入两位小数 + 按次封顶截断 + 合格判定）、`simulateScoringRule`、`parseSopAnchors`/`upsertSopAnchor`/`removeSopAnchor`
- [x] 实现 `@foliover/domain` 纯领域逻辑与不变量守卫：`StageDefinition` 校验、`SubmitNode`/`ConfirmNode`/`OnReviewTaskResultChanged`、`StartRound`（行业回避 + 模板锁定）、`SuggestExperts`（待办负载均衡）、`SubmitScore`、`ReturnSubmission`、`ReplaceExpert`、`CompleteRound`、`VoidRound`
- [x] 通过核心单元测试（`bun test packages/` 12/12 全绿，39 项断言）
- [x] 完成 V1 全量 26 张数据表初始化、外键/唯一约束、`business_audit_log` 仅追加防篡改触发器与 V3 预留类型定义（`v3-types.ts`）
- [x] 实现幂等引导初始化 `seedDatabase`：预置 7 个测试账号、部门/行业/分类字典、`sys_config`、6 个默认阶段与 6 套已发布 `SkillPackage`、离线 Mock 模型及 8 条 `ai_agent_route`、2 个演示项目（含在评与已出分历史）

### 1.2 M1：安全鉴权、平台运维、模型网关与模板工作台
- [x] 认证与会话防护：**Argon2id** 密码哈希（`64MB` 内存、3 次迭代，对齐 `DOC-02`）、连续 5 次错密锁定 15 分钟、首次登录/重置后强制改密拦截、`HttpOnly` Cookie + 内存 Bearer 降级会话、`Origin`/`Referer` CSRF 校验
- [x] 双层权限与三权分立：`SYS_ADMIN`、`BIZ_ADMIN`、`USER` 路由守卫，`SYS_ADMIN` 访问审计日志与接口时强制屏蔽/脱敏评审分值明细
- [x] 文件安全与内容寻址存储：`upload.maxSizeMb` / `upload.allowedExts` 校验、二进制 Magic Bytes 文件头检测（拦截可执行脚本/伪造后缀）、SHA-256 去重落盘与路径穿越防护
- [x] 内部模型管理组件（Registry & Router）：OpenAI 兼容端点 CRUD、API Key 使用 `APP_MASTER_KEY` 进行 AES-256-GCM 加密与脱敏掩码展示、连通性探针（`POST /admin/models/:id/test`）、`AgentRoute` 主备热切换
- [x] React 19 SDUI 动态表单引擎（`<RubricFormRenderer />`）：按 Schema 实时渲染维度/分项、滑块与步长输入框、SOP 锚点折叠说明、低于阈值扣分理由必填校验及 V2 插槽预留
- [x] 评审模板版本管理与左右两栏编辑器：草稿创建/克隆/发布/停用/版本 Diff 对比；右侧可视化维度分值编辑、实时表单预览、计分规则配置与试算校验
- [x] `@foliover/agent-harness` 与 `RUBRIC_COPILOT`：主备模型动态路由 + 本地离线 Mock 智能降级、Verify-and-Repair 自愈循环、权限门控（`READ_ONLY`/`DRAFT_WRITE`）、`agent_run_trace` 落库、`.xlsx`/`.docx` 异步导入（`202` + Worker 轮询）及 SSE 对话（最近 6 轮记忆 + 7 个原子工具 + 前端单步撤销）

### 1.3 M2：项目治理与评审闭环
- [x] 项目流程与评审挂接配置（`StageFlowView`）：新增/排序/停用阶段、多选挂接已发布模板、乐观锁修订号校验及「仅影响新建项目」隔离提示
- [x] 项目生命周期看板（`ProjectsView`、`ProjectDetailView`）：创建项目时固化节点与任务快照、成员与可见范围控制（`PUBLIC_INTERNAL`/`DEPT_ONLY`/`RESTRICTED`）、交付材料上传/下载、无评审节点直接「确认完成」、挂评审节点「提交评审」
- [x] 专家库与盲评流程（`ExpertsPoolView`、`RoundScoringView`）：跨行业回避过滤、智能推荐（最少待办优先）、1.5s 防抖草稿自动保存、提交锁定及出分前全角色分数隔离
- [x] 出分、纠错与结果导出（`RoundManageResultView`）：进度监控、出分前退回重改与更换专家、一键出分并联动节点推进/项目中止、出分后撤回最近一次结果（作废不计次数并恢复节点与中止项目）、`.xlsx` 明细表导出

### 1.4 M3：后台队列、审计探针与文档
- [x] 嵌入式 `async_job` Worker：任务认领、10 分钟心跳僵尸恢复、`RUBRIC_IMPORT` / `BACKUP_RUN` / `ARTIFACT_GC`（7 天未绑定材料清理）及 `domain_event_outbox` 站内待办通知分发
- [x] 系统管理后台（`AdminViews`）：人员管理与 `.xlsx`/`.csv` 批量导入、禁用/重置密码踢出旧会话、参数与字典维护、审计日志 JSON 快照检索、系统健康探针与手工触发冷备份
- [x] 全量 TypeScript 编译（`vite build`）、类型检查（`tsc --noEmit`）与端到端 HTTP 冒烟验证（`server.ts` 端口监听、登录、项目、模板、流程、待办接口均通过）
- [x] 编写运维与操作文档：`tutorial.md` 与 `README.md` 快速部署指引
- [x] 完成文档与代码分叉审计及 V0 回退与目标栈迁移方案设计（见 [`migration-rollback.md`](migration-rollback.md)）

---

## 二、未完成（Unfinished — 一致性治理、迁移演进与后续加固）

### 2.1 文档与代码一致性收敛（V0 基线清理）
- [x] **清理脚手架残留**：将 `package.json` 的 `name` 改为 `foliover`、移除零引用的 `@google/genai` 依赖
- [x] **清理环境变量与离线残留**：移除 `.env.example` 中的 `GEMINI_API_KEY` 与 `APP_URL` 模板行（保留 `DATABASE_URL` 注释占位）；移除 `index.html` 的 `fonts.googleapis.com` 外链确保物理断网零阻塞（`metadata.json` 按预览运行约束保留，导出独立内网仓库时清理）
- [x] **对齐 `README.md` 与接口契约**：明确区分「V0 当前单机基线（Node 22 + SQLite WAL）」与「V1+ 目标架构（`docs/01~06`：Bun + Hono + PG17）」，修正 §3 绝对化表述、§4 目录树与 §5.2 无效脚本指令；对齐 `GET /api/v1/admin/health` 响应契约（`backupClientAligned` + `storageEngine`）并修复备份完成文件名读取
- [x] **新增自动化一致性门禁**：实现 `npm run check:consistency`（`scripts/check-consistency.ts`），校验 `packages/domain` 与 `packages/rubric-core` 零外部框架/DB 驱动导入，以及文档命令、`.env.example` 与源码读取一致

### 2.2 V0 回退保障与向目标技术栈迁移（Phase 1 ~ Phase 3）
- [x] **Phase 1（异步仓储边界解耦，保持 V0 可运行）**：在 `packages/domain/src/ports/repositories.ts` 定义异步 Repository Ports、`RepositoryContext`（含 `runInTx`）与 `DatabaseMaintenancePort`；在 `packages/infrastructure/src/repositories/` 实现 `SqliteRepository` 与 `createRepositoryContext`（`DB_DRIVER=sqlite|postgres` 开关），将 `apps/api/src/*.ts`、`apps/worker/src/worker.ts`、`packages/agent-harness/src/*` 与 `server.ts` 中的直接 `DatabaseSync` 调用剥离并在 `npm run check:consistency` 中固化边界门禁（已初始化 Git 并打基线 Tag `v0.1.0-sqlite-standalone`）
- [x] **Phase 2（PostgreSQL 17 适配与双向迁移工具）**：在 `packages/db/src/pg/` 落地 `DOC-04` 全量 26 张 V1 Drizzle 表与 `0001_init_v1.sql`（含 `JSONB`、`TIMESTAMPTZ`、`BOOLEAN`、`BIGSERIAL`、追加防篡改触发器与 V3 延迟类型）、真实 `db:migrate` / `db:seed` 脚本及 `PgRepository`（`FOR UPDATE SKIP LOCKED` 队列抢占、`pg_dump -Fc` 与服务端主版本对齐校验）；交付 `scripts/migrate-sqlite-to-pg.ts` 正向迁移与 `scripts/export-pg-to-sqlite.ts` V0 应急反向回退脚本并完成 26 表一致性与类型转换单测（因当前无本地 PG17 实例，实库往返演练待接入 PG17 测试机后补跑）
- [x] **Phase 3（Bun + Hono + 独立 Worker 与离线容器）**：将 `apps/api/src/` 全量迁至纯 Web 标准 **Hono**（`hono`、`hono/cookie`、`streamSSE`、`c.req.parseBody()`、Origin CSRF 与 `/healthz`），在 `packages/infrastructure/src/security.ts` 兼容原生 `Bun.password` Argon2id；新增独立入口 `apps/api/src/index.ts`（支持 `Bun.serve` 与静态托管 `SERVE_STATIC=true`）与 `apps/worker/src/index.ts`（支持 `SIGTERM` 优雅停机与每日凌晨 `BACKUP_RUN` / `ARTIFACT_GC` 幂等 Cron）；交付 `docker/Dockerfile`（`oven/bun:1-debian` + `postgresql-client-17`）、`docker-compose.yml`（`pgvector/pgvector:pg17` + `api` + `worker`）与 `check:consistency` Phase 3 纯 Hono 门禁（保留 `server.ts` + `DB_DRIVER=sqlite` 作为 V0 一键回退入口）

### 2.3 V1 运维与测试补强（可选加固）
- [x] **W3.1 全链路 E2E 回归与并发/安全隔离测试**（`tests/e2e/w3-full-regression.test.ts`，`npm run test:e2e`）：基于真实 Hono HTTP + Cookie 会话 + Worker 队列闭环覆盖 `DOC-06` W3.1 **7 大核心剧本**（多角色越权与可见范围/`SYS_ADMIN` 脱敏、跨行业回避、打分期间全角色隔离、`CompleteRound` 并发出分竞态行锁与事务守卫、`1x 200 / 2x 409` 验收、多轮次按次截断 `85` 与 0 任务节点确认推进、3 次失败 `TERMINATED` + `409 MAX_ROUNDS_REACHED`、`VoidRound` 恢复中止项目与跨节点撤回拦截、5 次错密锁定 `423` / 强制改密 / 禁用改密即时踢出 / `Origin` CSRF + `SameSite=Lax`）；浏览器级 Playwright 界面交互重放因当前容器无 Chromium 二进制未执行，可在含 Playwright/Chromium 宿主按需扩展。

### 2.4 V2（AI 多模态辅助预审）
- [ ] 离线文档转 PDF 与防泄密在线预览 Sidecar（LibreOffice + Noto CJK 字体 + `pdf.js` 姓名工号水印），挂载至 `<DocumentPreviewSlot />`
- [ ] 视觉解析（`VISION_PARSER`）与 `MinerU/Docling` 解析服务对接，提取文档表格与架构图页码索引
- [ ] 多模态 AI 辅助预审（`PRE_REVIEW`）：生成带原文页码的参考分与意见（严格隔离不计入正式得分），挂载至 `<AiSuggestionSlot />` 与页码真实性校验器
- [ ] 出分意见汇总起草（`OPINION_SUMMARY`），挂载至 `<OpinionSummarySlot />` 供 PMO 确认编辑
- [ ] Harness 黄金评测集离线回归与 HITL 专家改分偏差统计

### 2.5 V3（日常研发管控与能力成果治理 — 硬门禁：需先完成 2.2 Phase 2 迁回 PG17）
- [ ] 日常研发月报防注水交叉核查（`MONTHLY_AUDIT`）及内网 Git/工单只读 MCP Server 对接
- [ ] 能力成果全要素抽取（`CAP_EXTRACT`）、能力台账（`capability_asset`）与上下游血缘图谱（`entity_link`）增量迁移
- [ ] 基于向量检索（`CAP_EMBEDDING` / `pgvector`）与重叠判重（`CAP_DEDUP`）的新项目查重引擎

---

## 三、已调整 / 已替代（Deprecated / Superseded）

- [~] **V0 单机运行基线暂代 PostgreSQL 17 + Drizzle ORM + `pg_dump -Fc`**：当前先以 **Node.js 22 内置 `node:sqlite`（WAL 模式）** 落地为 V0 单机零依赖基线与回退锚点（业务表结构、事务边界与防篡改触发器与 `DOC-04` 同构，冷备份由 `BACKUP_RUN` 执行 `VACUUM INTO` 替代）；正式向 PG17 的回切与双向迁移方案已列入 2.2 节及 [`migration-rollback.md`](migration-rollback.md)。
- [~] **V0 单进程开发/回退入口与拆分架构共存**：本地开发与 AI Studio 预览保留 `server.ts`（Node 22 + Vite 中间件 + 挂载 Hono `/api/v1` + 可选嵌入式 Worker）以收敛端口 `3000`；生产容器与目标环境已拆分独立 `apps/api/src/index.ts`（Bun + Hono）与 `apps/worker/src/index.ts` 守护进程。
- [~] **纯 Cookie 会话传输策略**：为兼容 HTTPS 嵌入式 iframe 预览及本地 HTTP 开发环境，在保留 `HttpOnly` Cookie 与 `Origin`/`Referer` 校验的同时，补充了**仅内存态 Bearer Token** 鉴权通道（严禁写入 `localStorage`）。

---

## 四、已取消 / 不纳入范围（Canceled / Out of Scope）

- [-] **外部 SSO / OAuth2 第三方登录集成**：遵循纯内网物理隔离基线，V1 取消外部身份源接入，统一采用内建账号密码与批量表格导入。
- [-] **V1 引入 Python / Redis / DuckDB / LibreOffice**：按 `DOC-02` 低运维原则取消上述重型中间件，队列与统计分析全部复用原生数据库与 JS 生态库（`exceljs`、`mammoth`）。
- [-] **AI 评分计入最终成绩**：永久取消该路径，V1 不对项目自动打分，V2 参考分亦与专家最终算术均分严格物理隔离。
- [-] **以下 PRD 待定扩展规则（按已定稿规格保持关闭）**：
  - [-] 专家加权评分（确定采用等权算术平均）；
  - [-] 单节点多评审“部分合格即推进”（确定须所挂评审全部合格方推进）；
  - [-] 除所属行业回避外再叠加项目成员自动回避（V1 确定仅按行业回避，同行业专家系统自动屏蔽）。
