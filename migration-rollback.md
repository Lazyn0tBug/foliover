# foliover — V0 回退保障与向目标技术栈迁移方案

> **文档定位**：本方案旨在解决当前可运行实现（V0 单机版）与 `docs/01~06`（目标架构）之间的基线分叉问题，确立 **“V0 稳定回退为底座、按三阶段渐进迁往 Bun + Hono + PostgreSQL 17、并同步消弭文档与代码不一致”** 的工程演进规范。
>
> **实施进度**：截至当前基线，**一致性清理、Phase 1（异步仓储边界解耦，`v0.1.0-sqlite-standalone`）、Phase 2（PG17 Drizzle 26 表适配与双向迁移 CLI）及 Phase 3（Hono 网关、Bun/独立 Worker 每日 Cron 与 Docker 离线编排，`v0.3.0-bun-hono-docker`）均已编码落地并完成本地静态与单元/集成验收**；实库 PG17 往返演练与 `docker compose` 镜像拉起待接入外部 PG17/Docker 主机后补跑确认。

---

## 1. 现状审计：基线分叉与环境边界

### 1.1 “三本账”分叉对照表

| 维度                 | `docs/01~06` & `README.md` §1~§5（目标架构）                                        | 当前代码实际实现（V0 基线）                                                                                                                                            | 影响评估与处置定调                                                                                                   |
| :------------------- | :---------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------- |
| **数据库引擎**       | PostgreSQL 16/17 + Drizzle ORM + `JSONB` + `FOR UPDATE SKIP LOCKED` + `pg_dump -Fc` | Node.js 22 内置 `node:sqlite`（WAL 模式）+ `TEXT` 存储 JSON + `VACUUM INTO` 备份                                                                                       | **合理且可保留为 V0 锚点**：SQLite 单写者天然消除 V1 单机并发出分竞态，零外部中间件开箱即用；但 V3 前必须迁回 PG17。 |
| **Web / 队列运行时** | Bun Monorepo + Hono（API）+ 独立 `apps/worker` 守护进程 + 独立前端容器              | Node 22 (`tsx` / `node`) + Express (`/api/v1`) + Vite 8（开发）/ `dist/` 静态托管（生产）+ 进程内 `setInterval` Worker                                                 | `packages/domain` 与 `packages/rubric-core` **严格保持零外部依赖**；耦合仅在路由胶水与同步 `DatabaseSync`。          |
| **仓储边界**         | `packages/domain/src/ports/` + `packages/infrastructure/src/repositories/`          | 缺少 `ports/` 与仓储层，`apps/api/src/routes-*.ts` 与 `apps/worker/src/worker.ts` 直接调用同步 `db.prepare()` 及 `datetime('now')`                                     | **迁移首道必经关卡**：必须先抽象异步 Repository Ports 并用 `SqliteRepository` 包裹，才能低成本换库。                 |
| **密码与密钥原语**   | `Bun.password`（Argon2id 64MB / 3 次）+ AES-256-GCM（`APP_MASTER_KEY`）             | `argon2` npm（Argon2id 64MB / 3 次，兼容旧 `scrypt$` 登录透明升级）+ AES-256-GCM                                                                                       | **已对齐且格式互通**：标准 PHC `$argon2id$` 与 `iv:tag:ciphertext` 跨栈通用，迁移零成本。                            |
| **会话传递**         | `HttpOnly; SameSite=Lax` Cookie + `Origin` 校验                                     | `HttpOnly` Cookie + `Origin`/`Referer` 校验 + 内存态 `Bearer` 降级通道（不落 `localStorage`）                                                                          | 保留兼容 HTTPS iframe 预览与标准内网浏览器，Phase 3 迁 Hono 时原样继承。                                             |
| **目录与脚手架**     | `apps/web`、`apps/api/src/modules/*`、`docker/`；`bun run db:migrate/seed`          | 前端在根目录 `src/`，后端为 3 个路由大文件；启动自动 `runMigrations` + `seedDatabase`；残留 `react-example`、`@google/genai`、`GEMINI_API_KEY`、`fonts.googleapis.com` | 需清理模板残留并重写 `README.md` 基线说明，终结文档互搏。                                                            |
| **接口与运维细节**   | `GET /api/v1/admin/health` 含 `backupClientAligned`；每日凌晨自动备份与 GC          | `/admin/health` 返回 `storageEngine`；`BACKUP_RUN` 与 `ARTIFACT_GC` 需显式入队触发，尚无每日 cron                                                                      | 在一致性清理与 Phase 2/3 中补齐。                                                                                    |

