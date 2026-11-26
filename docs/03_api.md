# foliover — 接口契约规格书（API Contract）

> **文档编号**：DOC-03-API
>
> **文档版本**：v4.0（流程与评审解耦、计分规则可配置）
>
> **目标受众**：前端开发工程师、后端开发工程师、测试与联调工程师
>
> **文档定位**：本文档承接 `DOC-01-PRD` 与 `DOC-02-ARCH`，定义系统边界接入层（Interface Layer）对外暴露的 **REST / SSE 接口规范、共享契约与 DTO 校验规则、双层权限守卫、标准业务错误码，以及每个接口所触发的领域动作（Domain Actions）与领域事件（Domain Events）**。本文档不涉及任何物理数据库表结构或持久化存储实现细节（见 `DOC-04-DB`）。

---

## 1. 边界通信协议与通用约定

### 1.1 基础传输与安全契约

* **基础路径前缀**：所有业务接口统一挂载于 `/api/v1` 命名空间下，前后端同域部署。
* **数据编码格式**：
  * 常规请求与响应统一采用 `application/json; charset=utf-8`，属性命名严格遵循 `camelCase`；
  * 文件上传接口采用 `multipart/form-data`；
  * 交互式智能体进度与草稿推送采用 `text/event-stream`（SSE）。
* **会话认证与防跨站伪造（CSRF）**：
  * 认证通过后通过响应头下发 `HttpOnly; SameSite=Lax; Path=/` 会话 Cookie（`foliover_session`），兼容企业内网门户与 OA 系统的首次超链接跳转；
  * 所有状态变更请求（`POST`、`PUT`、`PATCH`、`DELETE`）强制校验请求头 `Origin`（或回退校验 `Referer`）必须与配置项 `APP_ORIGIN` 一致（反向代理部署时不能依赖 `Host` 头判断）。

### 1.2 统一响应信封（Response Envelope）

除文件二进制流下载与 SSE 事件流外，所有接口均返回统一的 JSON 响应信封：

```json
{
  "code": "OK",
  "message": "success",
  "data": {},
  "traceId": "019a2f8c-4b10-7000-8000-000000000001"
}
```

* `code`：业务状态标识（成功恒为 `"OK"`，异步受理恒为 `"ACCEPTED"`，失败为标准业务错误码）；
* `message`：面向调用方与前端提示的可读说明；
* `data`：业务负载对象或分页集合（分页集合统一格式为 `{ items: T[], total: number, page: number, pageSize: number }`）；
* `traceId`：全链路追踪标识，用于关联运行日志、审计存证与智能体运行轨迹。

### 1.3 标准 HTTP 状态码与业务错误码

| HTTP 状态码 | 业务 `code` | 触发场景与边界契约说明 |
| :--- | :--- | :--- |
| `200` | `OK` | 同步请求处理成功 |
| `202` | `ACCEPTED` | 异步耗时作业已成功受理并入队，响应 `data` 返回 `{ jobId }` 供客户端轮询状态 |
| `400` | `VALIDATION_ERROR` | 请求 DTO 或动态评审表单未通过契约校验（响应附带字段级 `details` 数组） |
| `401` | `UNAUTHORIZED` | 未携带有效会话凭证、会话已过期或账号已被管理员禁用吊销 |
| `403` | `MUST_CHANGE_PASSWORD` | 首次登录或被重置密码后，调用除个人信息与修改密码外的受保护接口 |
| `403` | `FORBIDDEN_ROLE` | 调用者缺少所需的全局平台角色或业务上下文授权 |
| `403` | `SCORING_IN_PROGRESS` | 评审仍在打分中（`SCORING`），不能查看结果或导出 |
| `404` | `NOT_FOUND` | 目标业务对象不存在或当前调用者无权感知其存在 |
| `409` | `INVALID_STATE_TRANSITION` | 违反状态规则（如对已出分评审提交评分、重复发布评审模板） |
| `409` | `NODE_NOT_READY` | 节点不是当前节点、前一个节点还没完成，或操作与节点不符（对挂了评审的节点确认完成 / 对没有挂评审的节点提交评审），或评审任务不是待发起状态 |
| `409` | `MAX_ROUNDS_REACHED` | 评审任务已达到计分规则的最多评审次数，不能再发起评审 |
| `409` | `NOT_ALL_SUBMITTED` | 出分时仍有专家未提交 |
| `409` | `VERSION_CONFLICT` | 保存草稿类资源时版本号不一致（他人已修改），需刷新后重试 |
| `422` | `EXPERT_AVOIDANCE_CONFLICT` | 分配或更换的专家与项目同行业、不在专家库或已停用 |
| `423` | `ACCOUNT_LOCKED` | 连续认证失败达到阈值，账号处于临时锁定窗口期内 |
| `502` | `MODEL_GATEWAY_ERROR` | 内部大模型网关网络不可达、返回协议异常或超过端点超时阈值 |

