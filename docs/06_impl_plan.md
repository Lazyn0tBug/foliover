# foliover — 研发实施与排期规划（Implementation Plan）

> **文档编号**：DOC-06-IMPL-PLAN
>
> **文档版本**：v4.0（流程与评审解耦、计分规则可配置）
>
> **前置输入**：`01_PRD`、`02_ARCH`、`03_API`、`04_DB`、`05_AI_HARNESS`
>
> **目标受众**：技术负责人（Tech Lead）、全栈研发团队、测试与运维负责人
>
> **规划目标**：基于四层依赖倒置架构（`Domain/Ontology` $\rightarrow$ `Application/Harness` $\rightarrow$ `Interface/API` $\rightarrow$ `Infrastructure/DB`），制定 **6 周（4 个核心里程碑）完成 V1 极简内网闭环上线**的实施路线图，将横切基础设施与高复用组件全部前置，确保各阶段负载均衡、风险早暴露。

---

## 1. 总体研发策略与依赖倒置顺序

为避免前后端联调阻塞、M2 后期工作量积压以及内网部署环境临上线踩坑，V1 实施严格遵循以下四项工程原则：

1. **横切底座与契约先行（M0 第 1 周锁定）**：
   * 在写任何业务接口前，先在 M0 锁定 `packages/rubric-core`（共享校验与算分）、`packages/domain`（业务本体与端口接口）、`DOC-03-API` DTO 类型、**双轨日志底座（`X-Trace-Id` + `pino` + `recordAuditLog`）** 以及 **幂等种子脚本（`db:seed`）**。一经锁定，前端团队即可基于统一契约并行开发 React 19 页面。
2. **高复用组件前移削峰（M1 承接 SDUI 与文件存储）**：
   * 将 **React 19 `<RubricFormRenderer />` 动态表单引擎** 与 **统一文件安全校验/内容寻址存储适配器** 提前至 M1 落地（直接服务于 M1 的评审模板配置预览与旧表导入），使 M2 得以轻装上阵，专注攻克打分隔离、专家分配与行业回避、出分与纠错（退回、更换、作废）。
3. **离线环境与备份能力早验证（M1 末完成冒烟）**：
   * 不将离线 Docker 镜像打包与 `pg_dump` 备份验证留到第 6 周；在 M1 末即完成纯内网离线镜像构建（验证 `postgresql-client-17` 客户端版本对齐）与备份脚本冒烟测试。
4. **V1 零冗余边界严守**：
   * V1 研发期间严禁提前引入 Python Sidecar、LibreOffice、在线 PDF 预览或 V3 能力表物理建表迁移，确保第 6 周准时交付仅含 `Bun` + `PostgreSQL` 的高可靠内网安装包。

---

## 2. V1 研发里程碑与 Sprint 拆解（共 6 周）

### 里程碑 M0（第 1 周）：Monorepo 工程底座、双轨日志、核心契约与种子环境

**阶段目标**：打通 Bun Monorepo 构建与测试流水线，落地双轨日志与审计基座，锁定前后端共享契约、数据库迁移与一键可登录的种子环境。