### 1.2 当前开发/预览环境的数据库能力边界

1. **本地容器实测边界**：当前运行容器内置 `Node.js v22.23.5`（含 `node:sqlite`）与 `/usr/local/bin/bun`，**未安装本地 `postgres`、`psql`、`pg_dump`、`docker` 或 `sqlite3` CLI**。因此 V0（`node:sqlite`）是目前唯一能在无外部服务条件下完整闭环运行的底座。
2. **云端托管选项评估（AI Studio 环境）**：
   - **Cloud SQL (PostgreSQL)**：平台支持开通托管 PostgreSQL 实例，适合在预览期提前验证 Drizzle Schema 与迁移脚本，但**受限于两项约束**：① 仅适用于联网云端联调，无法用于企业物理断网内网交付；② 平台 Cloud SQL 集成流程要求配套绑定 Firebase Auth / OAuth，与 `DOC-01`/`DOC-02` 的零外部 SSO 规范冲突（若启用调试，必须将云端 Auth 隔离在最外层适配器，避免渗入业务层）。
   - **Firebase (Firestore)**：NoSQL 模型无法承载 `DOC-04` 的强事务外键、防篡改审计触发器、`FOR UPDATE SKIP LOCKED` 队列及 V3 `pgvector`/`tsvector` 能力，**不纳入迁移或回退路线**。

---

## 2. V0 回退保障方案（Rollback-First Baseline）

V0（`Node 22 + node:sqlite (WAL) + Express + Vite/React 19`）不仅用于当前开箱演示与小规模内网交付，也作为未来向 PostgreSQL 17 / Bun+Hono 演进过程中的**强制回退锚点**。

### 2.1 架构与开关双保险

1. **基线冻结与独立入口保留**：
   - 在进入 Phase 1/Phase 2 前为当前稳定版本建立基线 Tag（如 `v0.1.0-sqlite-standalone`）。
   - 抽象仓储端口后，通过环境变量 **`DB_DRIVER=sqlite | postgres`**（默认 `sqlite`）切换底层适配器。任何时候将 `DB_DRIVER` 切回 `sqlite` 并指向可用 `.sqlite` 文件，即可恢复零外部中间件的单进程运行态。
2. **跨引擎不变量与零损资产约定**：
   - **密码零重设**：V0 与 PG17 均采用标准 PHC Argon2id 字符串，用户密码无需重置即可双向迁移。
   - **文件与密钥零重加密**：`STORAGE_ROOT/artifacts`（SHA-256 内容寻址物理文件）与 `ai_model_config.api_key_encrypted`（`APP_MASTER_KEY` 加密）完全独立于数据库引擎，切换或回退只需保持同一个 `APP_MASTER_KEY` 与磁盘卷。

### 2.2 PostgreSQL 17 → V0 SQLite 应急反向回退机制

当 PG17 上线初期遇到内网数据库运维故障或未知性能回归时，允许在停写窗口内执行 **PG17 $\rightarrow$ V0 SQLite 反向导出**回退单机模式：

1. **回退执行流程**：
   - ① 停止 API 与 Worker 写入（保留只读或进入维护提示）。
   - ② 运行反向导出工具 `scripts/export-pg-to-sqlite.ts --target ./data/foliover_rollback_<ts>.sqlite`：
     - 按 V1 26 张表的外键拓扑顺序从 PG17 全量读取；
     - 执行逆向类型转换：`JSONB` $\rightarrow$ `JSON.stringify` 文本、`BOOLEAN` $\rightarrow$ `1/0`、`TIMESTAMPTZ` $\rightarrow$ UTC `YYYY-MM-DD HH:MM:SS`（对齐 SQLite `datetime('now')` 习惯）、保留原自增序列 `id`（`business_audit_log`、`review_score_item`、`async_job`、`domain_event_outbox`）与 `sqlite_sequence` 同步；
     - 导出完成后重新挂载 SQLite `trg_audit_no_update` / `trg_audit_no_delete` 防篡改触发器并开启 `PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;`。
   - ③ 自动执行 `PRAGMA integrity_check;`、`PRAGMA foreign_key_check;` 及 26 张表行数与 `review_round.final_score` 汇总核对。
   - ④ 切换 `DB_DRIVER=sqlite` 与 `DB_PATH`，启动 `bun run start` 恢复业务。
