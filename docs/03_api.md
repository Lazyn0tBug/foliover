# foliover — 接口契约规格书（API Contract）

> **文档编号**：DOC-03-API
>
> **文档版本**：v6.0（在分支链表评审契约上新增项目批次、评审种类、跨项目评审、通用任务分派与结果看板接口）
>
> **实现状态**：标注「v6」的内容为 2026-12-13 业务对齐后的设计，已在 v6 第 1~6 步（P4.1~P4.6）全部实现；全文与当前代码一致。
>
> **上游依据**：领域本体 `DOC-00-ONTOLOGY` $\cdot$ 业务需求 `DOC-01-PRD` $\cdot$ 系统架构 `DOC-02-ARCH`
>
> **文档定位**：定义 `only-review` 原型对外暴露的 `/api/v1` REST / SSE 接口规范、异构评分共享契约 DTO、权限守卫、标准业务错误码，以及分支链表各动作的输入输出契约。

---

## 1. 通用通信协议与错误码契约

- **基础前缀**：`/api/v1`（前后端同域）；状态变更接口强制 `Origin` / `Referer` 同源校验。
- **会话鉴权**：`HttpOnly; SameSite=Lax` Cookie（`foliover_session`）与 `Authorization: Bearer <token>`（仅内存态）双通道兼容。
- **统一响应信封**：`{ "code": "OK" | "<ERR_CODE>", "message": string, "data": T, "traceId": string }`（文件流导出与 SSE 流除外）。

### 标准 HTTP 状态码与业务错误码

| HTTP  | `code`                      | 触发场景                                                                                   |
| :---- | :-------------------------- | :----------------------------------------------------------------------------------------- |
| `200` | `OK`                        | 同步请求成功                                                                               |
| `400` | `VALIDATION_ERROR`          | DTO、Excel 格式或异构评分表单校验失败（附 `details[]`）；请求体或查询参数里的编号不是 UUID |
| `401` | `UNAUTHORIZED`              | 未登录、会话失效或已被吊销                                                                 |
| `403` | `MUST_CHANGE_PASSWORD`      | 首次登录或重置密码后未改密前访问业务接口                                                   |
| `403` | `FORBIDDEN_ROLE`            | 角色权限不足，或 `SYS_ADMIN` 试图访问评审分数接口                                          |
| `403` | `SCORING_IN_PROGRESS`       | 执行节点处于 `SCORING` 期间请求汇总结果或导出                                              |
| `404` | `NOT_FOUND`                 | 对象不存在或无权可见；路径上的编号不是 UUID 也按不存在处理                                 |
| `409` | `INVALID_STATE_TRANSITION`  | 非法状态流转（如非末端节点撤回、已存在进行中评审、对非 `SCORING` 节点提交）                |
| `409` | `RETRY_NOT_ALLOWED`         | 活动已处于 `PASSED` 或 `FAILED_FINAL`（不允许再评或已达有效上限），拒绝发起新执行          |
| `409` | `DEPENDENCY_NOT_SATISFIED`  | 显式声明了 `dependsOnActivityId` 的活动前置依赖尚未 `PASSED`                               |
| `409` | `EXECUTION_NOT_READY`       | 发起专家评审时，评分体系未确认或有效专家数 `< 1`（v6：该项目尚未分派任务）                 |
| `409` | `AVOIDANCE_CONFLICT`        | 确认分派时预案命中回避规则，`data.details.conflicts` 返回冲突明细                          |
| `409` | `TASK_LOCKED`               | 任务内已有评审项开评，不能再调整项目或取消                                                 |
| `409` | `NOT_ALL_SUBMITTED`         | 汇总出分时仍有有效专家未提交                                                               |
| `409` | `NOT_LEAF_EXECUTION`        | 试图撤回非有效主链最末端的历史节点                                                         |
| `409` | `VERSION_CONFLICT`          | 草稿保存 `revision` 并发冲突                                                               |
| `422` | `EXPERT_AVOIDANCE_CONFLICT` | 专家与项目同行业、同部门或为项目成员，不在专家库或账号已停用                               |
| `423` | `ACCOUNT_LOCKED`            | 连续 5 次密码错误触发 15 分钟锁定                                                          |
| `502` | `MODEL_GATEWAY_ERROR`       | 内部模型网关不可达或返回协议异常（Excel 编译接口可按配置降级）                             |

---

## 2. 共享异构评分契约 DTO（`packages/rubric-core`）

### 2.1 `HybridRubricSchemaDTO`（异构评分体系与判定规则）