---

## 2. 边界共享规则与核心 DTO 数据契约

前后端通过共享契约包（`packages/rubric-core`）复用同一套类型定义、校验器与确定性计算契约，确保边界校验与领域规则完全一致。

### 2.1 `SkillPackage` 结构契约 DTO（`ScoringRubricSchema`）

用于评审模板的创建、编辑、校验与前端动态评分表渲染（SDUI）：

```typescript
export interface RubricItemDTO {
  itemId: string;                     // 维度内及全表唯一标识，格式 /^[a-z0-9_]+$/
  title: string;                      // 评审分项标题（1~120 字符）
  categoryTag?: string;               // 跨版本统计归口标签（如 ARCHITECTURE / SECURITY）
  maxScore: number;                   // 分项满分值（> 0）
  requireCommentBelowRatio: number;   // 得分 / 满分 严格小于该比例时必须填写扣分理由，默认 0.8
  sopAnchor: string;                  // 对应语义口径说明书中的锚点标识
}

export interface RubricDimensionDTO {
  dimensionId: string;                // 维度唯一标识
  title: string;                      // 维度名称
  maxScore: number;                   // 维度满分值（必须严格等于其下所有 item.maxScore 之和）
  items: RubricItemDTO[];             // 至少包含 1 个分项
}

export interface ScoringRuleDTO {
  maxRounds: number;                  // 最多评审次数，>= 1，默认 3
  roundScoreCaps: number[];           // 每一次的满分阈值，长度 = maxRounds，每项 (0, 100]，默认 [100, 85, 85]
                                      // 第 n 次：最终得分 = min(平均分, roundScoreCaps[n-1])（截断作用于平均分）
  passScore: number;                  // 合格线：最终得分 >= passScore 即合格，范围 (0, 100]，默认 85
}
// 汇总方式固定为算术平均、不加权，不属于可配置项。

export interface ScoringRubricSchemaDTO {
  schemaVersion: "1.0";
  maxTotalScore: 100;                 // 总分固定 100，必须等于所有 dimension.maxScore 之和
  scoreStep: number;                  // 打分最小步长（默认 0.5）；所有 maxScore 必须是 scoreStep 的整数倍
  requireOverallComment: boolean;     // 提交时是否强制填写综合意见（默认 true）
  scoringRule: ScoringRuleDTO;       // 计分规则
  dimensions: RubricDimensionDTO[];
}
```

### 2.2 `ReviewSubmission` 打分负载 DTO（`SubmissionScoresDTO`）

用于专家保存草稿与提交。客户端只提交得分与理由，满分、统计分类等一律由服务端从评审模板派生：

```typescript
export interface SubmissionItemScoreDTO {
  itemId: string;
  score: number;                      // 必须满足 0 <= score <= 该项 maxScore 且为 scoreStep 的整数倍
  comment: string;                    // 当 score / maxScore < requireCommentBelowRatio 时非空必填
}

export interface SubmissionDimensionScoreDTO {
  dimensionId: string;
  items: SubmissionItemScoreDTO[];
}

export interface SubmissionScoresDTO {
  dimensions: SubmissionDimensionScoreDTO[];
}
```

