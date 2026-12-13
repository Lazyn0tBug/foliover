# foliover — `only-review` 评审原型实施规划（Implementation Plan）

> **文档编号**：DOC-06-IMPL-PLAN
>
> **文档版本**：v5.3-only-review（`only-review` 原型重构与验证路线图）
>
> **前置输入**：`00_ONTOLOGY` $\cdot$ `01_PRD` $\cdot$ `02_ARCH` $\cdot$ `03_API` $\cdot$ `04_DB` $\cdot$ `05_AI_HARNESS`
>
> **目标受众**：技术负责人、全栈工程师、测试工程师
>
> **规划目标**：基于统一后的“项目 — 有序阶段脉络 — 插件化活动（分支链表执行）”本体与“AI 编译异构评分体系 + 确定性汇总”设计，分 **4 个阶段（P0~P3）** 完成 `only-review` 轻量化评审原型重构与全链路验证。

---

## 1. 总体实施原则

1. **先立契约与单测，再改接口与前端**：先完成 `packages/rubric-core`（异构条目与混合判定引擎）和 `packages/domain`（极简骨架 + 分支链表投影与边界守卫）的纯 TypeScript 改造与 100% 单元测试，再推演数据库、API 与界面。
2. **保留既有底座优势**：复用当前仓库已验证通过的 Argon2id 会话安全、Origin CSRF 守卫、`RepositoryContext` 异步仓储边界、AES-256-GCM 模型密钥托管、内部模型管理与 OpenAI 兼容网关、ExcelJS 与 Bun 原生 Hono 入口（开发期 Vite `3000` + API `3001`，生产单进程 `bun run start`）。
3. **严格控制原型边界**：移除强流程节点锁与强制二进制文件上传门槛；所有材料统一走 `MaterialRef`（含 `isOnline` 属性）；非 `REVIEW` 活动类型只保留骨架扩展位。

---

## 2. 分阶段工作包拆解（P0 ~ P3）

### 阶段 P0：本体与全套规范文档收口（已完成）

- **交付物**：
  - `docs/00_ontology.md`：确立三元骨架、`REVIEW` 内聚细节、分支链表（完成态/三结果/撤回标记正交分离 + Leaf-only Revoke）与 AI 编译边界；
  - `docs/01_prd.md` ~ `docs/06_impl_plan.md`、`todo.md`、`README.md` 同步完成自洽对齐。

---

### 阶段 P1：核心契约与领域内核重构（`packages/rubric-core` + `packages/domain`）

| 工作包                                | 所属模块               | 关键交付与验收标准                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| :------------------------------------ | :--------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **P1.1 异构评分契约与确定性裁决内核** | `packages/rubric-core` | • 定义 `HybridRubricSchemaDTO`（支持 `SCORE` / `PASS_FAIL` / `THRESHOLD` / `TEXT` 4 类条目、`isVeto`/`isGate`、多专家聚合规则 `MEAN` / `UNANIMOUS_PASS` / `MAJORITY_PASS` / `AVG_THEN_COMPARE` / `COLLECT_COMMENTS`、以及 `verdictRule` & `defaultRetryPolicy`）。<br>• 实现 `buildSubmissionValidator`、`evaluateExecutionVerdict`（定点整数算分 + 门禁一票否决 + 阈值比较 + 三态结果判定）与 `simulateRubricVerdict`。<br>• **验收**：单元测试覆盖纯分数、纯门禁、混合一票否决、阈值多数/全票及精度四舍五入边界。 |
| **P1.2 极简骨架与 `REVIEW` 活动插件** | `packages/domain`      | • 建立 `skeleton/`（`Project`, `StageDefinition`, `Activity`, `MaterialRef`）与 `activities/review/` 隔离目录，并定义新异步仓储端口契约。<br>• 实现分支链表核心函数：`projectReviewActivityState`、`startReviewExecution`、`completeReviewExecution`、`revokeReviewExecution`（校验 Leaf-only）、`abortAndRevokeExecution`、行业回避推荐与专家替换。<br>• **验收**：`bun test packages/domain` 覆盖分支链表 3 种典型拓扑（连续再评终止、末端撤回再评通过、中间多次撤回旁枝推进）、撤回不消耗额度及非末端撤回拦截。  |

---

### 阶段 P2：持久化、同步 Excel 编译与 Hono 接口（`packages/db` + `packages/infrastructure` + `packages/agent-harness` + `apps/api`）