| 工作包 | 所属模块 | 核心交付物与验收标准 |
| :--- | :--- | :--- |
| **W0.1 工程骨架与本地数据库** | 根目录 / `docker/` | • 初始化 Bun Monorepo（`apps/web`, `apps/api`, `apps/worker` 与 `packages/domain`, `packages/rubric-core`, `packages/agent-harness`, `packages/infrastructure`）。<br>• 配置 TypeScript 严格路径别名（禁止 `Domain` 层反向引用 `Infrastructure` 或 `Interface` 层）与本地 PostgreSQL 17 开发容器。 |
| **W0.2 双轨日志与基础安全原语** | `apps/api` / `packages/infrastructure` | • **运行日志底座**：Hono 全局中间件注入/透传 `X-Trace-Id`，集成 `pino` 单行结构化 JSON 日志（按日轮转切割），统一全局异常捕获与响应信封包装。<br>• **不可篡改审计写入器**：封装事务内辅助函数 `recordAuditLog(tx, entry)` 与只追加权限约束。<br>• **安全原语**：封装 Bun 原生 `Argon2id` 密码哈希器与 `AES-256-GCM` 主密钥（`APP_MASTER_KEY`）加解密工具。 |
| **W0.3 共享业务内核与评审模板契约** | `packages/domain` / `packages/rubric-core` | • 实现 `RubricSchema` 校验器（维度满分之和 = 100、评分项之和 = 维度满分、`itemId` 唯一、满分为步长整数倍、`scoringRule` 合法）、`resolveRoundScoreCap`、`simulateScoringRule`（计分规则试算）、`buildSubmissionValidator`、`calculateSubmissionTotal`、`calculateRoundResult`（平均分四舍五入 2 位 → 按次截断 → 合格判定）、`calculateItemAverages` 与 `parseSopAnchors`。<br>• 编写覆盖边界条件的 Bun 单元测试（覆盖率 $100\%$）。 |
| **W0.4 数据库迁移、种子脚本与 Mock 网关** | `packages/db` / `packages/agent-harness` | • 编写 Drizzle ORM Schema（V1 建 26 张表，V3 的 2 张表仅保留类型定义）及首期 SQL 迁移脚本。<br>• 实现幂等引导脚本 `bun run db:seed`（初始化默认 `SYS_ADMIN` 账号、标准字典 `DEPT`/`INDUSTRY`/`CATEGORY_TAG`、默认项目流程（6 个节点，各挂接一个同名评审模板编码）、默认计分规则（最多 3 次、满分阈值 100/85/85、合格线 85）、默认 `sys_config` 上传阈值及 `ai_agent_route` 占位）。<br>• 实现标准 OpenAI 兼容协议的本地 Mock 适配器，保障纯离线环境下 AI 联调零阻塞。 |

**M0 里程碑验收门禁**：执行 `bun install && bun test && bun run db:migrate && bun run db:seed` 全绿通过；任意 HTTP 请求可在日志中追踪完整 `traceId`。

---

### 里程碑 M1（第 2~3 周）：基础支撑、模型管理、SDUI 引擎与 评审模板配置

**阶段目标**：完成用户/权限/字典/模型管理等全部平台支撑能力，交付评审模板可视化配置与 AI 助手，并完成离线 Docker 镜像与备份脚本冒烟。

| 工作包 | 所属模块 | 核心交付物与验收标准 |
| :--- | :--- | :--- |
| **W1.1 认证会话与双层权限守卫** | `apps/api` (`auth`, `middleware`) | • 实现登录（错密 $5$ 次锁定 $15$ 分钟）、登出、个人信息与首次登录强制改密拦截。<br>• 落地 `HttpOnly; SameSite=Lax` Cookie 会话管理 + 状态变更请求 `Origin` 同源头校验。<br>• 实现 `requirePlatformRole` 与 `requireProjectAccess` / `requireRoundExpert` 声明式守卫。 |
| **W1.2 统一文件适配器与平台管理台** | `apps/api` / `apps/web` (`admin`) | • **统一文件校验与存储适配器**：实现大小上限校验、Magic Bytes 二进制文件头签名检测与 `SHA-256` 内容寻址去重落盘。<br>• 用户管理界面与接口（支持 `.xlsx`/`.csv` 批量导入、禁用/重置密码秒级吊销旧会话）；动态配置（`sys_config`）与业务字典（`sys_dict`）管理台。 |
| **W1.3 模型管理组件（Registry & Router）** | `apps/api` / `apps/web` (`admin/models`) | • 实现内部模型端点 CRUD（`AES-256-GCM` 密文存储、脱敏掩码 `apiKeyMask` 展示、默认 `max_tokens: 8192`）。<br>• 实现一键连通性探针接口与界面（返回端到端首包延迟与诊断状态）及 `ai_agent_route` 主备端点热切换配置。 |
| **W1.4 React 19 SDUI 引擎与评审模板配置** | `apps/web` (`sdui`, `rubrics`) / `apps/api` | • **核心 `<RubricFormRenderer />` 动态表单引擎**：基于 `RubricSchema` 动态渲染维度/分项、评分输入框、`SOP` 悬浮气泡及实时动态校验提示。<br>• `SkillPackage` 版本管理（草稿编辑、校验后发布不可变版本、历史版本克隆与 Diff 对比）与左右两栏评审模板编辑器（右侧可视化直改：“评分表”页签 + 实时表单预览、“计分规则”页签 + 试算样例）。 |
| **W1.5 轻量 Agent Harness 与评审模板 AI 助手** | `packages/agent-harness` / `apps/worker` | • 落地 Harness V1 四支柱（模型路由解析与主备降级、Zod 校验有限自愈、草稿隔离、`agent_run_trace` 落库）。<br>• 实现 `exceljs`（合并单元格展开与批注提取）与 `mammoth` 确定性预处理 + 异步冷启动导入（`202` + `GET /jobs/:jobId`）。<br>• 实现评审模板 AI 助手 SSE 阶段推送、最近 $6$ 轮记忆传参、标准 Tool Calling 原子修改（含 `set_scoring_rule` 计分规则与 `report_unsupported_rule` 超范围说明）及前端单步撤回。 |
| **W1.6 离线容器镜像与备份冒烟** | `docker/` / `apps/worker` | • 编写多阶段离线 `Dockerfile`（集成前端静态产物、Bun 运行时与 `postgresql-client-17`）。<br>• 完成 `pg_dump -Fc` 自动双备份脚本冒烟测试，确认无客户端版本不匹配报错。 |

