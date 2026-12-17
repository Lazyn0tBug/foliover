# foliover (`only-review`) 部署与使用指南（Tutorial）

本指南介绍如何在本地或企业内网环境部署运行 **foliover (`only-review` 分支)**，并通过预置数据完成 **Excel AI 编译生成异构评分表 $\rightarrow$ 阶段活动筹备 $\rightarrow$ 专家独立盲评 $\rightarrow$ 确定性裁决与分支链表撤回追溯** 的完整体验。

---

## 一、快速部署与启动

### 1. 环境与运行时

- **统一运行时**：**Bun >= 1.2**（内建 TypeScript 执行、SQLite WAL 驱动、`bun test` 与打包运行；生产容器拆分部署可选 **Docker / PostgreSQL 17**）。

### 2. 配置环境变量

```bash
cp .env.example .env
```

核心环境变量说明：

| 变量名                      | 默认值                   | 说明                                                                                    |
| :-------------------------- | :----------------------- | :-------------------------------------------------------------------------------------- |
| `PORT`                      | `3000`                   | HTTP 服务监听端口                                                                       |
| `APP_MASTER_KEY`            | （空则生成进程临时密钥） | **生产必配**：64 位十六进制密钥（32 字节），用于 AES-256-GCM 静态加密模型 API Key       |
| `DB_DRIVER`                 | `sqlite`                 | 数据库驱动：`sqlite`（默认单机 WAL）或 `postgres`（PostgreSQL 17）                      |
| `DB_PATH`                   | `./data/foliover.sqlite` | SQLite（WAL 模式）数据库文件路径                                                        |
| `DATABASE_URL`              | （空）                   | `DB_DRIVER=postgres` 时的 PostgreSQL 17 连接串                                          |
| `STORAGE_ROOT`              | `./data/artifacts`       | 附件与导出的本地存储目录                                                                |
| `BACKUP_DIR`                | `./data/backups`         | 自动定时与手工冷备份输出目录                                                            |
| `LOG_DIR`                   | `./data/logs`            | Pino 结构化运行日志目录，按本地日期切分文件                                             |
| `LOG_FILE_NAME`             | `foliover`               | 日志文件名前缀，文件为 `<前缀>.YYYY-MM-DD.<序号>.log`；多个进程共用目录时各用各的       |
| `LOG_RETAIN_DAYS`           | `30`                     | 日志保留天数（1~3650），更早的日志文件自动删除                                          |
| `MAX_REQUEST_BODY_MB`       | `60`                     | 单个请求体硬上限（2~1024 MB），超出的请求不读取直接拒绝；上传文件上限不超过它           |
| `COOKIE_SECURE`             | `false`                  | 内网纯 HTTP 保持 `false`；HTTPS 反向代理下设为 `true`                                   |
| `TRUST_PROXY_HOPS`          | `0`                      | 前面有几层反向代理（0~10）；直连保持 `0`，一层 Nginx 之后设 `1`，用于审计记录 IP 与限流 |
| `DAILY_MAINTENANCE_ENABLED` | `true`                   | 是否开启 Worker 每日定时冷备份维护                                                      |
| `MAINTENANCE_CRON_HOUR`     | `2`                      | 每日定时维护触发小时（0~23，默认凌晨 2 点）                                             |

生成 64 位十六进制 `APP_MASTER_KEY`：

```bash
bun -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

### 3. 安装依赖、校验与启动

```bash
# 1. 安装依赖
bun install

# 2. 开发模式启动：Vite 前端开发服务器（端口 3000）+ Bun 原生 Hono API（端口 3001，含嵌入式 Worker）
#    浏览器只开 http://localhost:3000，/api 由 Vite 转发给 API
bun run dev

