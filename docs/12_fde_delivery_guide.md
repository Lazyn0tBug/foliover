# foliover — FDE 现场交付、部署运维与定制手册

> **文档编号**：DOC-12-FDE-DELIVERY
>
> **目标受众**：前线部署工程师（Forward-Deployed Engineer, FDE）、内网运维与现场交付团队
>
> **关联文档**：快速上手 [`tutorial.md`](../tutorial.md) $\cdot$ 双栈迁移回退 [`migration-rollback.md`](../migration-rollback.md) $\cdot$ 系统与架构 [`DOC-04-ARCH`](04_arch.md) $\cdot$ 本体演进 [`DOC-11-ONTOLOGY-AUTOMATION`](11_ontology_automation.md)

---

## 1. 部署拓扑选型与生产上线

### 1.1 三种标准部署拓扑

| 拓扑形态                      | 适用场景                               | 启动方式                                                                   | 注意事项                                                                                     |
| :---------------------------- | :------------------------------------- | :------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------- |
| **A. 单机 SQLite 单进程**     | 试用、演示、小型内网单团队（≤ 50 人）  | `bun run build && bun run start`                                           | 零外部中间件；首次生产启动须配置 `APP_MASTER_KEY` 且强制改初始口令                           |
| **B. 容器全栈（PG17 + API）** | 标准内网生产环境（推荐）               | `docker compose up -d`（根目录 `docker-compose.yml`）                      | `postgres`、`api`、`worker` 隔离运行；通过 `${PORT:-3000}` 统一暴露服务端口                  |
| **C. 远端 PG17 双机拓扑**     | 数据库由 DBA 单独托管在 Linux 宿主机上 | 数据库机跑 `docker/compose.pg.yml`；应用机配 `DB_DRIVER=postgres` 独立启动 | 附件 `STORAGE_ROOT`、备份 `BACKUP_DIR` 与日志 `LOG_DIR` 留在应用机，正式环境限单台对外写附件 |

### 1.2 生产上线前必填环境变量核对

完整变量表见 `.env.example` 与 [`tutorial.md`](../tutorial.md) 第一节；生产上线必须逐项核对以下 7 项：

| 变量                         | 生产要求                                                                    |
| :--------------------------- | :-------------------------------------------------------------------------- |
| `DB_DRIVER` / `DATABASE_URL` | PostgreSQL 生产设 `DB_DRIVER=postgres`，口令特殊字符须 URL 编码             |
| `APP_MASTER_KEY`             | **必填**（`openssl rand -hex 32` 生成 64 位十六进制）；多实例必须共用同一把 |
| `SEED_INITIAL_PASSWORD`      | 首次 `db:seed` 前设为 ≥ 12 位强口令（仅首次初始化读取，写入后再改无效）     |
| `SEED_FORCE_PASSWORD_CHANGE` | PostgreSQL 正式环境首次 `db:seed` 前必须设为 `true`                         |
| `COOKIE_SECURE`              | 纯内网 HTTP 设 `false`；经 HTTPS 反向代理对外时必须设 `true`                |
| `TRUST_PROXY_HOPS`           | 直连设 `0`；经过 1 层 Nginx 反向代理设 `1`（否则客户端 IP 与来源校验不准）  |
| `DAILY_MAINTENANCE_ENABLED`  | 仅允许一台装有 `pg_dump 17` 的 Linux 实例为 `true`，其余实例一律 `false`    |

> **数据库最小权限提示**：`docker/compose.pg.yml` 默认使用超级用户建库；正式生产上线前，建议由 DBA 为应用另建仅具备目标库读写权限的普通账号。

### 1.3 Nginx / HTTPS 反向代理关键配置

当系统部署在企业 Nginx HTTPS 代理之后，需同时对齐代理超时、上传体上限与转发头：

```nginx
server {
  listen 443 ssl;
  server_name foliover.internal;

  # 须 >= 应用 MAX_REQUEST_BODY_MB（默认 60M）
  client_max_body_size 64m;
  # 须 >= 应用 HTTP_IDLE_TIMEOUT_SECONDS（默认 120s）
  proxy_read_timeout 180s;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host $host;
  }
}
```

