# 智能项目全生命周期管理系统 — 接口契约规格书（API Contract）

> **文档编号**：DOC-03-API
>
> **文档版本**：v2.0（分层解耦与领域动作对齐版）
>
> **目标受众**：前端开发工程师、后端开发工程师、测试与联调工程师
>
> **文档定位**：本文档承接 `DOC-01-PRD` 与 `DOC-02-ARCH-ONTOLOGY`，定义系统边界接入层（Interface Layer）对外暴露的 **REST / SSE 接口规范、共享契约与 DTO 校验规则、双层权限守卫、标准业务错误码，以及每个接口所触发的领域动作（Domain Actions）与领域事件（Domain Events）**。本文档不涉及任何物理数据库表结构或持久化存储实现细节（见 `DOC-04-DB`）。

---

## 1. 边界通信协议与通用约定

### 1.1 基础传输与安全契约

* **基础路径前缀**：所有业务接口统一挂载于 `/api/v1` 命名空间下，前后端同域部署。
* **数据编码格式**：
  * 常规请求与响应统一采用 `application/json; charset=utf-8`，属性命名严格遵循 `camelCase`；
  * 文件上传接口采用 `multipart/form-data`；
  * 交互式智能体进度与草稿推送采用 `text/event-stream`（SSE）。
* **会话认证与防跨站伪造（CSRF）**：
  * 认证通过后通过响应头下发 `HttpOnly; SameSite=Lax; Path=/` 会话 Cookie（`pms_session`），兼容企业内网门户与 OA 系统的首次超链接跳转；
  * 所有状态变更请求（`POST`、`PUT`、`PATCH`、`DELETE`）强制校验请求头 `Origin`（或回退校验 `Referer`）必须与当前服务域同源。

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
| `400` | `NO_SUBMITTED_EXPERTS` | 触发封板动作时，本轮次下尚无任何已提交的人类专家评审单 |
| `401` | `UNAUTHORIZED` | 未携带有效会话凭证、会话已过期或账号已被管理员禁用吊销 |
| `403` | `MUST_CHANGE_PASSWORD` | 首次登录或被重置密码后，调用除个人信息与修改密码外的受保护接口 |
| `403` | `FORBIDDEN_ROLE` | 调用者缺少所需的全局平台角色或业务上下文授权 |
| `403` | `BLIND_SCORING_ACTIVE` | 目标评审轮次仍处于背靠背盲评中（`BlindScoring`），严禁访问汇总矩阵或导出接口 |
| `404` | `NOT_FOUND` | 目标业务对象不存在或当前调用者无权感知其存在 |
| `409` | `INVALID_STATE_TRANSITION` | 违反业务对象生命周期状态机（如对已封板轮次提交打分、重复发布已发布规则包） |
| `423` | `ACCOUNT_LOCKED` | 连续认证失败达到阈值，账号处于临时锁定窗口期内 |
| `502` | `MODEL_GATEWAY_ERROR` | 内部大模型网关网络不可达、返回协议异常或超过端点超时阈值 |

---

## 2. 边界共享规则与核心 DTO 数据契约

前后端通过共享契约包（`packages/rubric-core`）复用同一套类型定义、校验器与确定性计算契约，确保边界校验与领域规则完全一致。

### 2.1 `SkillPackage` 结构契约 DTO（`ScoringRubricSchema`）

用于规则包创建、编辑、校验与前端动态表单渲染（SDUI）：

```typescript
export interface RubricItemDTO {
  itemId: string;                     // 维度内及全表唯一标识，格式 /^[a-z0-9_]+$/
  title: string;                      // 评审分项标题（1~120 字符）
  categoryTag?: string;               // 跨版本统计归口标签（如 ARCHITECTURE / SECURITY）
  maxScore: number;                   // 分项满分值（> 0）
  requireCommentBelowRatio: number;   // 低于该得分比例时强制要求填写扣分理由，默认 0.8
  sopAnchor: string;                  // 对应语义口径说明书中的锚点标识
}

export interface RubricDimensionDTO {
  dimensionId: string;                // 维度唯一标识
  title: string;                      // 维度名称
  maxScore: number;                   // 维度满分值（必须严格等于其下所有 item.maxScore 之和）
  items: RubricItemDTO[];             // 至少包含 1 个分项
}

export interface DiscountPolicyDTO {
  round1: number;                     // 第 1 轮分数折扣率，范围 (0, 1]（通常为 1.0）
  round2: number;                     // 第 2 轮分数折扣率，范围 (0, 1]（通常为 0.85）
  round3Plus: number;                 // 第 3 轮及后续轮次折扣率，范围 (0, 1]（通常为 0.85）
  description?: string;               // 折扣口径业务说明
}

export interface ScoringRubricSchemaDTO {
  schemaVersion: "3.0";
  maxTotalScore: number;              // 评审表总分（必须严格等于所有 dimension.maxScore 之和）
  scoreStep: number;                  // 打分最小步长（默认 0.5）
  requireOverallComment: boolean;     // 提交时是否强制填写综合文字意见（默认 true）
  discountPolicy: DiscountPolicyDTO;
  dimensions: RubricDimensionDTO[];
}
```