### 2.3 共享确定性规则契约（`packages/rubric-core` 导出规范）

| 共享契约标识 | 输入签名 | 边界与领域确定性行为 |
| :--- | :--- | :--- |
| `RubricSchema` | `unknown` | 校验维度满分之和 = 100、评分项满分之和 = 维度满分、`itemId` 全表唯一、满分均为步长整数倍；计分规则 `maxRounds ≥ 1`、`roundScoreCaps` 长度 = `maxRounds` 且每项在 (0, 100]、`passScore` 在 (0, 100]。 |
| `resolveRoundScoreCap` | `(rule: ScoringRuleDTO, roundNo: number)` | 返回 `roundScoreCaps[roundNo - 1]`；`roundNo > maxRounds` 时抛出错误。 |
| `simulateScoringRule` | `(rule: ScoringRuleDTO, cases?: Array<{ roundNo: number, totals: number[] }>)` | 计分规则试算：未传 `cases` 时自动生成覆盖“未截断 / 截断 / 刚好合格 / 不合格 / 最后一次不合格”的样例；返回每个样例的平均分、最终得分、是否截断、是否合格与评审任务结果，供业务管理员核对。 |
| `buildSubmissionValidator` | `(rubric: ScoringRubricSchemaDTO)` | 运行时动态构建提交单校验器，强制约束分值边界、步长合法性与低分必填说明。 |
| `calculateSubmissionTotal` | `(rubric, scores: SubmissionScoresDTO)` | 按评审模板累加各评分项得分得出专家总分 $S_i$；内部以“分 × 100”的整数计算，避免浮点误差。 |
| `calculateRoundResult` | `(humanTotals: number[], scoreCap: number, passScore: number)` | 平均分 $\bar S$ = 总分之和 / 人数，**四舍五入（half-up）到 2 位小数**；最终得分 $F = \min(\bar S, \text{scoreCap})$；返回 `{ avgScore, finalScore, capped, passed: F >= passScore }`。 |
| `calculateItemAverages` | `(rubric, submissions: SubmissionScoresDTO[])` | 计算各评分项、各维度的平均分（同样四舍五入到 2 位），用于结果对比表。 |
| `parseSopAnchors` | `(sopMarkdown: string)` | 解析 `<!-- item:xxx -->` 注释锚点，输出各分项对应的评分细则切片字典。 |

---

## 3. V1 全量 REST / SSE 接口契约清单

### 3.1 模块一：身份认证与个人会话（`/api/v1/auth`）

