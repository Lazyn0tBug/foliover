# foliover 公共能力设计规范

> **文档编号**：DOC-10-COMMON-CAPABILITIES
> **状态**：已实施（阶段 C / P1 / D / E 均已落地，详见 §1.2 与 §5.6 演进边界）
> **上游依据**：`DOC-04-ARCH`（四层依赖倒置与五应用域边界）、`DOC-06-DB`（受控 JSON 扩展列与双栈持久化）、`DOC-07-AI-HARNESS`（AI 编译与校验边界）
> **范围**：零业务依赖的横向公共能力版图、依赖选型原则，以及近期重点落地的 **`packages/data-io/`（JSON + 表格三级路由双引擎）** 详细设计。

---

## 1. 公共能力版图与选型原则

### 1.1 依赖与实现原则

1. **不重复造轮子，优先利用内置能力与成熟轻量库**：
   - 密码哈希、散列、加解密、路径、时间等通用基础设施，优先使用 **Bun / Node 原生标准 API**（如 `Bun.password` Argon2id、`node:crypto` SHA-256 / AES-256-GCM）或**单职责、轻量的成熟第三方库**（如 `zod`、`pathe`、`pino`、`exceljs`、`@duckdb/node-api`；若后续日历/时区运算变复杂，可直接选用轻量库而非手写）。
   - **严控依赖重量**：拒绝巨型全能框架、拒绝同一能力引入多个重复库、避免服务端引入笨重且受限的 WASM 包。
2. **薄封装 + 零业务反向依赖**：
   - 第三方库通过极薄的公共模块/端口暴露给上层，业务域只依赖稳定语义接口，不直接耦合具体库细节；
   - 公共能力层**绝对不反向依赖**任何业务域（`domain`、`application`、`ontology`、`apps/api`、`src/`）。
3. **务实分级演进**：不为重构而重构——痛点直接的优先抽离，已经清晰稳定的能力立规约、靠一致性门禁守卫即可。

### 1.2 公共能力全景清单

| 公共能力域                                         | 职责定位                                                                                                                    | 现有/目标依托                                                                                                    | 演进优先级                           |
| :------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------- | :----------------------------------- |
| **① 数据交换（JSON + 表格）**                      | 安全 JSON 读写与受控扩展列校验；Excel 安全防护、探针路由、DuckDB 批量清洗、AI 语义抽取与同源模板导出                        | `packages/data-io/`（`zod` + `@duckdb/node-api` + `exceljs`）                                                    | **P0（已完成）**                     |
| **② 本体与能力注册内核**                           | 声明式本体建模与完整性校验；本体字典单一信源提取与运行时能力注册表（MCP Tool 导出/安全调用）                                | `packages/ontology/src/{kernel,define,render,dictionary}.ts` + `packages/application/src/capability-registry.ts` | **P1（已完成）**                     |
| **③ 内容寻址文件托管**                             | SHA-256 内容寻址去重、路径穿越与扩展名/魔数校验、安全流式下载、孤儿文件清理                                                 | `packages/infrastructure/src/blob-storage.ts`（统一收口 `material-storage.ts` 与 `storage.ts`）                  | **P1（已完成）**                     |
| **④ 异步长任务与领域事件**                         | 耗时任务提交、阶段进度回报、断线续接与自动清理；大表/AI 表格导入长任务桥接；轻量领域事件总线                                | `long_job`（含 `SPREADSHEET_IMPORT`）+ `spreadsheet-import-job.ts` + `DomainEventBus`                            | **P1（已完成，暂不重型化）**         |
| **⑤ 基础原语（时间 / 数值 / 安全 / 日志 / 错误）** | UTC ISO 时间解析与本地自然日、十进制精确舍入、Argon2id/AES-256-GCM/SHA-256、事件式结构化日志、带追踪号错误                  | `Bun.password`、`node:crypto`、`pathe`、`pino`、现有 `time.ts`/`security.ts`/`errors.ts`/`logger.ts`             | **P2（已就位，靠门禁守卫）**         |
| **⑥ 数据访问与前端数据引擎**                       | 服务端请求级批量装载（`EntityLoader`）、游标分页流（`CursorFeedLoader`）；前端 `DataCache` + `DataPipeline` + `useDataView` | `packages/application/src/data-access/` + `src/lib/data-engine/`                                                 | **阶段 D（已完成）**                 |
| **⑦ 本体事实发射与确定性脱敏策略**                 | 同事务写入本体对齐审计事实与同源 `event_id` 通知；基于 `{ public, sensitive }` 的确定性角色脱敏与匿名化                     | `packages/application/src/workflow-fact.ts` + `packages/domain/src/common/audit-policy.ts`                       | **阶段 E（底座完成，按需增量迁入）** |

