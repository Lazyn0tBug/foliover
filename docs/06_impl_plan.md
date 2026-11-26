# 智能项目全生命周期管理系统 — 研发实施与排期规划（Implementation Plan）

> **文档编号**：DOC-06-IMPL-PLAN
>
> **文档版本**：v1.1（工程依赖重排与关键路径前置优化版）
>
> **前置输入**：`01_PRD`、`02_ARCH_ONTOLOGY`、`03_API`、`04_DB`、`05_AI_HARNESS`
>
> **目标受众**：技术负责人（Tech Lead）、全栈研发团队、测试与运维负责人
>
> **规划目标**：基于四层依赖倒置架构（`Domain/Ontology` $\rightarrow$ `Application/Harness` $\rightarrow$ `Interface/API` $\rightarrow$ `Infrastructure/DB`），制定 **6 周（4 个核心里程碑）完成 V1 极简内网闭环上线**的实施路线图，将横切基础设施与高复用组件全部前置，确保各阶段负载均衡、风险早暴露。

---

## 1. 总体研发策略与依赖倒置顺序

为避免前后端联调阻塞、M2 后期工作量积压以及内网部署环境临上线踩坑，V1 实施严格遵循以下四项工程原则：

1. **横切底座与契约先行（M0 第 1 周锁定）**：
   * 在写任何业务接口前，先在 M0 锁定 `packages/rubric-core`（共享校验与算分）、`packages/domain-ontology`（业务本体与端口接口）、`DOC-03-API` DTO 类型、**双轨日志底座（`X-Trace-Id` + `pino` + `recordAuditLog`）** 以及 **幂等种子脚本（`db:seed`）**。一经锁定，前端团队即可基于统一契约并行开发 React 19 页面。
2. **高复用组件前移削峰（M1 承接 SDUI 与文件存储）**：
   * 将 **React 19 `<RubricFormRenderer />` 动态表单引擎** 与 **统一文件安全校验/内容寻址存储适配器** 提前至 M1 落地（直接服务于 M1 的配表工作台实时预览与旧表导入），使 M2 得以轻装上阵，专注攻克盲评隔离、封板算分与管理员撤回逃生舱。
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
| **W0.1 工程骨架与本地数据库** | 根目录 / `docker/` | • 初始化 Bun Monorepo（`apps/web`, `apps/api`, `apps/worker` 与 `packages/domain-ontology`, `packages/rubric-core`, `packages/agent-harness`, `packages/infrastructure`）。<br>• 配置 TypeScript 严格路径别名（禁止 `Domain` 层反向引用 `Infrastructure` 或 `Interface` 层）与本地 PostgreSQL 17 开发容器。 |
| **W0.2 双轨日志与基础安全原语** | `apps/api` / `packages/infrastructure` | • **运行日志底座**：Hono 全局中间件注入/透传 `X-Trace-Id`，集成 `pino` 单行结构化 JSON 日志（按日轮转切割），统一全局异常捕获与响应信封包装。<br>• **不可篡改审计写入器**：封装事务内辅助函数 `recordAuditLog(tx, entry)` 与只追加权限约束。<br>• **安全原语**：封装 Bun 原生 `Argon2id` 密码哈希器与 `AES-256-GCM` 主密钥（`APP_MASTER_KEY`）加解密工具。 |
| **W0.3 共享领域内核与规则包契约** | `packages/domain-ontology` / `packages/rubric-core` | • 实现 `RubricSchema` 数学守恒校验器（维度之和等于总分、分项之和等于维度满分、`itemId` 唯一）、`resolveRoundDiscount`、`buildSubmissionValidator`、`calculateSubmissionTotal`、`calculateRoundScore` 与 `parseSopAnchors`。<br>• 编写覆盖边界条件的 Bun 单元测试（覆盖率 $100\%$）。 |
| **W0.4 数据库迁移、种子脚本与 Mock 网关** | `packages/db` / `packages/agent-harness` | • 编写 Drizzle ORM Schema（V1 启用的 20 张表）及首期 SQL 迁移脚本。<br>• 实现幂等引导脚本 `bun run db:seed`（初始化默认 `SYS_ADMIN` 账号、标准字典 `DEPT`/`STAGE`/`CATEGORY_TAG`、默认 `sys_config` 上传阈值及 `ai_agent_route` 占位）。<br>• 实现标准 OpenAI 兼容协议的本地 Mock 适配器，保障纯离线环境下 AI 联调零阻塞。 |

**M0 里程碑验收门禁**：执行 `bun install && bun test && bun run db:migrate && bun run db:seed` 全绿通过；任意 HTTP 请求可在日志中追踪完整 `traceId`。

---

### 里程碑 M1（第 2~3 周）：基础支撑、模型管理、SDUI 引擎与 AI 配表工作台