2. **回退局限声明**：V0 回退仅覆盖 V1/V2 关系数据域（26 张核心表）；一旦系统正式进入 V3 并大量写入 `capability_asset`（`pgvector`）与 `entity_link` 后，若回退 V0 仅能保核心项目评审闭环，能力向量检索与血缘图谱功能需降级关闭。

---

## 3. 向目标技术栈渐进迁移机制（V0 → V1 Target）

坚持 **“先解耦边界、再换数据库、最后换 Web/进程运行时”** 的三步走策略，绝不在同一发布窗口内同时更换数据库和 HTTP 框架。

### Phase 1：异步仓储边界解耦（仍在 V0 上运行）

- **目标**：消除路由与 Worker 对 `DatabaseSync` 同步 API 和 SQLite 方言的直接依赖，保持 100% V0 可运行。
- **改造清单**：
  1. **定义 Domain Ports**：在 `packages/domain/src/ports/` 下定义异步仓储接口（`AuthRepository`、`AdminRepository`、`SkillRepository`、`ProjectRepository`、`ReviewRepository`、`ArtifactRepository`、`JobOutboxRepository`）与 `TransactionManager`（`runInTx<T>(fn)`）。
  2. **实现 `SqliteRepository`**：在 `packages/infrastructure/src/repositories/sqlite/` 中实现上述接口（以 `async` 方法封装 `node:sqlite` 的 `prepare/get/all/run` 与 `BEGIN IMMEDIATE` 事务），将所有 `datetime('now')`、`INTEGER` 布尔转换收敛在 SQLite 仓储内部。
  3. **瘦身路由与 Harness**：`apps/api/src/routes-*.ts`、`apps/worker/src/worker.ts`、`packages/agent-harness/src/*` 不再直接导入 `DbClient` 或拼接 SQL，统一注入抽象 Ports。
- **验收门禁**：`npm run lint`、`bun test packages/` 与全流程 API 冒烟 100% 通过，前端体验无感知变化。

### Phase 2：PostgreSQL 17 + Drizzle 适配层与数据迁移 CLI

- **目标**：落地 `DOC-04` 全部 26 张 V1 PostgreSQL 表与双向数据迁移工具，在 `Node 22 + PG17` 下跑通真实数据库集成测试。
- **改造清单**：
  1. **Drizzle PG17 Schema 与脚本**：
     - 在 `packages/db/src/pg/` 定义 Drizzle Schema（`JSONB`、`TIMESTAMPTZ`、`BOOLEAN`、`BIGINT`/`GENERATED ALWAYS AS IDENTITY`）及首期 SQL 迁移；
     - 在 `package.json` 补齐真实可用的 `db:migrate` 与幂等 `db:seed`；
     - 在 `packages/infrastructure/src/repositories/pg/` 实现 `PgRepository`（使用 `FOR UPDATE SKIP LOCKED` 抢占 `async_job`，`pg_dump -Fc` 实现 `BACKUP_RUN`）；
     - 对齐 `GET /api/v1/admin/health` 返回 `backupClientAligned`（校验本地 `pg_dump` 主版本与 PG 服务端一致）。
  2. **一次性迁移工具 `scripts/migrate-sqlite-to-pg.ts`**：
     - **前置校验**：检查源 SQLite 完整性与目标 PG17 空库/目标表结构版本，校验 `APP_MASTER_KEY` 一致；
     - **拓扑导入**：按 Domain A $\rightarrow$ Domain B $\rightarrow$ Domain C 外键顺序批量导入；
     - **审计表处理**：在目标 PG 库尚未对应用角色施加 `REVOKE UPDATE/DELETE` 或迁移专用会话下写入历史 `business_audit_log`，保留原始 `id` 与 `created_at`，导入后再启用只追加权限约束；
     - **序列校准**：对 `business_audit_log`、`review_score_item`、`async_job`、`domain_event_outbox` 执行 `SELECT setval(pg_get_serial_sequence(...), COALESCE(MAX(id), 1))`；
     - **核对报告**：输出 26 张表源/目标行数对比、已出分轮次 `final_score` 总和核对、在评任务数核对。
  3. **验收方式**：在具备 Docker / PG17 的内网测试机跑通 `migrate-sqlite-to-pg` 与反向回退 `export-pg-to-sqlite` 往返演练（如需在云端预览提前联调 PG，仅将 Cloud SQL 连接接入 `PgRepository` 测试配置，不把云端 Auth 写入主业务域）。