### 2.2 `ReviewSubmission` 打分负载 DTO（`SubmissionScoresDTO`）

用于专家草稿保存、正式提交以及封板汇总矩阵展示：

```typescript
export interface SubmissionItemScoreDTO {
  itemId: string;
  categoryTag?: string;
  score: number;                      // 必须满足 0 <= score <= maxScore 且符合 scoreStep 步长
  maxScore: number;
  comment: string;                    // 当 score / maxScore < requireCommentBelowRatio 时非空必填
}

export interface SubmissionDimensionScoreDTO {
  dimensionId: string;
  items: SubmissionItemScoreDTO[];
}

export interface SubmissionScoresDTO {
  rubricVersion: string;
  dimensions: SubmissionDimensionScoreDTO[];
}
```

### 2.3 共享确定性规则契约（`packages/rubric-core` 导出规范）

| 共享契约标识 | 输入签名 | 边界与领域确定性行为 |
| :--- | :--- | :--- |
| `RubricSchema` | `unknown` | 校验维度满分之和等于 `maxTotalScore`、分项满分之和等于维度满分、且 `itemId` 全表唯一。 |
| `resolveRoundDiscount` | `(policy: DiscountPolicyDTO, roundNo: number)` | 根据轮次序号 $k$ 自动派生折扣率 $d \in (0, 1]$（$k=1 \to \text{round1}$，$k=2 \to \text{round2}$，$k \ge 3 \to \text{round3Plus}$）。 |
| `buildSubmissionValidator` | `(rubric: ScoringRubricSchemaDTO)` | 运行时动态构建提交单校验器，强制约束分值边界、步长合法性与低分必填说明。 |
| `calculateSubmissionTotal` | `(scores: SubmissionScoresDTO)` | 确定性累加所有分项得分得出原始总分 $S_i$（保留 $2$ 位小数），忽略客户端传入的汇总值。 |
| `calculateRoundScore` | `(humanTotals: number[], discountRate: number)` | 计算有效人类专家原始总分的算术均分 $\text{AvgScore}$ 与折后分 $\text{FinalScore} = \text{AvgScore} \times d$。 |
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
| `GET` | `/admin/users` | `SystemAdmin` 或 `BusinessAdmin`（只读检索） | Query: `?keyword=&deptCode=&status=&page=&pageSize=` | 分页返回平台用户目录（`BusinessAdmin` 仅用于项目建组与评审专家指派选人）。 |
| `POST` | `/admin/users` | `SystemAdmin` | `{ username, displayName, empNo?, deptCode, platformRole, initPassword }` | 创建新 `User` 对象（默认标记首次登录强制改密），生成 `AuditRecord`。 |
| `POST` | `/admin/users/import` | `SystemAdmin` | `multipart/form-data` (`file`: `.xlsx` / `.csv`) | 批量校验并初始化员工账号，返回 `{ total, imported, failedRows: Array<{ rowNo, username, reason }> }`。 |
| `PATCH` | `/admin/users/{userId}` | `SystemAdmin` | `{ displayName?, deptCode?, platformRole?, status? }` | 更新用户属性或生命周期状态；当状态变更为 `Disabled` 时即时吊销该用户所有有效 `Session` 并生成 `AuditRecord`。 |
| `POST` | `/admin/users/{userId}/reset-password` | `SystemAdmin` | `{ newPassword: string }` | 重置目标用户凭证并强制下次登录改密，吊销旧会话并生成 `AuditRecord`。 |
| `GET` | `/admin/configs` | `SystemAdmin` | 无 | 返回平台运行参数集合（如单文件大小上限、允许上传格式白名单）。 |
| `PUT` | `/admin/configs/{configKey}` | `SystemAdmin` | `{ value: unknown }` | 热更新平台配置参数并刷新缓存，生成 `AuditRecord`。 |
| `GET` | `/dicts/{dictType}` | 已登录 | Path: `DEPT` \| `STAGE` \| `CATEGORY_TAG` \| `PROJECT_TYPE` | 返回启用状态的业务字典选项列表 `Array<{ code, label, sortOrder, extra }>`。 |
| `POST` | `/admin/dicts` | `SystemAdmin` | `{ dictType, dictCode, dictLabel, sortOrder, extra?, isActive? }` | 创建或更新标准化业务字典条目。 |
| `GET` | `/admin/audit-logs` | `SystemAdmin` 或 `BusinessAdmin` | Query: `?action=&targetType=&targetId=&actorId=&page=&pageSize=` | 分页查询不可篡改 `AuditRecord` 列表（含操作人、原因及变更前后业务快照）。 |
| `GET` | `/admin/health` | `SystemAdmin` | 无 | 返回内网自检探针摘要 `{ dbStatus, dbLatencyMs, backupClientAligned, diskFreePct, pendingJobs, failedJobs, lastBackupAt, modelEndpoints[] }`。 |
| `POST` | `/admin/backups/trigger` | `SystemAdmin` | 无 | 派发即时双备份异步作业，返回 `202 ACCEPTED` `{ jobId }`。 |