**阶段目标**：完成用户/权限/字典/模型管理等全部平台支撑能力，交付可视化配表工作台与 AI 配表副驾驶，并完成离线 Docker 镜像与备份脚本冒烟。

| 工作包 | 所属模块 | 核心交付物与验收标准 |
| :--- | :--- | :--- |
| **W1.1 认证会话与双层权限守卫** | `apps/api` (`auth`, `middleware`) | • 实现登录（错密 $5$ 次锁定 $15$ 分钟）、登出、个人信息与首次登录强制改密拦截。<br>• 落地 `HttpOnly; SameSite=Lax` Cookie 会话管理 + 状态变更请求 `Origin` 同源头校验。<br>• 实现 `requirePlatformRole` 与 `requireProjectAccess` / `requireRoundExpert` 声明式守卫。 |
| **W1.2 统一文件适配器与平台管理台** | `apps/api` / `apps/web` (`admin`) | • **统一文件校验与存储适配器**：实现大小上限校验、Magic Bytes 二进制文件头签名检测与 `SHA-256` 内容寻址去重落盘。<br>• 用户管理界面与接口（支持 `.xlsx`/`.csv` 批量导入、禁用/重置密码秒级吊销旧会话）；动态配置（`sys_config`）与业务字典（`sys_dict`）管理台。 |
| **W1.3 模型管理组件（Registry & Router）** | `apps/api` / `apps/web` (`admin/models`) | • 实现内部模型端点 CRUD（`AES-256-GCM` 密文存储、脱敏掩码 `apiKeyMask` 展示、默认 `max_tokens: 8192`）。<br>• 实现一键连通性探针接口与界面（返回端到端首包延迟与诊断状态）及 `ai_agent_route` 主备端点热切换配置。 |
| **W1.4 React 19 SDUI 引擎与可视化配表** | `apps/web` (`sdui`, `rubrics`) / `apps/api` | • **核心 `<RubricFormRenderer />` 动态表单引擎**：基于 `RubricSchema` 动态渲染维度/分项、评分输入框、`SOP` 悬浮气泡及实时动态校验提示。<br>• `SkillPackage` 版本管理（草稿编辑、数学守恒校验发布不可变版本、历史版本克隆与 Diff 对比）与双栏配表编辑器（右侧可视化直改 + 实时表单预览 Tab）。 |
| **W1.5 轻量 Agent Harness 与配表副驾驶** | `packages/agent-harness` / `apps/worker` | • 落地 Harness V1 四支柱（模型路由解析与主备降级、Zod 校验有限自愈、草稿隔离、`agent_run_trace` 落库）。<br>• 实现 `exceljs`（合并单元格展开与批注提取）与 `mammoth` 确定性预处理 + 异步冷启动导入（`202` + `GET /jobs/:jobId`）。<br>• 实现配表副驾驶 SSE 阶段推送、最近 $6$ 轮记忆传参、标准 Tool Calling 原子修改及前端单步撤回。 |
| **W1.6 离线容器镜像与备份冒烟** | `docker/` / `apps/worker` | • 编写多阶段离线 `Dockerfile`（集成前端静态产物、Bun 运行时与 `postgresql-client-17`）。<br>• 完成 `pg_dump -Fc` 自动双备份脚本冒烟测试，确认无客户端版本不匹配报错。 |

**M1 里程碑验收门禁**：系统管理员可配置内部模型端点并测试连通；业务管理员可通过可视化编辑与上传旧表 AI 导入两种方式完成评审表配置、预览并发布不可变版本；离线镜像可正常启动并导出可用 `.dump` 备份包。

---

### 里程碑 M2（第 4~5 周）：项目与评审主干闭环、盲评隔离与管理员逃生舱

**阶段目标**：打通“项目建组 $\rightarrow$ 附件上传绑定 $\rightarrow$ 发起盲评 $\rightarrow$ 专家打分 $\rightarrow$ 封板均分折扣 $\rightarrow$ 导出与独立定论”全主干，补齐管理员撤回逃生舱与站内待办中心。