```typescript
export type RubricItemType = 'SCORE' | 'PASS_FAIL' | 'THRESHOLD' | 'TEXT';

export type AggregationRule =
  | 'MEAN' // SCORE 默认：专家打分算术平均（保留2位）
  | 'UNANIMOUS_PASS' // PASS_FAIL / THRESHOLD：全票通过（任一不通过即失败 / 一票否决）
  | 'MAJORITY_PASS' // PASS_FAIL / THRESHOLD：多数通过（比例 >= majorityThresholdRatio）
  | 'AVG_THEN_COMPARE' // THRESHOLD：先取专家填报实测值均值，再与阈值比较
  | 'COLLECT_COMMENTS'; // TEXT：汇总归集全部意见

export type CompareOperator = '>=' | '>' | '<=' | '<' | '==';

export interface RubricItemDTO {
  itemId: string; // 全表唯一标识 /^[a-z0-9_]+$/
  title: string;
  itemType: RubricItemType;
  categoryTag?: string;
  sopAnchor: string;
  isGate?: boolean; // 是否为关键必过项（未通过则整轮判定失败）
  isVeto?: boolean; // 一票否决标记（含义同硬门禁，汇总页重点高亮）
  requireCommentWhenFailed?: boolean; // PASS_FAIL / THRESHOLD 判不通过时是否必填理由，默认 true
  aggregationRule: AggregationRule;
  majorityThresholdRatio?: number; // 当 aggregationRule='MAJORITY_PASS' 时生效，默认 0.5001（过半）

  // itemType === 'SCORE' 专属
  maxScore?: number; // 单项满分 (> 0)；Excel 含权重/子分制时由编译器折算或配合 totalTargetScore 归一化
  requireCommentBelowRatio?: number; // 得分/满分 < 该比例时必填说明，默认 0.8

  // itemType === 'THRESHOLD' 专属
  operator?: CompareOperator;
  targetValue?: number;
  unit?: string; // 如 "%", "ms", "次"
}

export interface RubricDimensionDTO {
  dimensionId: string;
  title: string;
  maxScore?: number; // 若含 SCORE 项，等于其下 SCORE 项 maxScore 之和
  items: RubricItemDTO[];
}

export interface VerdictRuleDTO {
  evaluationMode: 'SCORE_ONLY' | 'HYBRID' | 'GATE_ONLY';
  requireAllGateItemsPass: boolean; // 默认 true
  totalTargetScore?: number; // 含数值项时的标尺总分（如 100，空则按原始满分总和）
  passScore?: number; // 数值总分合格线（若存在 SCORE 项）
  normalizeToTarget?: boolean; // 原始满分和 != totalTargetScore 时是否按比例折算（Excel 权重+子分制场景置 true）
  customSummaryNote?: string; // AI 提取并由人工确认的判定逻辑文字说明
}

export interface RetryPolicyDTO {
  allowRetry: boolean; // 未通过时是否允许再评
  maxAttempts?: number | null; // null 表示不限有效次数
  attemptScoreCaps?: number[]; // 可选：按主链深度生效的封顶上限（如 [100, 85, 85]）
}

export interface HybridRubricSchemaDTO {
  schemaVersion: '2.0';
  scoreStep: number; // 默认 0.5
  requireOverallComment: boolean; // 默认 true
  verdictRule: VerdictRuleDTO;
  defaultRetryPolicy: RetryPolicyDTO;
  dimensions: RubricDimensionDTO[];
}
```

### 2.2 `SubmissionResponsesDTO`（专家异构填报与提交负载）

```typescript
export interface SubmissionItemResponseDTO {
  itemId: string;
  scoreValue?: number; // itemType === 'SCORE' 时必填，0 <= val <= maxScore 且为 scoreStep 整数倍
  passedValue?: boolean; // itemType === 'PASS_FAIL' 时必填
  metricValue?: number; // itemType === 'THRESHOLD' 时必填（实测数值/比例）
  comment: string; // 说明或扣分/不达标原因
}

export interface SubmissionResponsesDTO {
  items: SubmissionItemResponseDTO[];
}
```

### 2.3 共享确定性引擎导出（`packages/rubric-core`）