### 3.3 模块三：内部模型端点与智能体路由管理（`/api/v1/admin/models` & `/api/v1/admin/agent-routes`）

| 方法 | 资源路径 | 权限守卫 | 请求参数 / 请求体 DTO | 响应 `data` DTO 与领域动作映射 |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/admin/models` | `SystemAdmin` | Query: `?capabilityType=&isActive=` | 返回已注册 `ModelEndpoint` 列表（访问密钥仅返回脱敏掩码 `apiKeyMask`，绝不输出明文）。 |
| `POST` | `/admin/models` | `SystemAdmin` | `{ displayName, capabilityType, baseUrl, apiKey, modelName, defaultParams?, timeoutMs? }` | 注册内部模型端点（静态加密托管访问密钥），生成 `AuditRecord`。 |
| `PATCH` | `/admin/models/{modelId}` | `SystemAdmin` | `{ displayName?, baseUrl?, apiKey?, modelName?, defaultParams?, timeoutMs?, isActive? }` | 更新端点配置（仅传入新 `apiKey` 时轮换密文），生成 `AuditRecord`。 |
| `POST` | `/admin/models/{modelId}/test` | `SystemAdmin` | 可选临时试测体 `{ baseUrl, apiKey, modelName, capabilityType }` | 发起轻量连通性探针并更新端点健康度，返回 `{ status: "OK" \| "FAILED", latencyMs, diagnosticMessage }`。 |
| `GET` | `/admin/agent-routes` | `SystemAdmin` | 无 | 返回全部智能体场景与主/备 `ModelEndpoint` 的 `AgentRoute` 绑定列表。 |
| `PUT` | `/admin/agent-routes/{agentType}` | `SystemAdmin` | `{ primaryModelId: string \| null, fallbackModelId?: string \| null }` | 校验能力类型兼容性后热切换场景模型路由，生成 `AuditRecord`。 |

### 3.4 模块四：统一规则包资产与 AI 配表副驾驶（`/api/v1/skills`）

| 方法 | 资源路径 | 权限守卫 | 请求参数 / 请求体 DTO | 响应 `data` DTO 与领域动作映射 |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/skills` | `BusinessAdmin` 或相关任务查看者 | Query: `?packageType=&packageCode=&status=&page=&pageSize=` | 分页查询 `SkillPackage` 资产及其历史版本列表。 |
| `GET` | `/skills/{skillId}` | `BusinessAdmin` 或关联评审专家 | 无 | 返回完整规则包详情（含 `schemaJson` 结构契约与 `sopMarkdown` 语义口径）。 |
| `POST` | `/skills` | `BusinessAdmin` | `{ packageCode, packageType, name, version, cloneFromId? }` | 创建处于 `Draft` 状态的规则包草稿（支持从历史版本克隆）。 |
| `PUT` | `/skills/{skillId}` | `BusinessAdmin` | `{ name?, schemaJson, sopMarkdown, changeSummary? }` | 仅允许 `Draft` 状态更新；执行 `RubricSchema` 校验并返回 `{ skill, validationWarnings[] }`。 |
| `POST` | `/skills/{skillId}/publish` | `BusinessAdmin` | `{ changeSummary: string }` | 执行数学守恒强校验，通过后将 `SkillPackage` 跃迁为不可变 `Published` 终态，生成 `AuditRecord`。 |
| `POST` | `/skills/{skillId}/copilot/import` | `BusinessAdmin` | `multipart/form-data` (`file`: `.xlsx` / `.docx`) | 确定性提取旧表文本并派发异步冷启动导入作业，立即返回 `202 ACCEPTED` `{ jobId }` 避免长耗时超时。 |
| `POST` | `/skills/{skillId}/copilot/chat` | `BusinessAdmin` | `{ message: string, historyMessages?: ChatMessageDTO[], currentSchemaJson, currentSopMarkdown }` | **SSE 流式推送接口**：`historyMessages` 由前端传入最近 $6$ 轮对话上下文；Harness 执行标准 Tool Calling 与校验自愈，通过 SSE 推送阶段状态、变更后的草稿快照及 `traceId`。 |