对应应用 `.env` 必须同步配置：`TRUST_PROXY_HOPS=1`、`COOKIE_SECURE=true`。

---

## 2. FDE 客户定制分层决策指南

面对不同客户单位的研发管理差异，FDE 交付遵循**「能配置绝不改代码，必须改代码先过本体」**的三层边界，避免现场魔改破坏主干可升级性：

```mermaid
flowchart TB
  Req["客户提出新需求 / 流程差异"] --> Q1{"是否属于环节内任务、办理步骤、评分表、材料清单、检查指标或参数差异？"}
  Q1 -- "是" --> L0["L0 配置层（0 代码，直接交付）<br/>模板 / 评审模型 / Excel 评分表 / 材料集 / 系统参数"]
  Q1 -- "否" --> Q2{"是否属于内网模型接口、反代、数据库或存储挂载适配？"}
  Q2 -- "是" --> L2["L2 基础设施适配层<br/>.env / 反向代理 / 内网 OpenAI 兼容模型配置"]
  Q2 -- "否" --> L1["L1 本体受控演进层（改代码）<br/>按 DOC-11 走本体更新 → 双栈迁移 → 门禁验证"]
```

### L0：配置层定制（0 代码，优先使用）

以下客户差异全部由业务管理员或 FDE 在界面 `⚙ 配置` 中完成，**无需改动任何代码**：

| 客户差异点                   | 配置入口（`⚙ 配置`）    | 说明                                                                                 |
| :--------------------------- | :---------------------- | :----------------------------------------------------------------------------------- |
| 环节下的任务增减与前置依赖   | 任务模板                | 预设 5 个固定环节下的任务树；支持配置结束点（Barrier）与前置任务，修改仅影响新项目集 |
| 线下工作步骤与通知对象       | 办理步骤模板            | 自定义执行角色、提供/引用材料、完成方式与站内通知范围；评审共用流程可按模板覆盖      |
| 评审次数、分数上限与确认方式 | 评审模型                | 自由组合决定性/建议性、正式评审会/专家组、每次分数上限、签字材料或评分结果确认       |
| 客户自有 Excel 评分表        | 评分模型（Excel 导入）  | 经 `packages/data-io` 三级路由 + AI 解析为评分模型 3.0，在编辑台校准公式并试算确认   |
| 要求提交的材料清单           | 材料名录 & 材料集       | 维护材料标签、默认提交方与必需项；项目集内可按批次发布和动态增改                     |
| 月报与测试评价指标           | 评价项（任务模板/任务） | 按检查任务定制评价项与可选取值                                                       |
| 部门/行业字典与上传限制      | 系统参数与字典          | `admin` 维护部门/行业编码、`material.maxSizeMb`、`material.allowedExts` 等           |

### L1：本体受控演进层（必须改代码时的标准路径）

当客户需求涉及**新增业务对象、修改状态推出逻辑、变更权限/盲评边界或新增强约束不变量**时，严禁在页面或单个接口打临时补丁，必须按 `AGENTS.md` 与 `DOC-11` 走受控路径：

1. **先改本体与文档**：同步 `docs/01_business_model.md`、`docs/02_ontology_design.md` 与 `packages/ontology/`（暂未收口的差异记入 `drift-ledger.ts`）；
2. **双栈同步落库**：同时编写 SQLite 与 PostgreSQL 迁移，并在 PG 迁移后更新 `structure-snapshot.json`（`bun run db:structure:write`）；
3. **三域归口实现**：
   - 业务域状态变更统一经 `emitWorkflowFact`（编译期强约束本体坐标与公开/敏感分区）；
   - 技术/运维配置变更经 `emitGovernanceFact`；
4. **全量验证放行**：
   ```bash
   bun run check:consistency
   bun run lint
   bun run test
   bun run test:e2e
   bun run test:pg:docker   # 有 Docker 时验证双库一致
   ```

### L2：基础设施与内网环境适配