| 方法 | 资源路径 | 权限守卫 | 请求体 DTO | 响应 `data` DTO 与领域动作映射 |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/auth/login` | 公开 | `{ username: string, password: string }` | 验证用户凭证；连续失败 $5$ 次触发账号临时锁定（$15$ 分钟，`423 ACCOUNT_LOCKED`）；签发 `Session` 并下发 Cookie；返回 `{ user: UserProfileDTO, mustChangePwd: boolean }`。 |
| `POST` | `/auth/logout` | 已登录 | 无 | 吊销当前 `Session` 生命周期并清除客户端会话 Cookie。 |
| `GET` | `/auth/me` | 已登录 | 无 | 返回当前登录主体档案、全局角色标识及未读站内待办数量 `{ user: UserProfileDTO, unreadCount: number }`。 |
| `POST` | `/auth/change-password` | 已登录 | `{ oldPassword: string, newPassword: string }` | 校验旧凭证并更新新口令，解除首次登录强制改密拦截状态。 |

### 3.2 模块二：平台用户、参数字典、审计与运维探针（`/api/v1/admin` & `/api/v1/dicts`）

| 方法 | 资源路径 | 权限守卫 | 请求参数 / 请求体 DTO | 响应 `data` DTO 与领域动作映射 |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/admin/users` | `SYS_ADMIN` 或 `BIZ_ADMIN`（只读检索） | Query: `?keyword=&deptCode=&status=&page=&pageSize=` | 分页返回平台用户目录（`BIZ_ADMIN` 仅用于项目建组与评审专家指派选人）。 |
| `POST` | `/admin/users` | `SYS_ADMIN` | `{ username, displayName, empNo?, deptCode, industryCode, platformRole, initPassword }` | 创建新 `User` 对象（默认标记首次登录强制改密），生成 `AuditRecord`。 |
| `POST` | `/admin/users/import` | `SYS_ADMIN` | `multipart/form-data` (`file`: `.xlsx` / `.csv`) | 批量校验并初始化员工账号（模板含部门与所属行业），返回 `{ total, imported, failedRows: Array<{ rowNo, username, reason }> }`。 |
| `PATCH` | `/admin/users/{userId}` | `SYS_ADMIN` | `{ displayName?, deptCode?, industryCode?, platformRole?, status? }` | 更新人员属性或账号状态（系统管理员不能修改自己的平台角色）；当状态变更为 `DISABLED` 时即时吊销该用户所有有效 `Session` 并生成 `AuditRecord`。 |
| `POST` | `/admin/users/{userId}/reset-password` | `SYS_ADMIN` | `{ newPassword: string }` | 重置目标用户凭证并强制下次登录改密，吊销旧会话并生成 `AuditRecord`。 |
| `GET` | `/admin/configs` | `SYS_ADMIN` | 无 | 返回平台运行参数集合（如单文件大小上限、允许上传格式白名单）。 |
| `PUT` | `/admin/configs/{configKey}` | `SYS_ADMIN` | `{ value: unknown }` | 热更新平台配置参数并刷新缓存，生成 `AuditRecord`。 |
| `GET` | `/dicts/{dictType}` | 已登录 | Path: `DEPT` \| `INDUSTRY` \| `CATEGORY_TAG` \| `PROJECT_TYPE`（项目节点在项目流程配置中维护，不在字典中） | 返回启用状态的业务字典选项列表 `Array<{ code, label, sortOrder, extra }>`。 |
| `POST` | `/admin/dicts` | `SYS_ADMIN` | `{ dictType, dictCode, dictLabel, sortOrder, extra?, isActive? }` | 创建或更新标准化业务字典条目。 |
| `GET` | `/admin/audit-logs` | `SYS_ADMIN` 或 `BIZ_ADMIN` | Query: `?action=&targetType=&targetId=&actorId=&page=&pageSize=` | 分页查询不可篡改 `AuditRecord` 列表（含操作人、原因及变更前后数据）。`SYS_ADMIN` 查询结果中评审相关记录的分数字段一律屏蔽。 |
| `GET` | `/admin/health` | `SYS_ADMIN` | 无 | 返回内网自检探针摘要 `{ dbStatus, dbLatencyMs, backupClientAligned, diskFreePct, pendingJobs, failedJobs, lastBackupAt, modelEndpoints[] }`。 |
| `POST` | `/admin/backups/trigger` | `SYS_ADMIN` | 无 | 派发即时双备份异步作业，返回 `202 ACCEPTED` `{ jobId }`。 |

### 3.3 模块三：内部模型端点与智能体路由管理（`/api/v1/admin/models` & `/api/v1/admin/agent-routes`）