---

## 2. 数据交换公共库架构（`packages/data-io/`）

```text
packages/domain ─────────┐
packages/application ────┼──▶ packages/data-io/json        (纯函数，仅依赖 zod)
packages/db ─────────────┤
packages/infrastructure ─┴──▶ packages/data-io/spreadsheet (服务端专用：guard / profiler / duckdb / exceljs / AI 端口)
```

- `packages/data-io/json`：纯 TypeScript + `zod`，无文件系统/数据库/原生二进制依赖，可被 `domain`、`db`、`infrastructure`、`apps` 任意复用。
- `packages/data-io/spreadsheet`：仅在服务端运行（前端 React 永不直接解析 Excel，只负责上传与预览交互）；对 AI 模型的调用通过最小端口函数注入（由 `apps/api` 注入 `packages/agent-harness`），零反向耦合。

---

## 3. JSON 公共能力设计（`packages/data-io/json`）

统一收口项目中所有 JSON 文本解析、PostgreSQL `jsonb` 读取、受控扩展列校验与合并、审计序列化与脱敏逻辑。

### 3.1 核心原语清单

| 函数                                         | 职责                                                                                                                              | 适用场景                                                                            |
| :------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------- |
| `safeParseJson<T>(raw, fallback, opts?)`     | 安全解析 JSON 字符串；空值返回 `fallback`，非法 JSON 触发可选限流告警钩子（`onCorrupt`）并返回 `fallback`，避免静默吞错或刷爆日志 | SQLite `TEXT` JSON 列读取、配置项读取、外部 JSON 导入                               |
| `readJsonb<T>(raw, fallback)`                | 读取 PostgreSQL `jsonb` 列（已由驱动反序列化，不做二次 `JSON.parse`，避免顶层字符串误报损坏）                                     | PG 仓储读取、跨库迁移转换                                                           |
| `parseJsonWithSchema<T>(raw, schema, opts?)` | 结合 Zod Schema 校验 JSON（支持字符串或已解析对象），失败返回结构化字段错误路径或受控默认值                                       | 受控 JSON 扩展列（`config_json`、`detail_json`、`metadata_json`）、API 请求扩展字段 |
| `mergeJsonPatch<T>(base, patch, schema)`     | 对受控扩展列做浅层/受控合并并经 Zod 校验（明确区分 `undefined` 跳过与 `null` 清空），防止局部更新覆盖未传字段                     | 任务扩展配置、能力/成果元数据局部更新                                               |
| `stableStringify(value)`                     | 按键名排序的确定性 JSON 序列化                                                                                                    | 内容摘要哈希、幂等比对、快照 diff                                                   |
| `redactJson(value, sensitiveKeys)`           | 递归脱敏敏感键（如 `apiKey`、`password`、`token`）                                                                                | 审计日志、错误上报、AI Trace 落盘                                                   |

### 3.2 与现有实现的衔接

- `packages/infrastructure/src/repositories/json-column.ts` 退化为薄包装：直接调用 `data-io/json` 的 `safeParseJson` / `readJsonb`，仅注入服务端 `log.warn('data.json_corrupt', ...)` 限流回调。
- 5 处受控 JSON 扩展列（`task_template.config_json`、`task.config_json`、`task_item_conclusion.detail_json`、`capability.metadata_json`、`achievement.metadata_json`）统一走 `parseJsonWithSchema` 与 `mergeJsonPatch`。

---