| 导出函数                   | 输入                                                               | 确定性行为                                                                                                                                                                                                                                                                                                     |
| :------------------------- | :----------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HybridRubricSchema`       | `unknown`                                                          | 校验异构条目字段完整性、`itemId` 唯一、聚合策略与条目类型匹配，以及 `SCORE` 分值步长。                                                                                                                                                                                                                         |
| `buildSubmissionValidator` | `HybridRubricSchemaDTO`                                            | 按 `itemType` 动态校验必填值域、步长及低分/不通过强制原因。                                                                                                                                                                                                                                                    |
| `evaluateExecutionVerdict` | `(schema, retryPolicy, depth, activeAttemptCap, humanSubmissions)` | 1. 对每个分项按 `aggregationRule` 确定性聚合（`SCORE` 定点整数均值、`PASS_FAIL`/`THRESHOLD` 全票或多数判定、`TEXT` 归集）；<br>2. 校验 `isVeto` / `isGate` 门禁；<br>3. 若含 `SCORE` 项，计算总均分、按 `activeAttemptCap` 截断并校验 `passScore`；<br>4. 结合 `retryPolicy` 与 `depth` 输出唯一结果态 `PASSED | FAILED_RETRYABLE | FAILED_FINAL` 与分项聚合明细。 |
| `simulateRubricVerdict`    | `(schema, sampleSubmissions?)`                                     | 用于评分体系工坊试算预览：验证混合规则在“全部达标 / 触发一票否决 / 阈值未达标 / 分数不足”样例下的输出。                                                                                                                                                                                                        |

---

## 3. 全量 REST / SSE 接口清单（`/api/v1`）

### 3.1 身份认证与基础支撑（`/api/v1/auth`, `/api/v1/admin`, `/api/v1/dicts`）

| 方法                        | 路径                                                                                    | 权限                              | 说明                                                                                                                |
| :-------------------------- | :-------------------------------------------------------------------------------------- | :-------------------------------- | :------------------------------------------------------------------------------------------------------------------ |
| `POST`                      | `/auth/login`                                                                           | 公开                              | 账号密码登录（5 次错密锁 15 分钟），返回 `{ user, mustChangePwd, sessionToken }` 并写 Cookie。                      |
| `POST`                      | `/auth/logout`                                                                          | 已登录                            | 吊销会话并清 Cookie。                                                                                               |
| `GET`                       | `/auth/me`                                                                              | 已登录                            | 返回当前用户与未读待办数。                                                                                          |
| `POST`                      | `/auth/change-password`                                                                 | 已登录                            | 修改密码并解除首次登录改密限制。                                                                                    |
| `GET/POST/PATCH`            | `/admin/users`, `/admin/users/import`                                                   | `SYS_ADMIN` / `BIZ_ADMIN`（只读） | 人员管理、批量导入（`.xlsx`/`.csv` 含部门与行业）、禁用与重置密码即时踢出。                                         |
| `GET/POST/PATCH/DELETE/PUT` | `/admin/models`, `/admin/models/{id}`, `/admin/models/{id}/test`, `/admin/models/order` | `SYS_ADMIN`                       | 本应用使用的模型清单：按优先顺序调用（第 1 个为主模型，其余依次备用），AES-256-GCM 密钥托管、连通探针、排序与删除。 |
| `GET/PUT`                   | `/admin/configs`, `/admin/configs/{configKey}`                                          | `SYS_ADMIN`                       | 系统全局参数读取与维护。                                                                                            |
| `GET`                       | `/admin/health`                                                                         | 已登录                            | 服务运行态、数据库与模型连通健康探针。                                                                              |
| `GET/PUT/POST`              | `/dicts/{dictType}`, `/admin/dicts`, `/admin/audit-logs`                                | 已登录 / 管理员                   | 部门与行业字典；审计日志检索（`SYS_ADMIN` 视图自动脱敏任何分数）。                                                  |

### 3.2 有序阶段词表（`/api/v1/stages`）

| 方法  | 路径      | 权限        | 请求体 / 说明                                                                                                                              |
| :---- | :-------- | :---------- | :----------------------------------------------------------------------------------------------------------------------------------------- |
| `GET` | `/stages` | 已登录      | 返回按 `sortOrder ASC` 排列的全局有序阶段列表。                                                                                            |
| `PUT` | `/stages` | `BIZ_ADMIN` | 维护有序阶段名称、编码与递增强排序（不作跨阶段流转锁）；v6 每个阶段可带 `projectStatusLabel`（该阶段评审通过后的项目状态，可空，≤20 字）。 |

### 3.3 评分体系与 Excel AI 编译（`/api/v1/rubrics`）

| 方法   | 路径                               | 权限                   | 请求体 / 响应说明                                                                                                                                                                                                                                                                             |
| :----- | :--------------------------------- | :--------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/rubrics`                         | `BIZ_ADMIN` / 专家     | 分页查询评分体系列表（支持按状态 `DRAFT/PUBLISHED/ARCHIVED` 与名称过滤）。                                                                                                                                                                                                                    |
| `GET`  | `/rubrics/{rubricId}`              | `BIZ_ADMIN` / 关联专家 | 返回完整 `schemaJson`（`HybridRubricSchemaDTO`）、`sopMarkdown`、`sourceMetaJson`（含 AI 推断注解）与 `revision`。                                                                                                                                                                            |
| `POST` | `/rubrics/compile-excel`           | `BIZ_ADMIN`            | `multipart/form-data` (`file`: `.xlsx`, `name?`)：**同步解析 Excel**（展开合并单元格 + 提取批注），调用 `RUBRIC_COPILOT` 编译异构项类型、比较阈值、多专家聚合策略与判定逻辑；无可用模型时自动降级确定性表格解析；直接创建 `DRAFT` 并返回 `{ rubric, aiInferences[], warnings[], degraded }`。 |
| `POST` | `/rubrics`                         | `BIZ_ADMIN`            | 手工创建 `DRAFT` 或从已有模板克隆 `{ name, code?, cloneFromId?, schemaJson?, sopMarkdown? }`。                                                                                                                                                                                                |
| `PUT`  | `/rubrics/{rubricId}`              | `BIZ_ADMIN`            | 人工微调更新 `DRAFT`（含条目类型、权重、聚合规则、`isVeto`、阈值、判定规则及 `sopMarkdown`），校验 `revision` 乐观锁与契约合法性。                                                                                                                                                            |
| `POST` | `/rubrics/{rubricId}/simulate`     | `BIZ_ADMIN`            | 运行 `simulateRubricVerdict`，返回试算验证结果。                                                                                                                                                                                                                                              |
| `POST` | `/rubrics/{rubricId}/copilot/chat` | `BIZ_ADMIN`            | **SSE 流式对话调整**：基于当前草稿与最近 6 轮消息，通过原子工具增删改异构项、阈值、聚合策略与判定条件，支持单步撤销。                                                                                                                                                                         |
| `POST` | `/rubrics/{rubricId}/publish`      | `BIZ_ADMIN`            | 校验通过后发布为 `PUBLISHED`（不可原地篡改，供评审活动选用）。                                                                                                                                                                                                                                |