| 方法 | 资源路径 | 权限守卫 | 请求参数 / 请求体 DTO | 响应 `data` DTO 与领域动作映射 |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/admin/models` | `SYS_ADMIN` | Query: `?capabilityType=&isActive=` | 返回已注册 `ModelEndpoint` 列表（访问密钥仅返回脱敏掩码 `apiKeyMask`，绝不输出明文）。 |
| `POST` | `/admin/models` | `SYS_ADMIN` | `{ displayName, capabilityType, baseUrl, apiKey, modelName, defaultParams?, timeoutMs? }` | 注册内部模型端点（静态加密托管访问密钥），生成 `AuditRecord`。 |
| `PATCH` | `/admin/models/{modelId}` | `SYS_ADMIN` | `{ displayName?, baseUrl?, apiKey?, modelName?, defaultParams?, timeoutMs?, isActive? }` | 更新端点配置（仅传入新 `apiKey` 时轮换密文），生成 `AuditRecord`。 |
| `POST` | `/admin/models/{modelId}/test` | `SYS_ADMIN` | 可选临时试测体 `{ baseUrl, apiKey, modelName, capabilityType }` | 发起轻量连通性探针并更新端点健康度，返回 `{ status: "OK" \| "FAILED", latencyMs, diagnosticMessage }`。 |
| `GET` | `/admin/agent-routes` | `SYS_ADMIN` | 无 | 返回全部智能体场景与主/备 `ModelEndpoint` 的 `AgentRoute` 绑定列表。 |
| `PUT` | `/admin/agent-routes/{agentType}` | `SYS_ADMIN` | `{ primaryModelId: string \| null, fallbackModelId?: string \| null }` | 校验能力类型兼容性后热切换场景模型路由，生成 `AuditRecord`。 |

### 3.4 模块四：评审模板与 AI 助手（`/api/v1/skills`）

| 方法 | 资源路径 | 权限守卫 | 请求参数 / 请求体 DTO | 响应 `data` DTO 与领域动作映射 |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/skills` | `BIZ_ADMIN` 或相关任务查看者 | Query: `?packageType=&packageCode=&status=&page=&pageSize=` | 分页查询 `SkillPackage` 资产及其历史版本列表。 |
| `GET` | `/skills/{skillId}` | `BIZ_ADMIN` 或关联评审专家 | 无 | 返回评审模板详情（含 `schemaJson` 结构与 `sopMarkdown` 评分说明）及版本号 `revision`。 |
| `POST` | `/skills` | `BIZ_ADMIN` | `{ packageCode, packageType, name, version, cloneFromId? }` | 创建 `DRAFT` 状态的评审模板（支持从已发布版本复制）。 |
| `PUT` | `/skills/{skillId}` | `BIZ_ADMIN` | `{ revision: number, name?, schemaJson, sopMarkdown, changeSummary? }` | 仅允许 `DRAFT` 状态更新；`revision` 与服务端不一致时返回 `409 VERSION_CONFLICT`（防止多人同时编辑互相覆盖）；执行 `RubricSchema` 校验并返回 `{ skill, validationWarnings[] }`。 |
| `POST` | `/skills/{skillId}/scoring-rule/simulate` | `BIZ_ADMIN` | `{ scoringRule?: ScoringRuleDTO, cases?: Array<{ roundNo, totals: number[] }> }` | 调用 `simulateScoringRule` 返回试算样例；不传 `scoringRule` 时使用当前草稿中的规则。 |
| `POST` | `/skills/{skillId}/publish` | `BIZ_ADMIN` | `{ changeSummary: string }` | 执行完整校验，通过后变为不可修改的 `PUBLISHED`，生成 `AuditRecord`。 |
| `POST` | `/skills/{skillId}/copilot/import` | `BIZ_ADMIN` | `multipart/form-data` (`file`: `.xlsx` / `.docx`) | 确定性提取旧表文本并派发异步冷启动导入作业，立即返回 `202 ACCEPTED` `{ jobId }` 避免长耗时超时。 |
| `POST` | `/skills/{skillId}/copilot/chat` | `BIZ_ADMIN` | `{ message: string, historyMessages?: ChatMessageDTO[], currentSchemaJson, currentSopMarkdown }` | **SSE 流式推送接口**：`historyMessages` 由前端传入最近 $6$ 轮对话上下文；Harness 执行标准 Tool Calling 与校验自愈，通过 SSE 推送阶段状态、变更后的草稿快照及 `traceId`。 |