## 4. Excel / 表格处理公共能力设计（`packages/data-io/spreadsheet`）

### 4.1 总体流水线：探针 + 三级路由 + 统一预览契约

本应用中的表格天然分为**三类形态**，无需为任何业务表硬编码固定解析逻辑，统一由**「安全检查 → 结构探针 → 三级路由引擎 → 统一预览契约」**处理：

```mermaid
flowchart LR
  U["上传 .xlsx Buffer"] --> G["1. 安全防护 (xlsx-guard)<br/>Zip炸弹 / 行列上限"]
  G --> P["2. 结构探针 (profiler)<br/>元数据 / 合并区 / 批注 / 表头匹配度"]

  P -- "含 _foliover_meta" --> T1["Tier 1：自描述元数据引擎<br/>100% 确定性精确读回"]
  P -- "规整单行表头 / 无复杂合并" --> T2["Tier 2：DuckDB 引擎<br/>read_xlsx + SQL 清洗校验<br/>（表头不匹配时：AI 映射表头 + DuckDB 跑全表）"]
  P -- "合并表头 / 批注 / 非规则多块布局" --> T3["Tier 3：AI 语义抽取引擎<br/>网格+合并+批注抽取 → LLM 映射至目标 Schema"]

  T1 --> R["统一中间契约 ImportPreview&lt;T&gt;<br/>validRows / errors / warnings / engine"]
  T2 --> R
  T3 --> R
  R --> C["前端预览与人工核对 → 事务入库"]
```

### 4.2 结构探针与三级分流规则

探针（`profileWorkbook`）纯代码实现、毫秒级完成，输出表格特征并决定路由：

| 级别                     | 探针判定条件                                                           | 执行引擎                                                | 典型业务场景                                                        | 人工复核策略                                       |
| :----------------------- | :--------------------------------------------------------------------- | :------------------------------------------------------ | :------------------------------------------------------------------ | :------------------------------------------------- |
| **Tier 1：自描述回传表** | 存在极隐藏工作表 `_foliover_meta` 且版本号/上下文匹配                  | 元数据确定性引擎                                        | 系统导出的**线下统一打分表**、未来其他系统回填模板                  | 零错误可直接确认提交                               |
| **Tier 2a：标准二维表**  | 无元数据；单行表头；无数据区合并单元格；列名命中目标列别名表           | **DuckDB**（`read_xlsx` + SQL Staging）                 | 人员导入、项目批量导入、月报指标、收入稽核、客观数据、能力/成果清单 | 展示有效行数与报错行，确认入库                     |
| **Tier 2b：异名二维表**  | 结构规整（单行表头、无复杂合并），但外部系统导出的列名与标准别名不匹配 | **混合模式：AI 表头映射 + DuckDB 跑全表**               | 各部门自建台账、外部财务/工时导出表                                 | 展示 AI 推断的列映射关系（`warnings`），确认后入库 |
| **Tier 3：复杂语义表**   | 无元数据；存在多层合并表头、单元格批注、多块并排或键值对+明细混排      | **AI 语义抽取引擎**（传入目标 Schema 与必要业务上下文） | 外部**评分模型导入**、**外部自由格式线下打分表**                    | **强制人工预览逐项核对**后再落库                   |

> **混合模式关键收益**：面对几千~几万行的外部台账，绝不把全表塞进大模型上下文。AI 只看「表头 + 前 5 行样例」输出 `{ sourceColumn -> targetField }` 映射 JSON，随后由 DuckDB 用 SQL 投影一次性清洗全表——兼顾 AI 容错力与 DuckDB 吞吐量、零幻觉。

### 4.3 引擎策略锁定（安全护栏）

调用方按业务敏感度显式配置 `enginePolicy`：

- `'AUTO'`（默认）：按探针自动在 Tier 1 / Tier 2 / Tier 3 间分流；
- `'DETERMINISTIC_ONLY'`：仅允许 Tier 1 或 Tier 2a，拒绝 AI 介入；
- `'AI_REQUIRED_REVIEW'`：允许走 Tier 2b / Tier 3，但强制 `requiresConfirmation = true`，接口层拒绝跳过预览直接静默落库（如**外部自由格式线下打分表**）。