### 3.4 顶级骨架：项目与阶段活动（`/api/v1/projects`, `/api/v1/activities`）

| 方法    | 路径                               | 权限                              | 请求体 / 响应说明                                                                                                                                                                                                                                                 |
| :------ | :--------------------------------- | :-------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`   | `/projects`                        | 已登录                            | 按可见范围过滤分页列表，返回项目信息、当前阶段属性、所属批次名称（`batchName`）、项目状态 `progress { stageCode, label }`（由评审通过的阶段推出）及各活动汇总统计；可按 `progress`（阶段编码，或 `NONE` 表示未开始）、`keyword`、`industryCode`、`batchId` 过滤。 |
| `POST`  | `/projects`                        | `BIZ_ADMIN`                       | `{ projectCode, name, description?, deptCode, industryCode, ownerId, currentStageCode, visibilityScope, memberIds[] }`。                                                                                                                                          |
| `GET`   | `/projects/{projectId}`            | 项目可见权限                      | 返回项目详情、项目状态 `progress`、成员列表，以及按 `stageOrder` 有序分组的 **`activities[]`**（携带 `activityType`、`stageCode`、`materials[]`、`status`、`currentExecutionSummary`）。                                                                          |
| `PATCH` | `/projects/{projectId}`            | `BIZ_ADMIN` / 负责人              | 更新项目基础信息或手动调整 `currentStageCode`（不设强锁）。                                                                                                                                                                                                       |
| `PUT`   | `/projects/{projectId}/members`    | `BIZ_ADMIN` / 负责人              | 维护项目成员名单。                                                                                                                                                                                                                                                |
| `POST`  | `/projects/{projectId}/activities` | `BIZ_ADMIN`                       | 在项目指定有序阶段下创建活动（当前聚焦 `activityType: 'REVIEW'`）：`{ title, activityType: 'REVIEW', stageCode, sortOrder?, description?, dependsOnActivityId?, materials?: MaterialRef[], rubricId?: string, retryPolicy?: RetryPolicyDTO }`。                   |
| `GET`   | `/activities/{activityId}`         | `BIZ_ADMIN` / 项目成员 / 关联专家 | 返回活动详情、材料说明（含 `isOnline`）、再评约定，以及**完整分支链表 `executions[]`**（含 `parentExecutionId`, `depth`, `lifecycleStatus`, `outcome`, `isRevoked`, `revokeReason`；`SCORING` 期间隐藏未出分节点的分值）。                                        |
| `PATCH` | `/activities/{activityId}`         | `BIZ_ADMIN`                       | 更新活动标题、阶段归属、`materials[]`（含 `isOnline` 与 `onlineUrl`/`artifactId`）、关联评分体系（对尚未开评的草稿生效）或再评约定。                                                                                                                              |

### 3.5 评审执行、专家分配、打分、汇总与分支链表撤回（`/api/v1/reviews`）

| 方法       | 路径                                              | 权限                              | 请求体 / 响应说明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| :--------- | :------------------------------------------------ | :-------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`      | `/activities/{activityId}/expert-candidates`      | `BIZ_ADMIN`                       | 更换专家时的候选人：满足回避规则的活跃专家及其进行中任务里尚未结束的项目数（`pendingCount`），按负荷、姓名排序。v6 起只用于更换专家，首次分派走 `/tasks/dispatch/preview`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `POST`     | `/activities/{activityId}/executions`             | `BIZ_ADMIN`                       | **筹备或发起一次评审执行节点（含首次发起、再评及撤回后再发起）**：<br>`{ rubricId?: string, rubricSnapshot?: HybridRubricSchemaDTO, sopSnapshot?: string, materialsSnapshot?: MaterialRef[], scoreCap?: number, startImmediately?: boolean }`。<br>v6：专家集合不由请求指定，首次开评取自该评审中包含本项目的任务承办人（`assignMode = 'TASK'`），再评沿用前一节点（`'CARRY_OVER'`）；传 `expertUserIds` 返回 `400`，尚未分派时开评返回 `409 EXECUTION_NOT_READY`。<br>校验：当前无进行中节点；若主链末端存在节点，须为 `FAILED_RETRYABLE`（或当前无有效节点），在当前主链末端（`parentExecutionId = tail?.id ?? null`）新建节点。若 `startImmediately = true` 则直接冻结快照进入 `SCORING`。 |
| `PATCH`    | `/executions/{execId}`                            | `BIZ_ADMIN`                       | 当执行节点处于 `PREPARING` 时调整 `{ rubricId?, rubricSnapshot?, sopSnapshot?, materialsSnapshot?, scoreCap? }`；专家集合随任务变化，开评时按任务重新同步，`expertUserIds` 返回 `400`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `POST`     | `/executions/{execId}/start`                      | `BIZ_ADMIN`                       | 校验模型已就绪且有效专家 $\ge 1$，冻结 `rubricSnapshotJson` 与 `materialsSnapshotJson`，状态进入 `SCORING` 并通知专家。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `GET`      | `/executions/{execId}`                            | `BIZ_ADMIN` / 本次专家 / 项目成员 | 返回执行详情、冻结的材料说明与评分表结构（`SCORING` 期间不返回任何他人分数）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `GET`      | `/executions/{execId}/submissions/me`             | 本次专家                          | 获取或自动初始化本人填报草稿、评分表结构与细则（含退回原因）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `PUT`      | `/executions/{execId}/submissions/me/draft`       | 本次专家                          | 自动保存草稿 `{ responses: SubmissionResponsesDTO, overallComment: string }`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `POST`     | `/executions/{execId}/submissions/me/submit`      | 本次专家                          | 确定性校验所有 `SCORE` / `PASS_FAIL` / `THRESHOLD` / `TEXT` 必填项后提交锁定。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `GET`      | `/executions/{execId}/progress`                   | `BIZ_ADMIN`                       | 仅返回每位专家填报状态与退回次数（严禁返回分数）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `POST`     | `/executions/{execId}/submissions/{subId}/return` | `BIZ_ADMIN`                       | 退回已提交专家重改 `{ reason }`（审计日志不写分数）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `POST`     | `/executions/{execId}/experts/{userId}/replace`   | `BIZ_ADMIN`                       | 更换尚未提交的专家 `{ newUserId, reason }`（回避校验；v6 为三条规则，并把该项目移到新专家的任务）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `POST`     | `/executions/{execId}/complete`                   | `BIZ_ADMIN`                       | `{ summaryComment?: string }`：全部有效专家提交后，调用 `evaluateExecutionVerdict` 确定性汇总各项均分/通过率/门禁与总体结论，置 `lifecycleStatus = 'COMPLETED'`、`outcome ∈ {'PASSED', 'FAILED_RETRYABLE', 'FAILED_FINAL'}`，并重算活动投影状态。                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `POST`     | `/executions/{execId}/revoke`                     | `BIZ_ADMIN`                       | **分支链表撤回**：`{ reason: string }`。<br>• 若节点为 `COMPLETED`：强制校验为当前主链末端节点（否则 `409 NOT_LEAF_EXECUTION`），置 `isRevoked = true`（`lifecycleStatus` 与 `outcome` 不变）；<br>• 若节点处于 `PREPARING / SCORING`（异常收口）：置 `lifecycleStatus = 'COMPLETED'`、`outcome = 'FAILED_RETRYABLE'`（仅作 `COMPLETED` 非空占位，因 `isRevoked = true` 不进入有效主链且即使 `allowRetry = false` 亦允许重新发起）、`isRevoked = true`、`submittedExpertCount = 0`、`resultSummaryJson = { abortedBeforeCompletion: true, items: [] }`。<br>重算活动投影状态（解锁主链回退至父节点），写只追加审计日志。                                                                      |
| `GET`      | `/executions/{execId}/result`                     | `BIZ_ADMIN` / 项目成员            | `SCORING` 期返回 `403`；完成后（含已撤回记录可只读审计查看）返回分项汇总（均分 / 通过率 / 阈值达标）、专家对比明细与全部评审意见汇编；若为打分中异常收口记录（`resultSummary.abortedBeforeCompletion === true`），直接返回中止标记与 `revokeReason` 而不读取缺失打分。                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `GET`      | `/executions/{execId}/export`                     | `BIZ_ADMIN` / 项目成员            | 导出 `.xlsx` 评审汇总结果表（适配异构分项列、结论与多专家意见）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `GET/POST` | `/notifications`, `/notifications/{id}/read`      | 本人                              | 站内待办与未读提醒。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