### 3.5 模块五：项目流程、项目与项目节点（流程模块：`/api/v1/stage-definitions`, `/api/v1/projects`, `/api/v1/nodes`）

节点编码 `stageCode` 为可配置字符串，默认为 `INITIATION`（立项）→ `DESIGN`（设计）→ `DEVELOPMENT`（研发）→ `ACCEPTANCE_TEST`（验收测试）→ `PRE_ACCEPTANCE`（初验）→ `FINAL_ACCEPTANCE`（终验）。节点状态 `NodeStatus`：`NOT_STARTED` / `IN_PROGRESS` / `IN_REVIEW` / `COMPLETED`。

| 方法 | 资源路径 | 权限守卫 | 请求参数 / 请求体 DTO | 响应 `data` DTO 与业务动作 |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/stage-definitions` | 已登录 | Query: `?includeInactive=` | 返回项目流程 `Array<{ stageCode, name, sortOrder, isActive, reviews: Array<{ packageCode, displayName }> }>`。 |
| `PUT` | `/stage-definitions` | `BIZ_ADMIN` | `{ revision: number, stages: Array<{ stageCode, name, sortOrder, isActive, reviewPackageCodes: string[] }> }` | 触发 **`SaveStageDefinitions`**：整体保存流程与挂接（`revision` 不一致返回 `409 VERSION_CONFLICT`）；挂接的模板编码必须有已发布版本；已被项目使用的 `stageCode` 只能停用不能删除；**只影响之后新建的项目**。 |
| `GET` | `/projects` | 已登录 | Query: `?deptCode=&industryCode=&status=&keyword=&page=&pageSize=` | 按可见范围与成员归属过滤，分页返回项目列表（含当前节点名称与项目状态）。 |
| `POST` | `/projects` | `BIZ_ADMIN` | `{ projectCode, name, description?, deptCode, industryCode, ownerId, visibilityScope, memberIds[] }` | 触发 **`CreateProject`**：按当前流程生成节点与评审任务快照。 |
| `GET` | `/projects/{projectId}` | 项目可见权限 | 无 | 返回项目详情、成员、项目状态、当前节点，以及节点概览 `Array<{ nodeId, stageCode, stageName, sortOrder, status, reviews: Array<{ taskId, displayName, status, usedRounds, maxRounds, latestFinalScore? }> }>`。 |
| `PUT` | `/projects/{projectId}/members` | `BIZ_ADMIN` 或项目负责人 | `{ members: Array<{ userId: string, role: "OWNER" \| "MEMBER" }> }` | 同步更新项目成员，写操作日志。 |
| `POST` | `/nodes/{nodeId}/submit` | `BIZ_ADMIN` | `{ comment?: string }` | 触发 **`SubmitNode`**（提交评审）：必须是当前节点、`IN_PROGRESS`、挂了评审、项目中至少有 1 份材料，否则 `409 NODE_NOT_READY`；节点变为 `IN_REVIEW`，其下评审任务变为 `WAITING`。 |
| `POST` | `/nodes/{nodeId}/confirm` | `BIZ_ADMIN` | `{ comment?: string }` | 触发 **`ConfirmNode`**（确认完成）：仅限没有挂评审的当前节点（`IN_PROGRESS`）；节点 `COMPLETED` 并推进到下一节点。 |

### 3.5b 评审任务（评审模块：`/api/v1/tasks`）

评审任务状态 `ReviewTaskStatus`：`NOT_STARTED` / `WAITING` / `IN_REVIEW` / `FAILED` / `PASSED` / `TERMINATED`。

| 方法 | 资源路径 | 权限守卫 | 请求参数 / 请求体 DTO | 响应 `data` DTO 与业务动作 |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/tasks/{taskId}` | `BIZ_ADMIN` 或项目成员 | 无 | 返回评审任务详情：所属项目与节点、状态、已用次数 / 最多次数、所用评审模板版本与计分规则、最近一次已出分评审的最终得分，以及历次评审列表（含已撤回记录）。 |
| `POST` | `/tasks/{taskId}/resubmit` | `BIZ_ADMIN` | `{ comment?: string }` | 触发 **`ResubmitReview`**（重新提交）：仅 `FAILED` 时有效；变为 `WAITING`。 |