- **内网大模型接入**：在 `admin` →「模型」配置企业内网 OpenAI 兼容端点（如 vLLM / Ollama / 内网网关），按 `priority` 排主备顺序；模型全部不可用时，Excel 导入自动降级为离线规则解析，不阻塞交付。
- **数据迁移与历史数据初始化**：批量人员通过 `.xlsx` 声明式模板导入（DuckDB 清洗预览）；从 SQLite 试验库升迁至 PostgreSQL 17 使用 `bun run db:migrate:sqlite-to-pg -- --auto-migrate`。

---

## 3. 日常运维、备份恢复与故障排查

### 3.1 按追踪号（`traceId`）快速排障

系统前后端全链路贯穿 `X-Trace-Id`：

1. 页面出现服务端故障（5xx）、网络异常或长任务失败时，错误提示末尾会自动附上 **8 位追踪号前缀**（如 `[a1b2c3d4]`）；
2. 登录应用主机，在 `LOG_DIR`（默认 `./data/logs`）按日期日志文件检索该前缀，即可串联查看 `http.request`、`model.call_failed`、`long_job.failed` 或 `client.render_failed` 完整堆栈（口令与密钥已自动 `[REDACTED]`）。

### 3.2 常见线上问题速查

| 现象                                    | 常见原因                                                                | 排查与处理                                                                                  |
| :-------------------------------------- | :---------------------------------------------------------------------- | :------------------------------------------------------------------------------------------ |
| 经 IP 或域名登录/提交报 `403`           | 反向代理未透传 `Host` / `X-Forwarded-Proto`，或 `TRUST_PROXY_HOPS` 未设 | 核对 Nginx `proxy_set_header` 与 `.env` 中 `TRUST_PROXY_HOPS`、`COOKIE_SECURE`              |
| 重启后模型调用报解密失败                | 未固定 `APP_MASTER_KEY`（留空时每次启动生成临时密钥）                   | 在 `.env` 写入固定 64 位十六进制 `APP_MASTER_KEY`，并在模型页重新保存 API Key               |
| 模型页显示「最近调用失败（连续 N 次）」 | 内网模型超时、鉴权失败（401）或地址变更                                 | 在日志检索 `model.call_failed` 看具体分类；修改地址后须重填 API Key 才会清零状态            |
| 长任务提示「任务已中断」                | 执行期间 API 进程重启或超过 90 秒无心跳                                 | 确认无 OOM/进程重启后重新发起；原任务已安全标为失败，不会产生脏数据                         |
| 多台应用连同一 PG 时材料打不开          | `STORAGE_ROOT` 存在各应用机本地磁盘                                     | 正式环境只保留一台写附件的应用主机，或将 `STORAGE_ROOT` 挂到共享 NFS/存储卷                 |
| 每日备份失败（`backup.failed`）         | 备份所在主机未安装 `pg_dump` 17 或版本不匹配                            | 在 Linux 备份机确认 `pg_dump --version` 为 17；其余节点设 `DAILY_MAINTENANCE_ENABLED=false` |

### 3.3 备份、恢复与版本升级检查表

1. **联动备份策略**：
   - 数据库备份（`BACKUP_DIR`）仅含结构化数据，**不包含** `STORAGE_ROOT` 中的项目资料与附件；
   - 运维定时任务需同时备份 `BACKUP_DIR` 与 `STORAGE_ROOT`，并定期抽检恢复可用性；
   - 妥善离线保管 `APP_MASTER_KEY`（丢失后无法解密库中保存的模型 API Key）。
2. **版本升级标准步骤**：
   1. 触发一次全量数据库备份并备份 `STORAGE_ROOT`；
   2. 拉取新版本代码并执行 `bun install && bun run build`；
   3. PostgreSQL 环境执行 `bun run db:migrate` 并核对 `bun run db:structure:write -- --check`；
   4. 重启服务，核对登录、工作台、`/audit/feed` 与最近一次长任务正常；
   5. 若需双栈互迁或紧急回退，按 [`migration-rollback.md`](../migration-rollback.md) 执行。

> AI生成