# 3. 生产构建并单进程启动（构建前端 dist/ 后由 apps/api/src/index.ts 在 Bun 上托管）
bun run build
bun run start
```

全量门禁与验证命令：

```bash
bun run lint               # TypeScript 全量类型检查 (tsc --noEmit) + oxlint
bun run format             # oxfmt 统一整个项目的代码与文档格式
bun run check:consistency  # 领域隔离、仓储边界、Hono 网关与配置一致性检查
bun run test               # 全量核心域与接口单元测试
bun run test:e2e           # 全链路 HTTP + SQLite E2E 回归测试
```

首次启动会自动初始化 19 张核心表、防篡改审计触发器并幂等注入组织字典、5 个有序阶段、3 套异构评分模型及演示项目 `PRJ-2026-001`、`PRJ-2026-002`，访问 `http://localhost:3000` 即可使用。

如需切换至 **PostgreSQL 17 / 独立 API 与 Worker 进程**：

```bash
bun run db:migrate
bun run db:seed
bun run db:migrate:sqlite-to-pg -- --auto-migrate
bun run db:export:pg-to-sqlite -- --target ./data/foliover_rollback.sqlite
# 清空当前数据库并按迁移与种子重建（开发用，必须加 --yes；NODE_ENV=production 时拒绝）
bun run db:reset -- --yes

bun run build
SERVE_STATIC=true EMBEDDED_WORKER=false bun run api:bun
bun run worker:bun
```

---

## 二、预置体验账号

所有预置账号默认初始密码均为 **`Foliover@2026`**（登录页提供一键填入快捷按钮）：

| 账号         | 姓名 / 说明 | 平台角色                  | 所属行业 | 专家资格 | 核心体验路径                                                                                          |
| :----------- | :---------- | :------------------------ | :------- | :------- | :---------------------------------------------------------------------------------------------------- |
| `pmo`        | 林敏        | `BIZ_ADMIN`（业务管理员） | 政务公共 | 否       | Excel 编译评分模型、阶段目录、立项建活动、并行筹备/发起、退回/换人、出分与末端撤回                    |
| `li_sec`     | 李雪梅      | `USER`（普通员工）        | 能源电力 | 是       | **有现成待办**：登录即可进入 `PRJ-2026-001` 设计评审（含打分/一票否决/阈值/定性意见）并保存草稿与提交 |
| `zhang_arch` | 张志远      | `USER`（普通员工）        | 金融科技 | 是       | 金融专家（在制造项目 `PRJ-2026-001` 中已完成提交；金融项目会自动回避）                                |
| `wang_qa`    | 王海涛      | `USER`（普通员工）        | 政务公共 | 是       | 政务质量专家（可用作跨行业替补人选）                                                                  |
| `zhao_mfg`   | 赵建国      | `USER`（普通员工）        | 智能制造 | 是       | 制造专家（在同属 `IND_MFG` 的 `PRJ-2026-001` 中会被系统行业回避拦截）                                 |
| `chen_dev`   | 陈晨        | `USER`（普通员工）        | 智能制造 | 否       | 研发项目负责人，可按可见范围查看项目、阶段活动与已出分明细                                            |
| `admin`      | 系统管理员  | `SYS_ADMIN`               | 政务公共 | 否       | 用户/角色矩阵/组织字典/模型清单（主模型与备用顺序）、脱敏审计日志、冷备份与健康探针                   |

---

## 三、核心使用流程（`only-review`）

### 1. 专家独立盲评闭环（`li_sec` + `pmo`）

1. 使用 **`li_sec`** 登录，在首页「工作台与我的待办」点击 `PRJ-2026-001`「系统详细设计与架构评审」的 **去打分**。
2. 在专家打分台：
   - 顶部材料清单清晰展示线下评审材料（`isOnline = false`）与线上只读链接（`isOnline = true`）；
   - 表单同时支持 **数值打分（`SCORE`）**、**一票否决（`PASS_FAIL`）**、**指标阈值对比（`THRESHOLD`）**、**定性意见（`TEXT`）**；
   - 任一条目可展开右侧对应 **SOP 评分口径**；填报内容每 1.5 秒自动保存草稿，低于扣分阈值或门禁不通过时实时要求说明理由；
   - 点击 **正式提交评分** 后进入只读锁定（出分前专家彼此及管理员均不可见具体分数）。