### 3.5 模块五：研发项目与阶段评审任务（`/api/v1/projects` & `/api/v1/tasks`）

| 方法 | 资源路径 | 权限守卫 | 请求参数 / 请求体 DTO | 响应 `data` DTO 与领域动作映射 |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/projects` | 已登录 | Query: `?deptCode=&stage=&keyword=&page=&pageSize=` | 按项目可见密级与成员归属过滤，分页返回研发项目列表。 |
| `POST` | `/projects` | `BusinessAdmin` 或项目建项权限 | `{ projectCode, name, description?, deptCode, ownerId, visibilityScope, memberIds[] }` | 创建 `Project` 业务对象并建立初始项目成员语义关系。 |
| `GET` | `/projects/{projectId}` | 项目可见权限 | 无 | 返回项目详情、成员名单及各阶段 `ReviewTask` 概览。 |
| `PUT` | `/projects/{projectId}/members` | `BusinessAdmin` 或项目负责人 | `{ members: Array<{ userId: string, role: "OWNER" \| "MEMBER" }> }` | 同步更新项目成员归属关系。 |
| `POST` | `/projects/{projectId}/tasks` | `BusinessAdmin` | `{ stage: ProjectStage, title: string }` | 为项目指定阶段创建或获取 `ReviewTask` 评审主线容器。 |
| `GET` | `/tasks/{taskId}` | `BusinessAdmin` 或项目成员 | 无 | 返回阶段评审任务详情、当前生效轮次摘要、独立结论评价信息及历史轮次列表。 |

### 3.6 模块六：独立评审轮次、盲评、封板、导出、评价与管理员撤回（`/api/v1/rounds` & `/api/v1/tasks/{taskId}/evaluate`）

| 方法 | 资源路径 | 权限守卫 | 请求参数 / 请求体 DTO | 响应 `data` DTO 与领域动作映射 |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/tasks/{taskId}/rounds` | `BusinessAdmin` | `{ rubricPackageId: string, expertUserIds: string[], artifactIds: string[] }` | 触发 **`CreateReviewRound`** 领域动作：冻结 `Published` 规则包、自动派生轮次折扣率、一次性锁定指派专家与待审 `Artifact`，轮次直接进入 `BlindScoring` 态并发布 `RoundStarted` 领域事件。 |
| `GET` | `/rounds/{roundId}` | `BusinessAdmin` / 本轮指派专家 / 项目成员 | 无 | 返回轮次基本元数据、冻结规则包摘要与绑定附件清单；**盲评期间严格隐藏所有专家得分与意见明细**。 |
| `GET` | `/rounds/{roundId}/submissions/me` | 本轮指派专家 | 无 | 仅返回调用者本人的 `ReviewSubmission`（首次打开自动初始化 `Draft`）及冻结的规则包结构与 SOP 口径。 |
| `PUT` | `/rounds/{roundId}/submissions/me/draft` | 本轮指派专家 | `{ scoresJson: SubmissionScoresDTO, overallComment: string }` | 仅允许 `BlindScoring` 期间且本人评审单处于 `Draft` 态时保存草稿（跳过必填项拦截）。 |
| `POST` | `/rounds/{roundId}/submissions/me/submit` | 本轮指派专家 | `{ scoresJson: SubmissionScoresDTO, overallComment: string }` | 触发 **`SubmitReview`** 领域动作：运行动态校验器并确定性核算原始总分，将本人评审单置为 `Submitted` 终态，发布 `SubmissionSubmitted` 领域事件。 |
| `GET` | `/rounds/{roundId}/progress` | `BusinessAdmin` | 无 | 返回本轮指派专家提交进度监控列表（含提交状态与修订次数，不暴露分数）。 |
| `POST` | `/rounds/{roundId}/seal` | `BusinessAdmin` | `{ summaryComment?: string }` | 触发 **`SealRound`** 领域动作：校验人类专家提交数 $N \ge 1$，核算算术均分与折后分，冻结轮次为 `Sealed`，按“末次生效”更新任务有效轮次并重置评价态为 `Pending`，生成 `AuditRecord` 并发布 `RoundSealed` 事件。 |
| `GET` | `/rounds/{roundId}/summary` | `BusinessAdmin` 或项目成员（仅 `Sealed` 后） | 无 | **盲评期间调用强制返回 `403 BLIND_SCORING_ACTIVE`**；封板后返回专家-分项横向对比矩阵、各维度均分、折后总分及全部文字意见汇总。 |
| `GET` | `/rounds/{roundId}/export` | `BusinessAdmin` 或项目成员（仅 `Sealed` 后） | 无 | **盲评期间返回 `403 BLIND_SCORING_ACTIVE`**；封板后生成并返回包含汇总得分、专家意见矩阵与当前任务评价结论的标准化 `.xlsx` 归档文件流。 |
| `POST` | `/tasks/{taskId}/evaluate` | `BusinessAdmin` | `{ evaluationStatus: "PASSED" \| "CONDITIONALLY_PASSED" \| "REJECTED", evaluationComment: string }` | 触发 **`EvaluateReviewTask`** 领域动作（与算分彻底解耦）：更新任务最终结论与定论说明，生成 `AuditRecord` 并发布 `TaskEvaluated` 领域事件。 |
| `POST` | `/rounds/{roundId}/submissions/{submissionId}/withdraw` | `BusinessAdmin` | `{ reason: string }`（强制必填） | 触发 **`WithdrawSubmission`** 领域动作（撤回特定专家意见）：仅 `BlindScoring` 期间有效；留存撤回前数据快照至 `AuditRecord`，将目标评审单退回 `Draft` 态并递增修订号，发布 `SubmissionWithdrawn` 事件。 |
| `POST` | `/rounds/{roundId}/rollback` | `BusinessAdmin` | `{ reason: string }`（强制必填） | 触发 **`RollbackRound`** 领域动作（反封板撤回轮次）：将 `Sealed` 轮次回退至 `BlindScoring` 态并清空汇总分，同步重置任务评价态为 `Pending` 并将有效轮次指针回退至上一个已封板历史轮次，生成 `AuditRecord` 并发布 `RoundRolledBack` 事件。 |