**M1 里程碑验收门禁**：系统管理员可配置内部模型端点并测试连通；业务管理员可通过可视化编辑与上传旧表 AI 导入两种方式完成评审表配置、预览并发布不可变版本；离线镜像可正常启动并导出可用 `.dump` 备份包。

---

### 里程碑 M2（第 4~5 周）：项目与评审主干闭环、专家分配与纠错

**阶段目标**：打通“项目建组 $\rightarrow$ 节点完成提交评审 $\rightarrow$ 上传材料 $\rightarrow$ 分配专家（行业回避）$\rightarrow$ 发起评审 $\rightarrow$ 专家打分 $\rightarrow$ 出分判定合格 $\rightarrow$ 进入下一节点 $\rightarrow$ 导出”全主干，补齐退回、更换、作废与站内待办中心。

| 工作包 | 所属模块 | 核心交付物与验收标准 |
| :--- | :--- | :--- |
| **W2.1 流程模块：项目流程、项目与节点推进** | `packages/domain/process` / `apps/api` / `apps/web` (`projects`) | • 实现**项目流程配置**（`StageDefinition`：增加节点、排序、挂接评审模板、停用）。<br>• 实现 `Project` CRUD（含所属行业，创建时按当前流程生成节点与评审任务快照）、项目成员配置及可见范围过滤。<br>• 实现节点看板（节点状态、每项评审的状态与已用次数、历次评审记录）、「提交评审」（`SubmitNode`）/「确认完成」（`ConfirmNode`），以及响应评审结果的节点推进、项目中止与恢复（`OnReviewTaskResultChanged`）。<br>• 静态检查：`domain/process` 与 `domain/review` 互不导入内部实现，只通过结果事件与挂接 ID 交互。 |
| **W2.2 评审材料上传与下载** | `apps/api` / `apps/web` | • 复用 M1 文件安全校验与去重存储适配器，实现 `POST /artifacts/upload`（纯项目级上传）与鉴权下载流接口。<br>• 支持在发起评审弹窗中勾选本次使用的材料（同一材料可被后续评审再次选用）。 |
| **W2.3 专家库、专家分配与专家打分** | `apps/api` / `apps/web` (`reviews`) | • 实现专家库维护、候选专家查询（行业回避）与系统推荐（`SuggestExperts`，待评审数少者优先）。<br>• 实现 `StartRound`（第 1 次锁定评审模板、按次数确定本次满分阈值、锁定专家与材料）。<br>• **专家打分页**：复用 M1 `<RubricFormRenderer />`，接入材料下载清单、$1.5\text{s}$ 防抖草稿自动保存与提交（`SubmitScore` 同事务双写 `review_submission` 与 `review_score_item`）。<br>• 接口层严格执行打分隔离，出分前任何角色看不到分数。 |
| **W2.4 打分进度、出分、结果与导出** | `apps/api` / `apps/web` (`reviews`) | • 实现打分进度页（仅显示状态）与 `CompleteRound` 出分事务（平均分 → 按次截断 → 合格判定，更新阶段结果）。<br>• 实现出分后的专家 × 评分项对比表与 `.xlsx` 导出（`GET /rounds/:roundId/export`）。 |
| **W2.5 纠错（退回、更换、撤回评审结果）与操作日志** | `apps/api` / `apps/web` (`reviews`, `admin`) | • 实现出分前 **退回修改（`ReturnSubmission`）**、**更换专家（`ReplaceExpert`）** 与出分后 **撤回评审结果（`VoidRound`）**（必须填写原因、本次作废不计次数、写入 `business_audit_log`、节点结果恢复到上一次、项目中止随之恢复）。<br>• 实现操作日志检索与操作前后数据对比。 |
| **W2.6 PG 原生队列加固与站内待办中心** | `apps/worker` / `apps/web` | • 完善 `async_job` 僵尸任务超时恢复与进程优雅停机（`SIGTERM`）。<br>• 实现 `domain_event_outbox` 事件中继消费者，驱动待打分、评分被退回、专家更换、待出分、结果已出、评审结果撤回等站内待办与未读提醒。 |