3. 切换 **`pmo`** 登录，在工作台点击对应任务 **去监管 / 出分**：
   - 出分前可在进展列表中执行 **退回修改**（将指定专家退回草稿重填）或 **更换专家**（受行业回避校验）；
   - 若评审尚未出分前发现方案需重大调整，可直接执行 **中止并作废当前执行节点**（不消耗再评次数）；
   - 待所有有效专家均提交后，点击 **确定性汇总出分并归档**，系统自动完成数值均分、一票否决/阈值门禁判定及封顶截断，并支持点击 **导出 Excel (.xlsx)** 下载结构化明细表。

### 2. Excel AI 编译与异构评分模型工坊（`pmo`）

1. 进入左侧菜单 **评分模型工坊**，点击 **上传 Excel 智能编译 (.xlsx)**，上传任意包含合并单元格、批注或混合打分规则的历史 Excel 评审表。
2. 服务端同步解析表格并调用 `RUBRIC_COPILOT`（未配置外部大模型时自动无缝启用确定性启发式降级）生成 `DRAFT` 草稿及 `aiInferences[]` 解析推理说明。
3. 在三栏/工作区中进行人工校准：
   - **结构校准与表单预览**：逐项调整条目类型（`SCORE` / `PASS_FAIL` / `THRESHOLD` / `TEXT`）、`isGate` / `isVeto`、多专家聚合规则（`MEAN` / `UNANIMOUS_PASS` / `AVG_THEN_COMPARE` 等）、合格线与再评次数/封顶规则；
   - **专家实时填报预览**：即时预览动态生成的前端异构评分表单；
   - **试算校验与 Copilot 对话助手**：运行确定性边界用例试算，或用自然语言指令通过 SSE 流微调体系与 SOP。
4. 校准无误后点击 **发布正式版**，即可在后续评审活动中选用。

### 3. 极简骨架、并行筹备与分支链表追溯（`pmo`）

1. 进入 **项目管理与评审**，可在全局 **有序阶段流程** 中维护阶段名称与排序（只对新建项目或新活动生效，不影响既有历史快照）。
2. 打开 **`PRJ-2026-002`（新一代核心账务分布式改造项目）** 或任意项目详情页：
   - 项目下的评审活动按 **有序阶段** 自动分组呈现；
   - 可点击 **新增评审活动** 创建关联 `isOnline` 材料说明、前置依赖（`dependsOnActivityId`）及评分模型的活动；
   - 进入具体活动 **分支链表工作台**：
     - **并行筹备**：即使前置依赖活动尚未 `PASSED`，也可提前创建「筹备中（`PREPARING`）」执行节点，预先选定评分表与交叉回避专家；待前置通过后一键 **正式发起评分**；
     - **分支链表与末端撤回**：主链（`D1#1 -> D2#1`）与被撤回旁枝（`revoked`）以清晰拓扑节点同屏展示；仅**末端叶子节点**允许执行 **整体撤回重评**，系统自动回退活动投影状态与重试额度，并永久保留历史追溯记录。

### 4. 系统管理、模型接入与安全边界（`admin`）

使用 **`admin`** 登录 **系统管理与运维**：

- **用户与角色矩阵**：新建/编辑/禁用账号、强制改密与重置密码（Cookie 与 Bearer 会话即时吊销）、`.xlsx`/`.csv` 批量导入人员，以及查看平台三角色（`SYS_ADMIN` / `BIZ_ADMIN` / `USER`）能力矩阵；
- **模型**：接入企业内网 OpenAI 兼容端点（API Key 经 `AES-256-GCM` 静态加密，页面永不回显明文），执行 **连通性测试**，用上下箭头调整顺序：第 1 个启用的是主模型，其余依次备用，所有 AI 工作都按这个顺序调用；
- **参数、字典、脱敏审计与冷备份**：维护部门/行业/分类字典与系统参数；系统管理员检索审计日志时，所有评审分值与意见字段自动脱敏为 `[MASKED_FOR_SYS_ADMIN]`；支持手工触发数据库冷备份至 `BACKUP_DIR`。