### Phase 3：运行时迁往 Bun + Hono + 独立 Worker 与离线容器

- **目标**：完成向 `docs/` 终态拓扑的最后一步割接。
- **改造清单**：
  1. **HTTP 网关切 Hono**：由于接口逻辑已抽离至 Ports + Domain Actions，仅替换 HTTP 中间层（当时的 `middleware.ts`，现为 `apps/api/src/http/`）与路由注册为 Hono（沿用 Cookie + 内存 Bearer + `Origin` CSRF + SSE 流式推送）。
  2. **进程与定时任务拆分**：将 `apps/worker` 从 HTTP 进程剥离为独立守护进程（支持 `SIGTERM` 优雅停机与多 Worker `SKIP LOCKED` 并发），并补充每日凌晨定时触发 `BACKUP_RUN` 与 `ARTIFACT_GC` 的 Cron 调度。
  3. **离线容器交付**：编写 `docker/Dockerfile`（`oven/bun` + 显式安装 `postgresql-client-17`）与 `docker-compose.yml`（内含 `pgvector/pgvector:pg17`），对齐 `DOC-06` W1.6 / W3.3 离线交付标准。

---

## 4. V3 迁移成本与前置硬门禁

- **V3 强依赖能力**：`docs/01~05` 规划的 V3 能力成果台账与防重复建设查重依赖 `pgvector`（HNSW 向量检索）、`tsvector` 全文检索以及多实例并行 MCP 核查。
- **成本对比**：
  - **若强行在 SQLite 推进 V3**：需引入非标准向量扩展与 FTS5 专有查询代码，后续迁回 PG17 时**100% 返工**。
  - **按本方案先在 V1 落地 Phase 1 + Phase 2**：V3 启动前换库工作已收敛至仓储层与迁移脚本，预计仅需 **3~5 人日**即可完成库切换与双端核验，且前端 SDUI 与核心评审领域零改动。
- **硬性门禁**：**立项启动 V2 独立解析队列并发或 V3 `capability_asset` / `entity_link` 之前，必须完成 Phase 1 与 Phase 2 迁回 PostgreSQL 17。**

---

## 5. 文档与代码一致性消弭行动项

为彻底消除“三本账”，在启动 Phase 1 前优先完成以下低风险收敛工作：

1. **清理脚手架残留**：
   - `package.json`：`name` 从 `react-example` 改为 `foliover`；移除零引用的 `@google/genai`；明确或统一 Node/Bun 测试命令。
   - `.env.example`：移除 `GEMINI_API_KEY` 与 `APP_URL` 模板行，保留内网真实环境变量与未来 `DATABASE_URL` 注释占位。
   - `index.html`：移除 `fonts.googleapis.com` 外链，改为纯内网系统字体栈。
   - `metadata.json`：评估并清理或备注 `MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API` 模板能力标识（确保纯私有化定位清晰，同时不破坏托管预览兼容性）。
2. **修正 `README.md` 基线表述**：
   - 明确区分 **「V0 当前可运行基线（Node 22 + SQLite WAL）」** 与 **「V1+ 目标架构（`docs/01~06`：Bun + Hono + PG17）」**，修正第 3 节绝对化表述、第 4 节目录树与第 5.2 节无效命令。
3. **补充自动化架构门禁脚本**：
   - 新增 `npm run check:consistency`：静态扫描 `packages/domain` 与 `packages/rubric-core` 禁止导入外部框架或数据库驱动；核对 `package.json` scripts 与文档命令、`.env.example` 与 `process.env.*` 读取键保持一致。
