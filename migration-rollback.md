# foliover — 双栈数据库迁移与回退手册

> **文档定位**：本手册说明 `foliover` 在 **SQLite (WAL)** 与 **PostgreSQL 17** 两种持久化后端之间的切换、全量迁移、应急回退与容器化运行规范。运行时架构统一为 **Bun 1.4+ + Hono + React 19**，双端共用同一套业务表（由 `packages/db/src/sqlite/tables.ts` 按外键拓扑动态维护）与异步仓储端口（`DB_DRIVER=sqlite | postgres`）。完整生产部署与运维排障见 [`docs/12_fde_delivery_guide.md`](docs/12_fde_delivery_guide.md)。

---

## 1. 当前双栈基线一览

| 维度               | SQLite 模式（默认开发 / 演示 / 单机回退）                                          | PostgreSQL 17 模式（生产目标拓扑）                                                                 |
| :----------------- | :--------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------- |
| **数据库引擎**     | Bun 内置 `bun:sqlite`（WAL 模式，`PRAGMA foreign_keys = ON`）                      | PostgreSQL 17（`postgres.js` 驱动、`JSONB`、`TIMESTAMPTZ`、`FOR UPDATE` 行锁）                     |
| **表结构与迁移**   | `packages/db/src/sqlite/migrations/*.sql`（启动自动按 `PRAGMA user_version` 升级） | `packages/db/src/pg/migrations/*.sql`（由 `bun run db:migrate` 执行并记入 `_foliover_migrations`） |
| **结构一致性守卫** | `packages/db/tests/column-parity.test.ts` 核对全部表与快照一致                     | `bun run db:structure:check` 核对真实 PG 库与 `structure-snapshot.json` 一致                       |
| **备份实现**       | `VACUUM INTO ?` 生成 `.sqlite` 备份                                                | `pg_dump -Fc`（口令经 `PGPASSWORD` 传递）生成 `.dump` 备份                                         |
| **进程拓扑**       | `bun run dev`（前端 3000 + API 3001）或 `bun run start` 单进程                     | 独立 `bun run api:bun` + `bun run worker:bun`，或 `docker-compose.yml` 容器编排                    |

### 跨引擎零损不变量

1. **口令零重置**：两端均由 `Bun.password` 生成标准 PHC `$argon2id$`（64MB / 3 次迭代）哈希，迁移或回退后用户无需重设口令。
2. **密钥与文件零重加密**：`ai_model_config.api_key_encrypted`（AES-256-GCM，依赖 `APP_MASTER_KEY`）与 `STORAGE_ROOT` 目录下的文件独立于数据库引擎，只要保持同一把 `APP_MASTER_KEY` 与文件卷即可无缝切换。
3. **动态表拓扑清单**：双向搬移脚本均从 `packages/db/src/sqlite/tables.ts` 按外键拓扑顺序读取全部业务表（被引用的表在前），不再手写表名清单，并在复制结束后逐表核对行数。

---

## 2. SQLite 迁移至 PostgreSQL 17

### 前置条件

1. 目标 PostgreSQL 17 实例已就绪（可用 `docker compose -f docker/compose.pg.yml up -d --wait` 拉起独立数据库容器，详见 [`tutorial.md`](tutorial.md)）。
2. 项目根目录 `.env` 已配置：
   - `DB_DRIVER=postgres`
   - `DATABASE_URL=postgres://<user>:<password>@<host>:<port>/<db>`
   - `APP_MASTER_KEY=<64 位十六进制密钥>`（与原 SQLite 环境一致，避免已存模型 API Key 无法解密）
   - `DB_PATH=./data/foliover.sqlite`（指向源 SQLite 文件）

### 迁移步骤

1. **停止原 SQLite 写入**，确保源数据库文件没有未完成事务。
2. **执行一键迁移并自动建表**（空库适用）：

```bash
bun run db:migrate:sqlite-to-pg -- --auto-migrate
```

- 脚本会先校验源 SQLite 完整性，再按外键顺序将全部业务表导入 PostgreSQL 17，校准自增序列，并在导入完成后逐表核对源/目标行数。
- 若此前已手工执行过 `bun run db:migrate`，可省略 `-- --auto-migrate`。不要在迁移后再执行 `bun run db:seed`。

3. **启动应用并验收**：

```bash
bun run build && bun run start
```

- 登录系统管理页「系统健康与备份」，确认数据库引擎显示 `postgres`、延迟正常，且 `pg_dump` 主版本与服务端版本对齐。

---

## 3. PostgreSQL 17 应急回退至 SQLite

当生产环境 PostgreSQL 17 出现主机故障或需要临时回退单机模式时，可在停写窗口内执行反向导出：

1. **停止 API 与 Worker 写入**（避免导出期间产生增量变更）。
2. **执行反向导出**：

```bash
bun run db:export:pg-to-sqlite -- --target ./data/foliover_rollback.sqlite
```

- 脚本会先在新 SQLite 文件上执行全部编号迁移，再按外键拓扑顺序将全部业务表从 PostgreSQL 17 导出，自动完成 `JSONB` / `BOOLEAN` / `TIMESTAMPTZ` 逆向转换、同步自增序列，并执行 `PRAGMA integrity_check`、`PRAGMA foreign_key_check` 与逐表行数核对。

3. **切换配置并恢复服务**：
   - 将 `.env` 中 `DB_DRIVER` 改为 `sqlite`，`DB_PATH` 指向 `./data/foliover_rollback.sqlite`（保持 `APP_MASTER_KEY` 与 `STORAGE_ROOT` 不变）。
   - 执行 `bun run start` 恢复业务。

---

## 4. 开发期重置与容器部署

- **开发环境重建空库与种子数据**（支持 SQLite 与 PostgreSQL，生产模式会拒绝执行）：

```bash
bun run db:reset -- --yes
```

- **容器化全栈部署**（`docker/Dockerfile` + `docker-compose.yml`）：
  - 镜像基于 `oven/bun`，内置 `postgresql-client-17` 以支持应用内 `pg_dump` 备份，并以非特权 `bun` 用户运行（数据卷 `/data/foliover` 归属 `bun:bun`）。
  - 完整本地验证 PostgreSQL 17 仓储与端到端测试：

```bash
bun run test:pg:docker
```