### 4.4 统一中间契约（`ImportPreview<T>`）

```ts
export type SpreadsheetEngineKind =
  | 'SELF_DESCRIBING_META'
  | 'DUCKDB'
  | 'AI_HEADER_MAP_DUCKDB'
  | 'AI_SEMANTIC';

export interface ImportRowError {
  rowNo: number; // Excel 原始行号（1-based，方便用户回表定位）
  column?: string; // 列名或列字母
  code: string; // 如 REQUIRED_MISSING / TYPE_INVALID / DUPLICATE / REF_NOT_FOUND
  message: string;
}

export interface ImportPreview<T> {
  engine: SpreadsheetEngineKind;
  reason: string; // 透明说明命中该引擎的探针依据
  requiresConfirmation: boolean; // AI 参与时强制为 true
  sheetName: string;
  totalRows: number;
  columnMapping?: Record<string, string>; // 源列名 -> 目标字段名
  validRows: Array<{ rowNo: number; data: T }>;
  errors: ImportRowError[];
  warnings: string[]; // 如 AI 推断说明、忽略的空行/多余列
}
```

### 4.5 声明式表格 Schema 与同源模板导出

对于二维台账类导入（Tier 2），用**同一份列定义**同时驱动「DuckDB 校验规则」与「标准 `.xlsx` 导入模板导出」，消除漂移：

```ts
export interface TabularColumnDef<TValue = unknown> {
  key: string; // 目标字段名
  label: string; // 标准中文表头
  aliases?: readonly string[]; // 常见别名（如 ['工号', '员工编号', 'username']）
  required?: boolean;
  example?: string; // 模板示例行
  enumValues?: readonly string[]; // 自动生成 Excel 下拉校验
  schema: z.ZodType<TValue>;
}
```

- **导入时**：优先用 `label + aliases` 做确定性列名匹配，走 DuckDB SQL 清洗与 Zod 逐行校验；不匹配时触发 AI 表头映射。
- **导出模板时**：`buildTabularTemplate(columns)`（基于 `exceljs`）自动生成冻结表头、必填标红、枚举下拉列表与示例行。
- **大表数据导出**：纯明细导出提供 `exportRowsViaDuckDb`（`COPY ... TO ... (FORMAT xlsx)`），强格式签字表/汇总表继续使用 `exceljs`。

### 4.6 DuckDB 运行时选型与可替换端口

- **首选形态**：服务端原生 **`@duckdb/node-api`**（Windows / Linux 预编译二进制，原生支持官方 `excel` 扩展 `read_xlsx`，单次导入使用内存实例 `:memory:`，处理完即释放）。
- **可替换端口**：封装在 `DuckDbRunner` 适配器后，若特定环境遇到原生加载问题，可无缝切为 `duckdb` CLI 子进程适配器。
- **临时文件隔离**：上传 Buffer 写入独立临时目录（`os.tmpdir()/foliover-xlsx-*`），在 `try / finally` 中保证立即删除。

---

## 5. 其他公共能力演进规范（P1 / P2）

### 5.1 本体与能力注册内核（P1）

- `packages/ontology/src/{kernel,define,render}.ts` 保持零业务依赖；
- 逐步打通 `packages/ontology` 状态定义与前端 `src/lib/labels.ts` 的单一信源，并基于 `CapabilityRegistry` 提供标准 MCP / Agent Skill Tool 清单导出。

### 5.2 内容寻址文件托管（P1）

- 将附件（`storage.ts`）、项目资料（`material-storage.ts`）、备份（`backup-storage.ts`）中重复的 SHA-256 去重、路径穿越防护、魔数校验与流式下载逻辑，按需收口为统一的 `BlobStorage` 端口。

### 5.3 异步长任务与领域事件（P1）

- 超过阈值（如 > 5,000 行或需调用 AI 引擎）的 Excel 导入/导出任务，直接接入现有 `long_job` 长任务机制，复用前端 `waitForJob` 进度轮询与断线续接。