| 工作包 | 所属模块 | 核心交付物与验收标准 |
| :--- | :--- | :--- |
| **W2.1 项目管理与阶段评审任务** | `apps/api` / `apps/web` (`projects`) | • 实现 `Project` CRUD、项目成员上下文权限配置（`OWNER`/`MEMBER`）及可见密级过滤。<br>• 实现项目详情页各阶段（立项、系统设计、初验、终验）`ReviewTask` 主线看板与历史轮次摘要。 |
| **W2.2 静态附件项目级上传与下载** | `apps/api` / `apps/web` | • 复用 M1 文件安全校验与去重存储适配器，实现 `POST /artifacts/upload`（纯项目级上传）与鉴权下载流接口。<br>• 支持在发起评审轮次弹窗中勾选已上传附件执行一次性锁定绑定。 |
| **W2.3 独立评审轮次与背靠背盲评工作台** | `apps/api` / `apps/web` (`reviews`) | • 实现 `CreateReviewRound`（创建即进入 `BLIND_SCORING`、冻结规则包、后端按 `roundNo` 自动派生折扣率、锁定专家与附件）。<br>• **专家盲评工作台**：复用 M1 `<RubricFormRenderer />`，接入附件下载清单、$1.5\text{s}$ 防抖草稿自动保存（`DRAFT`）与正式提交（`SubmitReview` 同事务双写 `review_submission` 与 `review_score_item`）。<br>• 接口层严格执行盲评隔离，封板前任何角色无法窥视他人打分细节。 |
| **W2.4 确定性封板、汇总矩阵、导出与独立评价** | `apps/api` / `apps/web` (`reviews`) | • 实现管理员盲评进度监控页（仅显示提交状态）与 `SealRound` 原子封板事务（核算算术均分与折后分、更新 `latest_round_id` 落实末次生效、重置任务评价态为 `PENDING`）。<br>• 实现封板后横向对比矩阵页与标准化 `.xlsx` 归档导出（`GET /rounds/:roundId/export`）。<br>• 实现独立结论评价卡片（`EvaluateReviewTask`，与算分彻底解耦）。 |
| **W2.5 业务管理员撤回逃生舱与审计台** | `apps/api` / `apps/web` (`reviews`, `admin`) | • 实现盲评期 **撤回特定专家意见（`WithdrawSubmission`）** 与封板后 **反封板撤回轮次（`RollbackRound`）**（强制填写原因、写入 `business_audit_log` 快照、清理明细表并回退 `latest_round_id` 指针）。<br>• 实现业务审计日志可视化检索与快照对比抽屉。 |
| **W2.6 PG 原生队列加固与站内待办中心** | `apps/worker` / `apps/web` | • 完善 `async_job` 僵尸任务超时恢复与进程优雅停机（`SIGTERM`）。<br>• 实现 `domain_event_outbox` 事件中继消费者，驱动专家指派、意见被撤回、轮次封板等站内待办与未读提醒。 |

**M2 里程碑验收门禁**：完整跑通两轮评审（第 1 轮打回 $\rightarrow$ 第 2 轮 $0.85$ 折扣封顶 $\rightarrow$ 末次生效覆盖），并验证“撤回特定专家意见重填”与“反封板重评”后均分与审计日志 100% 准确。

---

### 里程碑 M3（第 6 周）：全链路 E2E 回归、健康自检探针与纯内网正式上线

**阶段目标**：完成全系统端到端回归测试与安全越权压测，交付运维健康自检面板与离线部署包，完成内网预发 UAT 与正式上线割接。

| 工作包 | 所属模块 | 核心交付物与验收标准 |
| :--- | :--- | :--- |
| **W3.1 全链路 E2E 回归与安全隔离测试** | `tests/e2e` | • 编写自动化 E2E 回归套件，覆盖 6 大核心剧本：<br>  1. 同人跨项目兼任 `ProjectMember` 与 `ReviewExpert` 的双层权限边界；<br>  2. 盲评期间未授权访问汇总/导出接口拦截（`403 BLIND_SCORING_ACTIVE`）；<br>  3. 多专家盲评提交 $\rightarrow$ 撤回单人意见重填 $\rightarrow$ 封板均分核算；<br>  4. 反封板回退 $\rightarrow$ 重新封板 $\rightarrow$ 独立录入结论；<br>  5. 退回发起第 2 轮复评（自动 $0.85$ 折扣）与末次生效指针切换；<br>  6. 账号禁用/重置密码即时踢出与 `SameSite=Lax` + `Origin` 防伪校验。 |
| **W3.2 健康自检探针与孤儿附件 GC 联调** | `apps/api` / `apps/worker` / `apps/web` | • 完成 `GET /api/v1/admin/health` 与系统管理员健康自检面板（DB 延迟、磁盘水位预警、备份客户端版本对齐状态、队列积压、模型端点健康度）。<br>• 验证每日凌晨孤儿附件（`round_id IS NULL` 超 $7$ 天）安全 GC 清理逻辑。 |
| **W3.3 纯内网离线交付包与操作手册** | `docs/ops` | • 导出纯内网离线 Docker 镜像归档包（`docker save`）、生产版 `docker-compose.yml` 与 `.env.example`（含 `APP_MASTER_KEY` 生成指引）。<br>• 交付《内网部署与灾备恢复手册》《业务管理员操作指南（配表与评审管控）》《评审专家盲评指引》。 |
| **W3.4 预发 UAT 验收与正式上线割接** | 生产/预发环境 | • 导入真实组织架构与初始化评审表模板，组织 PMO 与业务代表完成 UAT 演练与问题清零。<br>• 执行 V1 正式环境部署与首次全量自动备份验证。 |