### 3.6 v6 新增：项目批次、评审种类、跨项目评审、任务分派与结果看板

| 方法           | 路径                               | 权限                   | 请求体 / 响应说明                                                                                                                                                                                                                                                                                                                                                                          |
| :------------- | :--------------------------------- | :--------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET/POST`     | `/batches`                         | 已登录 / `BIZ_ADMIN`   | （已实现）项目批次列表（返回 `projectCount`）与新建 `{ batchCode, name, description?, sortOrder? }`，编码重复 `400`。批次不设停用。                                                                                                                                                                                                                                                        |
| `PATCH/DELETE` | `/batches/{batchId}`               | `BIZ_ADMIN`            | （已实现）修改批次名称、说明、排序（编码不可改）；删除只允许没有项目的批次，否则 `409`。                                                                                                                                                                                                                                                                                                   |
| `PUT`          | `/projects/batch`                  | `BIZ_ADMIN`            | （已实现）批量设置项目批次 `{ projectIds[], batchId \| null }`，`null` 表示移出批次。单个项目也可通过 `POST /projects` 与 `PATCH /projects/{projectId}` 设置（仅 `BIZ_ADMIN` 可调整）。                                                                                                                                                                                                    |
| `GET/PUT`      | `/review-kinds`                    | 已登录 / `BIZ_ADMIN`   | （已实现）评审种类词表：`[{ kindCode, name, stageCode, defaultRubricId?, defaultRetryPolicy, allowLateJoin, sortOrder, isActive }]`，整表保存，可新增、修改、停用（提交中缺少的种类置为停用）；`GET` 默认只含启用的种类，`?includeInactive=true` 含全部。                                                                                                                                  |
| `GET`          | `/reviews`                         | `BIZ_ADMIN`            | （已实现）评审列表，可按 `stageCode`、`kindCode`、`batchId`、`status` 过滤，返回各评审的评审项数量与结果分布。                                                                                                                                                                                                                                                                             |
| `POST`         | `/reviews`                         | `BIZ_ADMIN`            | （已实现）`{ title, kindCode, rubricId?, retryPolicy?, materials?, projectIds: string[] }`：编码自动生成为 `RV-年份-序号`；阶段取自种类，未传的规则取种类默认值；为每个项目生成评审项（`activity.review_id`）。                                                                                                                                                                            |
| `GET`          | `/reviews/{reviewId}`              | `BIZ_ADMIN`            | （已实现）评审详情、评审项列表（项目、状态、当前执行摘要、`assignees` 承办专家、`needsDispatch`）与 `dispatch: { params, taskCount, needsDispatchCount }`（`params` 为上次确认分派的参数）。                                                                                                                                                                                               |
| `PATCH`        | `/reviews/{reviewId}`              | `BIZ_ADMIN`            | （已实现）修改标题、通用材料说明（标题同步到仍沿用原标题的评审项）；评分体系与再评约定仅在所有评审项尚未开评时可改。                                                                                                                                                                                                                                                                       |
| `PUT`          | `/reviews/{reviewId}/projects`     | `BIZ_ADMIN`            | （已实现）`{ projectIds: string[] }`：加入项目生成评审项；评审开评后仅 `allowLateJoin` 的评审种类可加入。新加入的项目标为待分派，由管理员按上次参数生成预案并确认（不自动改动任务）；移出项目仅限尚未开评的评审项，否则 `409`，移出的项目同时从任务中摘除。                                                                                                                                |
| `POST`         | `/reviews/{reviewId}/close`        | `BIZ_ADMIN`            | （已实现）全部评审项进入终态后关闭评审，否则 `409`；评审不设重新开放：关闭后其评审项不能再新建、修改或启动执行；唯一例外是撤回（废止）某评审项的结果，该项回到未结束状态，评审随之回到进行中，该项继续评审。                                                                                                                                                                               |
| `POST`         | `/tasks/dispatch/preview`          | `BIZ_ADMIN`            | （已实现）`{ taskType?, sourceRef, projectIds?, candidateUserIds?, params }` $\rightarrow$ `DispatchPlanDTO` 加名册 `candidates`、`projects`（只计算，不写库）。范围为尚未开评的项目；已锁定任务保持不动，其项目数与范围外项目一并计入每位专家的上限，排满不再分派。评审任务 `params = { expertsPerProject, maxProjectsPerExpert? }`。                                                     |
| `POST`         | `/tasks/dispatch/confirm`          | `BIZ_ADMIN`            | （已实现）`{ plan }`（可为人工调整后的预案）：重新校验回避，命中则 `409 AVOIDANCE_CONFLICT` 并返回冲突明细；每个项目的人数或每人上限（计入锁定任务）超出时 `400 VALIDATION_ERROR`，`data.details` 为 `{ overloaded, overstaffed }`；通过则未锁定任务去掉范围内项目（变空则取消），新项目并入同一承办人的未锁定任务，保存本次参数，并站内通知承办人。                                       |
| `GET`          | `/tasks`                           | `BIZ_ADMIN` / 本人     | （已实现）任务列表，可按 `taskType`、`status`（逗号分隔）、`sourceType`/`sourceId`、`assigneeId`、`mine` 过滤；普通用户只返回自己承办的任务。每项含 `locked`、承办人、来源评审、各项目状态与 `finishedCount`。                                                                                                                                                                             |
| `GET/PATCH`    | `/tasks/{taskId}`                  | 承办人 / `BIZ_ADMIN`   | （已实现）任务详情（承办人、项目、类型投影状态）；`PATCH` 由 `BIZ_ADMIN` 修改标题或取消任务，已锁定任务不能取消（`409 TASK_LOCKED`）。                                                                                                                                                                                                                                                     |
| `PUT`          | `/tasks/{taskId}/projects`         | `BIZ_ADMIN`            | （已实现）调整任务内的项目，逐个校验回避，评审记有分派参数时同样校验人数与每人上限；任务内任一评审项已开评时 `409 TASK_LOCKED`。                                                                                                                                                                                                                                                           |
| `GET`          | `/dashboard/overview`              | `BIZ_ADMIN`            | （已实现）整体视图，可按 `batchId`、`stageCode`、`reviewId` 过滤（条件为“与”，编号格式不对返回 `400`，不存在的批次、阶段或评审返回 `404`）：`totals` 与 `byBatch`、`byStage`、`byReview` 分组，每组含结果分布、再评次数、进行中评审的提交进度（只含人数）；指定 `reviewId` 时 `items` 给出各评审项进度。                                                                                   |
| `GET`          | `/dashboard/projects/{projectId}`  | `BIZ_ADMIN` / 项目成员 | （已实现）单项目视图：各研发阶段评审结果时间线（每个评审项的各轮次），意见按轮次汇总；每轮 `details` 为本轮已提交专家的明细（总分与总体意见，按提交先后编号、不署名），打分中的轮次另给 `progress`（有效专家人数与已提交人数），未提交的看不到；本轮分配的专家（同组）查看时该轮 `details`、`opinions` 为空，只有 `progress`；已废止的轮次只给状态与原因。系统管理员 `403`，非成员 `404`。 |
| `GET`          | `/dashboard/analyses`              | `BIZ_ADMIN`            | （已实现）某范围的 AI 分析：`?scope=OVERVIEW`（可加 `batchId`、`stageCode`、`reviewId`，校验同整体视图）或 `?scope=PROJECT&projectId=`。返回 `{ scope, scopeLabel, modelAvailable, latest, stale, history[] }`：`latest` 为最近一次分析，`stale` 为底层数据是否在其后变动（无分析时为 `null`），`history` 为最近 10 次（时间与模型）。                                                     |
| `GET`          | `/dashboard/analyses/{analysisId}` | `BIZ_ADMIN`            | （已实现）读取一次保存的分析：`{ id, scopeType, scope, scopeLabel, output: { summary, findings[], watchItems[] }, modelName, toolsUsed[], createdAt }`，要点为 `{ title, detail, refs[] }`，`refs` 为项目或评审编号。不存在 `404`。                                                                                                                                                        |
| `POST`         | `/dashboard/analyses`              | `BIZ_ADMIN`            | （已实现）生成分析 `{ scope: { type: 'OVERVIEW', batchId?, stageCode?, reviewId? } \| { type: 'PROJECT', projectId } }`。编号格式不对 `400`，范围不存在 `404`，没有启用的模型 `409 MODEL_GATEWAY_ERROR`（推送开始前按普通接口返回）。之后以 SSE 返回：`progress { stage, detail }`、`done { analysis }`（已保存的分析）或 `error { message }`（模型未给出合格结果，本次不保存）。          |

```typescript
type AvoidanceReason = 'SAME_INDUSTRY' | 'SAME_DEPT' | 'PROJECT_MEMBER';