### 5.4 基础原语（P2，保持现状并靠门禁守卫）

- **密码与散列**：统一走 `Bun.password`（Argon2id）与 `node:crypto`（SHA-256、AES-256-GCM），禁止手写加密或弱散列。
- **时间与精度**：服务端与接口一律 ISO 8601 UTC，本地自然日用 `local-date.ts`，分数与金额统一十进制舍入（`roundHalfUp2`）。
- **路径与日志**：统一使用 `pathe` 与事件式 `log`（`pino`），由 `scripts/check-consistency.ts` 守卫。

### 5.5 数据访问、前端数据处理与缓存组件（阶段 D）

> 引擎级端到端数据流见 `DOC-04-ARCH` §1.2 与 §2.8；本节给出前后端组件具体契约、TTL 与写后失效规范。

为避免业务用例和页面组件各自手写 N+1 查询、全表拉取、竞态控制与重复 `useMemo`，将数据装载与客户端数据处理提升为前后端成对的独立公共组件：

#### 服务端：`packages/application/src/data-access/`（轻量批量装载与流式访问层）

- **`EntityLoader`（请求级批量装载器）**：在单次请求生命周期内按需收集 ID、去重并走单次 `IN (...)` 批量查表缓存到请求内 `Map`（覆盖 `projects`、`projectSets`、`reviews`、`confirmedExecutions`、`reviewItemsByReview` 等），消除全表拉取与 N+1。
- **`CursorFeedLoader`（通用游标流分页器）**：统一封装「跳过无用 `COUNT(*)` 的游标分批读取 → 权限/脱敏过滤 → 精准计算 `nextCursor`」，供 `/audit/feed`、通知流、任务历史等无限增长流复用。
- **索引对齐**：游标查询统一按 `(project_set_id, id DESC)` / `(project_id, id DESC)` 对齐索引，减少额外排序扫描。

#### 前端：`src/lib/data-engine/`（客户端数据处理与分级缓存引擎）

- **`DataCache`（请求去重 + 分级 TTL + 写后精准失效）**：
  - 同一只读 URL 的并发请求合并为 1 次 HTTP（in-flight 去重）；
  - 分级 TTL：静态/低频目录（`stages`、`dicts`、模板、评审模型、材料名录）5 分钟；业务聚合视图与语义流（`workspace/summary`、`audit/feed`、`dashboard`）30 秒；
  - 写后精准失效：挂钩 `src/api/http.ts` 的 `postJson / putJson / patchJson / deleteJson`，按声明式 `INVALIDATION_RULES` 自动清理关联前缀缓存，杜绝脏读。
- **`DataPipeline`（纯函数本地数据引擎）**：`runDataPipeline(rows, { filters, search, sort, groupBy, page })`，在前端内存完成已加载安全数据的多维筛选、搜索、稳定排序、分组统计与本地分页，使筛选切换达到 **0 次 SQL、0ms 响应**。
- **`useDataView`（统一视图消费 Hook）**：整合 `DataCache` + `AbortController` 竞态保护 + 游标 `loadMore` + `DataPipeline`，取代各页面散落的样板状态代码。

#### 安全与职责边界

- 权限范围粗筛、未确认评审屏蔽、专家匿名化与系统管理员成绩盲视 **100% 留在服务端**；
- 前端 `DataPipeline` 与 `DataCache` 仅处理服务端已裁决脱敏后的安全数据，且在登出/切换账号时全量清空缓存。

### 5.6 演进边界与三域约束原则（做到哪一步为止）

遵循**「业务域靠本体逻辑与编译期类型、技术域靠规则与运行时契约、Repo 域（`pre-commit`）只守最少底线」**的原则，明确以下三项横向能力的当前收口边界与后续演进触发条件：