| 工作包                                         | 所属模块                                             | 关键交付与验收标准                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| :--------------------------------------------- | :--------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P2.1 数据库 Schema 与分支链表物理约束**      | `packages/db` / `packages/infrastructure`            | • 落地新版 SQLite DDL（含 `stage_definition`, `project`, `activity`, `rubric`, `review_activity_spec`, `review_execution`, `review_execution_expert`, `review_submission`, `review_submission_item`）与三条关键部分唯一索引 `uq_exec_active_root`、`uq_exec_active_child`、`uq_exec_in_flight`。<br>• 实现 `SqliteRepository` 新端口与种子数据（预置有序阶段、示范项目、多类型评分体系及待评活动），同步更新 `PgRepository` / Drizzle Schema 保持双驱动契约一致。 |
| **P2.2 同步 Excel AI 编译与降级解析**          | `packages/agent-harness` / `packages/infrastructure` | • 升级 `exceljs` 预处理器：合并单元格展开、批注拼接、条件/百分比特征提取。<br>• 实现 `compileExcelToRubric`：有已启用模型时按优先顺序调用 `RUBRIC_COPILOT` 结构化输出 + `HybridRubricSchema` 有限自愈（返回 `aiInferences[]`）；无模型或超时时确定性启发式降级解析（`degraded: true`）。<br>• 更新 `RUBRIC_COPILOT` 对话原子工具支持异构条目与聚合规则微调。                                                                                                      |
| **P2.3 Hono REST / SSE 接口与异构 Excel 导出** | `apps/api`                                           | • 实现 `/stages`、`/rubrics`（含 `POST /rubrics/compile-excel`）、`/projects`、`/activities`（含 `materials` 编辑）、`/executions`（筹备/发起/草稿/提交/进度/退回/换人/出分/撤回/结果/导出）。<br>• 更新 `buildExecutionExportWorkbook` 支持导出混合了分值、通过率、阈值达标与专家意见汇总的 `.xlsx` 文件。                                                                                                                                                       |

---

### 阶段 P3：前端 4 大工作台重构与 E2E 回归（`src/` + `tests/e2e`）

| 工作包                                      | 所属模块                                                     | 关键交付与验收标准                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| :------------------------------------------ | :----------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P3.1 异构动态评分表与评分体系工坊**       | `src/components/sdui` / `src/features/rubrics`               | • 升级 `<RubricFormRenderer />` 动态渲染 `SCORE`（滑块/步长）、`PASS_FAIL`（通过/不通过单选 + 一票否决标识）、`THRESHOLD`（实测数值输入与目标阈值提示）和 `TEXT`（评审意见框）。<br>• 重构 `RubricsView`：顶部突出「上传 Excel 一键生成评分体系」，直观标记 AI 推断摘要；右侧支持逐项切换条目类型/聚合规则/阈值/一票否决并实时预览生成评分表；保留左侧 AI 助手微调与单步撤销。                                                                                                                                       |
| **P3.2 项目—阶段分组—活动与分支链表工作台** | `src/features/projects` / `src/features/reviews`             | • 重构项目详情页：按 `Stage` 顺序分组展示项目下的评审活动，支持新建评审活动、编辑材料说明（含 `isOnline` 开关与线上链接）与再评约定；<br>• 交付评审活动执行管理视图：支持评分表/专家并行筹备、打分进度监控、退回/换人、一键汇总出分、**分支链表历史树可视化**（清晰标示主链有效节点与 `revoked` 旁枝节点）、末端撤回与发起新再评、导出汇总 Excel；<br>• 精简专家打分台与工作台待办路由；保留轻量人员/专家管理与模型配置页。                                                                                          |
| **P3.3 全链路 E2E 回归与文档门禁收口**      | `tests/e2e` / `scripts/check-consistency.ts` / `tutorial.md` | • 更新 E2E 套件验证：Excel 同步编译与降级 $\rightarrow$ 人工校准生成评分表 $\rightarrow$ 分配专家（行业回避） $\rightarrow$ 多专家异构填报与盲评隔离 $\rightarrow$ 汇总出分（含一票否决与阈值比较） $\rightarrow$ 末端撤回 + 再评分支链表不覆盖历史 $\rightarrow$ 并发冲突（`uq_exec_active_root` / `uq_exec_active_child` / `409`）及安全鉴权；<br>• 同步更新 `tutorial.md`（对接新版演示流程与页面路径）并确保 `bun run lint`、`bun run check:consistency`、`bun run build`、`bun test`、`bun run test:e2e` 全绿。 |