interface DispatchPlanDTO {
  taskType: 'REVIEW'; // 新任务类型在此扩展
  sourceRef: { type: 'REVIEW'; id: string };
  params: { expertsPerProject: number; maxProjectsPerExpert?: number | null };
  projectIds: string[]; // 本次分派的范围（尚未开评的项目）
  tasks: Array<{ title: string; assigneeUserId: string; projectIds: string[] }>; // 每位专家一个任务
  conflicts: Array<{ projectId: string; userId: string; reasons: AvoidanceReason[] }>;
  unfilledProjectIds: string[]; // 不冲突的候选人不足，未能满足人数的项目
}
```

```typescript
type ResultBucket =
  | 'PASSED'
  | 'FAILED_RETRYABLE'
  | 'FAILED_FINAL'
  | 'IN_PROGRESS'
  | 'PENDING'
  | 'CLOSED';

interface DashboardGroupStats {
  itemCount: number; // 评审项数
  projectCount: number;
  distribution: Record<ResultBucket, number>;
  retriedItemCount: number; // 经历过再评的评审项数
  retryCount: number; // 再评总次数
  scoringItemCount: number; // 正在打分的评审项数
  scoringAssigned: number; // 这些评审项的专家人数
  scoringSubmitted: number; // 其中已提交的人数
}
```

> 任务与看板接口均不含截止时间或提醒字段：期限与催办在线下进行。看板接口不返回按专家统计的打分数据；AI 分析读取的专家逐项填报按编号不署名，不含姓名、账号与部门。
>
> v6 再评沿用：对已有执行记录的评审项发起再评时，`POST /activities/{activityId}/executions` 与 `PATCH /executions/{execId}` 不接受 `rubricId`、`rubricSnapshot`、`expertUserIds`，评分体系快照与专家集合沿用前一执行节点。
>
> v6 旧入口收口（P4.3、P4.4 已全部实现）：`POST /projects/{projectId}/activities` 只建 `MONTHLY_AUDIT` 与 `CHECKPOINT`，`REVIEW` 或缺省类型返回 `400`（评审项经 `/reviews` 创建）；`PATCH /activities/{activityId}` 不再修改评审项的评分体系与再评约定，也不能改阶段（`409`，在 `/reviews/{reviewId}` 修改）；评审项的执行不能另选评分体系或传快照（`409`）；评审项未传材料快照时，执行快照为评审通用材料加该项目材料。P4.4 已落实：首次开评的专家集合取自任务，`expertUserIds` 一律不接受（`400`）；`expert-suggestions` 已删除，`expert-candidates` 只留给更换专家。任务状态由项目投影：所含项目全部进入终态为 `DONE`，否则 `OPEN`（撤回结果后回到 `OPEN`）；任务内任一评审项开评即锁定，锁定任务不随重新分派调整。更换专家时该项目从原专家的任务移到新专家的任务。