**M2 里程碑验收门禁**：按默认流程完整跑通一个项目的 6 个节点，用一个“没有挂评审”的节点验证「确认完成」，用一个“挂两项评审”的节点验证“全部合格才推进”；其中一个节点跑通“第 1 次不合格 $\rightarrow$ 修改后再提交 $\rightarrow$ 第 2 次平均分 90 封顶为 85 并判定合格 $\rightarrow$ 进入下一节点”，另一个节点跑通“3 次均不合格 $\rightarrow$ 评审终止、项目中止 $\rightarrow$ 撤回第 3 次评审结果 $\rightarrow$ 项目恢复 $\rightarrow$ 重新评审”；修改项目流程后已有项目节点不变；并验证“退回修改重提交”“更换专家”“撤回后结果恢复到上一次”后的分数与操作日志 100% 准确。

---

### 里程碑 M3（第 6 周）：全链路 E2E 回归、健康自检探针与纯内网正式上线

**阶段目标**：完成全系统端到端回归测试与安全越权压测，交付运维健康自检面板与离线部署包，完成内网预发 UAT 与正式上线割接。

| 工作包 | 所属模块 | 核心交付物与验收标准 |
| :--- | :--- | :--- |
| **W3.1 全链路 E2E 回归与安全隔离测试** | `tests/e2e` | • 编写自动化 E2E 回归套件，覆盖 7 大核心剧本：<br>  1. 同一人既是项目成员又是其他项目专家的权限边界；<br>  2. 行业回避：手动分配、系统推荐、更换专家均无法选到同行业专家（`422 EXPERT_AVOIDANCE_CONFLICT`）；<br>  3. 打分期间访问结果/导出接口被拦截（`403 SCORING_IN_PROGRESS`），操作日志中不出现分数；<br>  4. 多专家提交 $\rightarrow$ 退回一人修改重提交 $\rightarrow$ 出分计算；<br>  5. 第 1 次不合格 $\rightarrow$ 第 2 次按次截断 85 $\rightarrow$ 进入下一节点；第 3 次仍不合格 $\rightarrow$ 节点终止、项目中止，再发起返回 `409 MAX_ROUNDS_REACHED`；跳过节点、前一节点未完成、非业务管理员提交评审均被拦截（`409 NODE_NOT_READY` / `403`）；<br>  6. 撤回最近一次评审结果 $\rightarrow$ 结果恢复、项目当前节点回退或中止恢复 $\rightarrow$ 重新发起（次数不增加）；下一节点已提交评审后撤回被拦截；<br>  7. 账号禁用/重置密码即时踢出与 `SameSite=Lax` + `Origin` 防伪校验。 |
| **W3.2 健康自检探针与孤儿附件 GC 联调** | `apps/api` / `apps/worker` / `apps/web` | • 完成 `GET /api/v1/admin/health` 与系统管理员健康自检面板（DB 延迟、磁盘水位预警、备份客户端版本对齐状态、队列积压、模型端点健康度）。<br>• 验证每日凌晨孤儿附件（`round_id IS NULL` 超 $7$ 天）安全 GC 清理逻辑。 |
| **W3.3 纯内网离线交付包与操作手册** | `docs/ops` | • 导出纯内网离线 Docker 镜像归档包（`docker save`）、生产版 `docker-compose.yml` 与 `.env.example`（含 `APP_MASTER_KEY` 生成指引）。<br>• 交付《内网部署与灾备恢复手册》《业务管理员操作指南（评审模板与评审管理）》《评审专家打分指引》。 |
| **W3.4 预发 UAT 验收与正式上线割接** | 生产/预发环境 | • 导入真实组织架构与初始化评审表模板，组织 PMO 与业务代表完成 UAT 演练与问题清零。<br>• 执行 V1 正式环境部署与首次全量自动备份验证。 |

---

## 3. 并行研发轨道与关键路径控制