### 3.7 模块七：静态附件管理、异步作业状态与站内待办（`/api/v1/artifacts`, `/api/v1/jobs`, `/api/v1/notifications`）

| 方法 | 资源路径 | 权限守卫 | 请求参数 / 请求体 DTO | 响应 `data` DTO 与领域动作映射 |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/artifacts/upload` | `BusinessAdmin` 或项目成员 | `multipart/form-data` (`projectId`, `file`) | 执行项目级静态文档上传（校验大小上限、白名单与二进制文件头签名，相同内容自动去重），返回 `{ artifactId, fileName, fileSizeBytes }`（待发起轮次时一次性绑定）。 |
| `GET` | `/artifacts/{artifactId}/download` | `BusinessAdmin` / 项目成员 / 关联轮次专家 | 无 | 权限核验通过后返回二进制附件下载流（`Content-Disposition: attachment`）。 |
| `GET` | `/jobs/{jobId}` | 作业发起人或 `SystemAdmin` | 无 | 查询异步作业执行状态 `{ jobId, jobType, status: "PENDING" \| "RUNNING" \| "SUCCEEDED" \| "FAILED", result?, errorMessage? }`。 |
| `GET` | `/notifications` | 已登录 | Query: `?isRead=&page=&pageSize=` | 分页查询当前用户的站内待办与系统通知列表。 |
| `POST` | `/notifications/{notificationId}/read` | 通知接收本人 | 无 | 标记指定站内通知为已读状态。 |
| `POST` | `/notifications/read-all` | 已登录 | 无 | 将当前用户全部未读站内通知批量标记为已读。 |