---

## 3. 并行研发轨道与关键路径控制

```text
时间轴        第 1 周 (M0)       第 2 周 (M1-A)     第 3 周 (M1-B)     第 4 周 (M2-A)     第 5 周 (M2-B)     第 6 周 (M3)
──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
[轨道 A: 底座与支撑]  骨架/日志/DB/Seed ──▶ 认证/权限/文件/用户 ──▶ 模型管理/离线镜像 ──▶ Outbox/队列加固 ────────────────▶ 探针/GC/离线交付
[轨道 B: 评审与配表]  rubric-core 契约 ──▶ Skill CRUD/Harness ──▶ AI配表副驾驶     ──▶ 项目/盲评/封板  ──▶ 逃生舱/导出/定论 ──▶ E2E 回归与 UAT
[轨道 C: 前端交互]    UI脚手架/DTO联调 ──▶ 登录/管理/模型配置 ──▶ SDUI引擎/配表台  ──▶ 项目/盲评工作台 ──▶ 封板矩阵/撤回弹窗 ──▶ 细节打磨与演练
```

* **三条关键路径保护机制**：
  1. **M0 第 4 天前锁定 `packages/rubric-core` 与 DTO 类型**：确保轨道 C（前端）无需等待后端业务接口完工，直接基于共享契约开发 `<RubricFormRenderer />` 与配表编辑器。
  2. **离线 Mock 模型适配器兜底**：轨道 B 在第 3 周联调 `RUBRIC_COPILOT` 时优先通过 Mock 适配器跑通工具调用与自愈测试，再无缝切换至真实内部模型网关联调，杜绝外部审批阻塞进度。
  3. **M1 末即验证离线镜像构建**：确保内网基础镜像源、中文字体/依赖包与 `postgresql-client-17` 提前过关，为第 6 周留出完整的 UAT 缓冲窗口。

---

## 4. 自动化质量门禁（Quality Gates）

| 门禁层级 | 执行时机 | 核心验收指标 |
| :--- | :--- | :--- |
| **1. 架构依赖静态检查** | 每次代码提交（CI / Pre-push） | `packages/domain-ontology` 与 `packages/rubric-core` 零外部框架引入（禁止导入 `drizzle-orm`、`hono`、`react`）；业务代码零 `console.log`（强制使用 `pino`）。 |
| **2. 核心算法与规则单测** | 每次代码提交 | `RubricSchema` 数学守恒校验、动态表单必填规则、均分折扣计算（含四舍五入精度）单元测试通过率 $100\%$。 |
| **3. 事务与权限集成测试** | 每个 Milestone 合并前 | 连接真实 PostgreSQL 17 测试库，验证 `SealRound` 并发行锁防双封板、`WithdrawSubmission` 与 `RollbackRound` 事务一致性、双层权限越权拦截。 |
| **4. 离线部署与备份验证** | M1 末 & M3 上线前 | 断网环境下 `docker compose up -d` 正常拉起全栈服务，`pg_dump -Fc` 导出备份包并可在空库成功执行 `pg_restore` 还原。 |

---

## 5. V2 / V3 演进平滑衔接检查表（确保 V1 不留技术债）

在 V1 研发收尾时，逐项核对以下 5 个预留扩展点是否保持畅通：

1. **前端插槽就绪**：盲评工作台已预留 `<DocumentPreviewSlot />` 与 `<AiSuggestionSlot />`，封板结果页已预留 `<DynamicEvalAgentSlot />`，V2 挂载 `pdf.js` 与 AI 建议无需重写页面布局。
2. **评审单人机同构**：`review_submission` 已具备 `reviewer_type`（`HUMAN` / `AI_AGENT`）与 `evidence_refs` 字段，且 `calculateRoundScore` 严格过滤 `reviewer_type === 'HUMAN'`，V2 写入 AI 预审草稿零污染风险。
3. **跨版本统计归口**：`review_score_item` 已同步记录 `category_tag`，V1 试运行积累的评审数据在 V2/V3 可直接生成跨版本质量分析报表。
4. **模型路由扩展就绪**：模型管理组件已支持 `CHAT` / `VISION` / `EMBEDDING` 三种能力类型，V2/V3 只需在管理后台新增对应端点并绑定路由即可启用多模态预审与向量检索。
5. **V3 本体延迟迁移隔离**：`capability_asset` 与 `entity_link` 类型定义保留在 `packages/db` 中，V1 生产库保持干净无空表，V3 启动时直接执行增量迁移脚本即可无缝挂载能力治理模块。