```text
时间轴        第 1 周 (M0)       第 2 周 (M1-A)     第 3 周 (M1-B)     第 4 周 (M2-A)     第 5 周 (M2-B)     第 6 周 (M3)
──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
[轨道 A: 底座与支撑]  骨架/日志/DB/Seed ──▶ 认证/权限/文件/用户 ──▶ 模型管理/离线镜像 ──▶ Outbox/队列加固 ────────────────▶ 探针/GC/离线交付
[轨道 B: 评审与标准]  rubric-core 契约 ──▶ 标准 CRUD/Harness ──▶ 评审模板AI助手    ──▶ 项目/分配/打分  ──▶ 出分/纠错/导出   ──▶ E2E 回归与 UAT
[轨道 C: 前端交互]    UI脚手架/DTO联调 ──▶ 登录/管理/模型配置 ──▶ SDUI引擎/标准配置 ──▶ 项目/打分页     ──▶ 结果对比/纠错弹窗 ──▶ 细节打磨与演练
```

* **三条关键路径保护机制**：
  1. **M0 第 4 天前锁定 `packages/rubric-core` 与 DTO 类型**：确保轨道 C（前端）无需等待后端业务接口完工，直接基于共享契约开发 `<RubricFormRenderer />` 与评审模板编辑器。
  2. **离线 Mock 模型适配器兜底**：轨道 B 在第 3 周联调 `RUBRIC_COPILOT`（评审模板 AI 助手）时优先通过 Mock 适配器跑通工具调用与自愈测试，再无缝切换至真实内部模型网关联调，杜绝外部审批阻塞进度。
  3. **M1 末即验证离线镜像构建**：确保内网基础镜像源、中文字体/依赖包与 `postgresql-client-17` 提前过关，为第 6 周留出完整的 UAT 缓冲窗口。

---

## 4. 自动化质量门禁（Quality Gates）

| 门禁层级 | 执行时机 | 核心验收指标 |
| :--- | :--- | :--- |
| **1. 架构依赖静态检查** | 每次代码提交（CI / Pre-push） | `packages/domain` 与 `packages/rubric-core` 零外部框架引入（禁止导入 `drizzle-orm`、`hono`、`react`）；业务代码零 `console.log`（强制使用 `pino`）。 |
| **2. 核心算法与规则单测** | 每次代码提交 | `RubricSchema` 校验、评分必填规则、平均分 / 按次截断 / 合格判定计算（含四舍五入精度）单元测试通过率 $100\%$。 |
| **3. 事务与权限集成测试** | 每个 Milestone 合并前 | 连接真实 PostgreSQL 17 测试库，验证 `CompleteRound` 并发行锁防重复出分、`ReturnSubmission` / `ReplaceExpert` / `VoidRound` 事务一致性、行业回避与越权拦截。 |
| **4. 离线部署与备份验证** | M1 末 & M3 上线前 | 断网环境下 `docker compose up -d` 正常拉起全栈服务，`pg_dump -Fc` 导出备份包并可在空库成功执行 `pg_restore` 还原。 |

---

## 5. V2 / V3 演进平滑衔接检查表（确保 V1 不留技术债）

在 V1 研发收尾时，逐项核对以下 5 个预留扩展点是否保持畅通：

1. **前端插槽就绪**：专家打分页已预留 `<DocumentPreviewSlot />` 与 `<AiSuggestionSlot />`，出分结果页已预留 `<OpinionSummarySlot />`，V2 挂载 `pdf.js` 与 AI 建议无需重写页面布局。
2. **AI 参考分隔离**：`review_submission` 已具备 `reviewer_type`（`HUMAN` / `AI_AGENT`）与 `evidence_refs` 字段，且出分只统计 `reviewer_type === 'HUMAN'`，V2 写入 AI 参考分不会影响成绩。
3. **跨版本统计归口**：`review_score_item` 已同步记录 `category_tag`，V1 试运行积累的评审数据在 V2/V3 可直接生成跨版本质量分析报表。
4. **模型路由扩展就绪**：模型管理组件已支持 `CHAT` / `VISION` / `EMBEDDING` 三种能力类型，V2/V3 只需在管理后台新增对应端点并绑定路由即可启用多模态预审与向量检索。
5. **V3 本体延迟迁移隔离**：`capability_asset` 与 `entity_link` 类型定义保留在 `packages/db` 中，V1 生产库保持干净无空表，V3 启动时直接执行增量迁移脚本即可无缝挂载能力治理模块。