| 能力方向               | 当前已完成边界                                                                                                                                                                                                  | 刻意暂不展开的部分                                                                                                                  | 后续演进触发条件                                                                                     |
| :--------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------- |
| **统一权限与脱敏策略** | 闸门能力与角色定义收口于 `permissions.ts`；事件流与审计事实的确定性裁剪与专家匿名化收口于 `audit-policy.ts`（`{ public, sensitive }`）。                                                                        | 不为现有稳定的业务读接口（看板、评审执行详情等）强行重写一套重型资源级 Policy/ABAC 框架，继续由 `isScoreBlind` + 专项安全测试守卫。 | 当新增外部多租户隔离或复杂字段级动态权限配置需求时，再抽象通用资源脱敏器。                           |
| **业务留痕与通知同源** | 本体事件表结构、零 SQL 坐标提取、双轨强类型发射器（业务域 `emitWorkflowFact` 按本体对象编译期强制坐标 + 技术配置域 `emitGovernanceFact`）与 `sys_notification.event_id` 挂靠已就位；14 个核心主流程用例已接入。 | 不在 `pre-commit` 新增裸写扫描规则；系统配置、字典、模板等纯运维写入按需使用 `emitGovernanceFact`，不硬塞进业务本体。               | 后续新增或调整业务用例时直接使用 `emitWorkflowFact`，新增全局配置变更直接使用 `emitGovernanceFact`。 |
| **异步长任务运行时**   | `long_job`（`startLongJob`）已覆盖 4 类耗时任务（评分模型 AI、Excel 导入、看板分析、手动备份）的并发互斥、心跳、超时判死与断线续接。                                                                            | 暂不引入声明式多阶段 `JobRunner` / 步骤级重试与取消状态机框架。                                                                     | 当长任务种类超过 8~10 种、或出现需要可暂停/可重试的多步 DAG 编排任务时再升级。                       |

---

## 6. 分步演进规划（阶段 C：数据交换公共库落地）

遵循小步纵向交付、每步「Neon 编码 + Helium 测试与审查」的节奏：

| 步骤                                                     | 内容                                                                                                                                                                                                                                                                                                        | 验收标准                                                                                           |
| :------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------- |
| **C1：建立 `packages/data-io/json` 并收口 JSON 读写**    | • 新建 `packages/data-io` 包与 `json/` 模块（`safeParseJson`、`readJsonb`、`parseJsonWithSchema`、`mergeJsonPatch`、`stableStringify`、`redactJson`）。<br>• 将 `infrastructure/repositories/json-column.ts` 与受控扩展列辅助逻辑迁至 `data-io/json`。<br>• 补充一致性门禁：`packages/data-io` 零业务依赖。 | 单元测试覆盖边界与脱敏；`check:consistency`、`lint` 与全量仓储/API 测试通过。                      |
| **C2：建立 `packages/data-io/spreadsheet` 底座与探针**   | • 迁入 `xlsx-guard` 与 `cell-text`，实现 `profiler`（`_foliover_meta` 检测、合并单元格/批注扫描、表头匹配度打分）与 `TabularColumnDef` 声明式列定义 + `ImportPreview<T>` 契约。<br>• 落地同源模板生成器 `buildTabularTemplate`。                                                                            | 探针单测覆盖 Tier 1 / Tier 2a / Tier 2b / Tier 3 分流；现有 Excel 导出与读回零回归。               |
| **C3：接入 DuckDB 运行时与混合表头映射引擎**             | • 集成 `@duckdb/node-api`（`read_xlsx` + 内存实例 + 临时文件自动清理）与 `AI 表头映射 + DuckDB 全表清洗` 混合模式。<br>• 率先将**人员批量导入**迁移到新声明式流水线，验证预览纠错与入库闭环。                                                                                                               | DuckDB 实测通过（常规表 + 异名表头 + 大表性能 + 坏行报错定位）；`users-and-experts.test.ts` 全绿。 |
| **C4：打通复杂语义表（含外部自由格式打分表）与文档同步** | • 将评分模型抽取与线下打分表纳入统一三级路由（系统导出表走 Tier 1，外部自由格式打分表走 Tier 3 AI 抽取 + 强制预览核对）。<br>• 同步 `DOC-04-ARCH` 与 `DOC-08-IMPL-PLAN`。                                                                                                                                   | 全量 `check:consistency`、`lint`、`test`、`test:e2e` 与 `build` 全绿。                             |