### 3.6 模块六：专家库、发起评审、专家打分、出分、结果与纠错（`/api/v1/experts`, `/api/v1/tasks/{taskId}/rounds`, `/api/v1/rounds`）

| 方法 | 资源路径 | 权限守卫 | 请求参数 / 请求体 DTO | 响应 `data` DTO 与业务动作 |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/experts` | `BIZ_ADMIN` | Query: `?industryCode=&keyword=&page=&pageSize=` | 分页查询专家库（含所属行业与当前待评审数）。 |
| `PUT` | `/experts/{userId}` | `BIZ_ADMIN` | `{ isExpert: boolean }` | 将人员加入或移出专家库，写操作日志。移出不影响其已分配的评审。 |
| `GET` | `/tasks/{taskId}/expert-candidates` | `BIZ_ADMIN` | Query: `?keyword=&page=&pageSize=` | 返回本评审任务的**候选专家**（专家库中、`ACTIVE`、行业 ≠ 项目行业），供手动分配；同行业人员不出现在结果中。 |
| `POST` | `/tasks/{taskId}/expert-suggestions` | `BIZ_ADMIN` | `{ count: number, excludeUserIds?: string[] }` | 触发 **`SuggestExperts`**（只读）：按“当前待评审数少者优先、相同则随机”返回推荐名单 `{ experts: Array<{ userId, displayName, industryCode, pendingCount }> }`；**不保存任何状态**，需管理员确认后随发起评审提交。 |
| `POST` | `/tasks/{taskId}/rounds` | `BIZ_ADMIN` | `{ rubricPackageId?: string, expertUserIds: string[], assignMode: "MANUAL" \| "SUGGESTED", artifactIds: string[] }` | 触发 **`StartRound`**：评审任务必须为 `WAITING`（否则 `409 NODE_NOT_READY`），已用次数 < `maxRounds`（否则 `409 MAX_ROUNDS_REACHED`）；第 1 次可传 `rubricPackageId` 指定挂接模板的某个已发布版本（不传则用最新发布版本），之后沿用、传入不同值返回 `409`；校验专家均为候选专家（否则 `422 EXPERT_AVOIDANCE_CONFLICT`）；计算次数与本次最高分；返回 `{ roundId, roundNo, scoreCap }`。 |
| `GET` | `/rounds/{roundId}` | `BIZ_ADMIN` / 本次专家 / 项目成员 | 无 | 返回次数、状态、本次满分阈值、评审模板摘要与材料清单；**打分中隐藏一切分数与意见**。 |
| `GET` | `/rounds/{roundId}/submissions/me` | 本次专家 | 无 | 返回本人评分（首次打开自动创建草稿）、评审模板结构与评分说明；如曾被退回，附最近一次退回原因。 |
| `PUT` | `/rounds/{roundId}/submissions/me/draft` | 本次专家 | `{ scores: SubmissionScoresDTO, overallComment: string }` | 仅 `SCORING` 且本人评分为 `DRAFT` 时可保存；只校验分值范围与步长，不校验必填。 |
| `POST` | `/rounds/{roundId}/submissions/me/submit` | 本次专家 | `{ scores: SubmissionScoresDTO, overallComment: string }` | 触发 **`SubmitScore`**：完整校验后计算总分，评分变为 `SUBMITTED`。 |
| `GET` | `/rounds/{roundId}/progress` | `BIZ_ADMIN` | 无 | 返回每位专家的状态（`NOT_STARTED` / `DRAFT` / `SUBMITTED`）、退回次数、是否已被更换；**不返回分数**。 |
| `POST` | `/rounds/{roundId}/submissions/{submissionId}/return` | `BIZ_ADMIN` | `{ reason: string }`（必填） | 触发 **`ReturnSubmission`**（退回修改）：仅 `SCORING` 期间、目标为 `SUBMITTED` 时有效。 |
| `POST` | `/rounds/{roundId}/experts/{userId}/replace` | `BIZ_ADMIN` | `{ newUserId: string, reason: string }` | 触发 **`ReplaceExpert`**：被更换专家必须尚未提交，新专家必须是候选专家且不在本次名单中。 |
| `POST` | `/rounds/{roundId}/complete` | `BIZ_ADMIN` | `{ summaryComment?: string }` | 触发 **`CompleteRound`**（出分）：未全部提交返回 `409 NOT_ALL_SUBMITTED`；返回 `{ avgScore, finalScore, scoreCap, capped, passScore, passed, taskStatus, nodeStatus, projectStatus }`。 |
| `GET` | `/rounds/{roundId}/result` | `BIZ_ADMIN` 或项目成员（仅出分后） | 无 | **打分中返回 `403 SCORING_IN_PROGRESS`**；出分后返回专家 × 评分项得分对比表、各评分项平均分、平均分、最终得分（含是否封顶）、合格与否及全部专家意见。 |
| `GET` | `/rounds/{roundId}/export` | `BIZ_ADMIN` 或项目成员（仅出分后） | 无 | **打分中返回 `403 SCORING_IN_PROGRESS`**；出分后返回结果 `.xlsx` 文件流。 |
| `POST` | `/rounds/{roundId}/withdraw` | `BIZ_ADMIN` | `{ reason: string }`（必填） | 触发 **`VoidRound`**（撤回评审结果）：仅对该评审任务最近一次已出分的评审有效；本次评审作废、不计次数；若为合格评审，下一节点已提交评审或已确认完成后不能撤回；评审任务恢复为上一次结果（`FAILED`，没有则为 `WAITING`）；流程模块随之处理：节点不再完成时回退项目当前节点，达到最多次数导致的项目中止随之恢复。 |

### 3.7 模块七：静态附件管理、异步作业状态与站内待办（`/api/v1/artifacts`, `/api/v1/jobs`, `/api/v1/notifications`）

| 方法 | 资源路径 | 权限守卫 | 请求参数 / 请求体 DTO | 响应 `data` DTO 与领域动作映射 |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/artifacts/upload` | `BIZ_ADMIN` 或项目成员 | `multipart/form-data` (`projectId`, `file`) | 执行项目级静态文档上传（校验大小上限、白名单与二进制文件头签名，相同内容自动去重），返回 `{ artifactId, fileName, fileSizeBytes }`（发起评审时选用，可被多次评审复用）。 |
| `GET` | `/artifacts/{artifactId}/download` | `BIZ_ADMIN` / 项目成员 / 选用该材料的评审的专家 | 无 | 权限核验通过后返回二进制附件下载流（`Content-Disposition: attachment`）。 |
| `GET` | `/jobs/{jobId}` | 作业发起人或 `SYS_ADMIN` | 无 | 查询异步作业执行状态 `{ jobId, jobType, status: "PENDING" \| "RUNNING" \| "SUCCEEDED" \| "FAILED", result?, errorMessage? }`。 |
| `GET` | `/notifications` | 已登录 | Query: `?isRead=&page=&pageSize=` | 分页查询当前用户的站内待办与系统通知列表。 |
| `POST` | `/notifications/{notificationId}/read` | 通知接收本人 | 无 | 标记指定站内通知为已读状态。 |
| `POST` | `/notifications/read-all` | 已登录 | 无 | 将当前用户全部未读站内通知批量标记为已读。 |