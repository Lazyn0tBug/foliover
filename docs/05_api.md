# foliover — 接口契约规格书（API Contract）

> **文档编号**：DOC-05-API
>
> **文档版本**：描述系统现状；设计演进见文末「修订记录」。
>
> **上游依据**：业务模型 `DOC-01-BUSINESS-MODEL` $\cdot$ 本体设计 `DOC-02-ONTOLOGY-DESIGN` $\cdot$ 业务需求 `DOC-03-PRD` $\cdot$ 系统架构 `DOC-04-ARCH`
>
> **文档定位**：定义 `only-review` 原型对外暴露的 `/api/v1` REST 接口规范、异构评分共享契约 DTO、权限守卫、标准业务错误码，以及分支链表各动作的输入输出契约。

---

## 1. 通用通信协议与错误码契约

- **基础前缀**：`/api/v1`（前后端同域）；靠 Cookie 鉴权的状态变更请求必须带同源 `Origin` 或 `Referer`（两者都缺返回 `403`），带 Bearer 的请求不受此限；未知路径返回 `404 NOT_FOUND`。
- **会话鉴权**：`HttpOnly; SameSite=Lax` Cookie（`foliover_session`）与 `Authorization: Bearer <token>`（仅内存态）双通道兼容。
- **统一响应信封**：`{ "code": "OK" | "<ERR_CODE>", "message": string, "data": T, "traceId": string }`（文件流导出除外）。
- **时间字段**：一律为 ISO 8601 UTC 字符串（如 `2026-12-17T03:00:00.000Z`），SQLite 与 PostgreSQL 一致；界面按浏览器本地时区显示。

### 标准 HTTP 状态码与业务错误码

| HTTP  | `code`                      | 触发场景                                                                                                                                    |
| :---- | :-------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------ |
| `200` | `OK`                        | 同步请求成功                                                                                                                                |
| `400` | `VALIDATION_ERROR`          | DTO、Excel 格式或异构评分表单校验失败（附 `details[]`）；请求体或查询参数里的编号不是 UUID                                                  |
| `401` | `UNAUTHORIZED`              | 未登录、会话失效或已被吊销；登录时账号或密码错误。前端把 401 当作登录失效（见表下说明），填写错误不用 401                                   |
| `403` | `MUST_CHANGE_PASSWORD`      | 首次登录或重置密码后未改密前访问业务接口                                                                                                    |
| `403` | `FORBIDDEN_ROLE`            | 角色权限不足，或 `SYS_ADMIN` 试图访问评审分数接口                                                                                           |
| `403` | `SCORING_IN_PROGRESS`       | 执行节点处于 `SCORING` 期间请求汇总结果或导出                                                                                               |
| `404` | `NOT_FOUND`                 | 对象不存在或无权可见；路径上的编号不是 UUID 也按不存在处理                                                                                  |
| `409` | `INVALID_STATE_TRANSITION`  | 非法状态流转（如非末端节点撤回、已存在进行中评审、对非 `SCORING` 节点提交）                                                                 |
| `409` | `RETRY_NOT_ALLOWED`         | 活动已处于 `PASSED` 或 `FAILED_FINAL`（不允许再评或已达有效上限），拒绝发起新执行                                                           |
| `409` | `DEPENDENCY_NOT_SATISFIED`  | 显式声明了 `dependsOnActivityId` 的活动前置依赖尚未 `PASSED`                                                                                |
| `409` | `EXECUTION_NOT_READY`       | 发起专家评审时有效专家数 `< 1`（该项目尚未分派任务）；评分模型未确认见 `422 RUBRIC_NOT_CONFIRMED`                                           |
| `409` | `AVOIDANCE_CONFLICT`        | 确认分派时预案命中回避规则，`data.details.conflicts` 返回冲突明细                                                                           |
| `409` | `TASK_LOCKED`               | 任务内已有评审项开评，不能再调整项目或取消                                                                                                  |
| `409` | `NOT_ALL_SUBMITTED`         | 汇总出分时仍有有效专家未提交                                                                                                                |
| `422` | `OBJECTIVE_DATA_INCOMPLETE` | 发起专家评审（开评）时仍有客观项未录完，`data.details.missingItemIds` 列出缺少的评估项；出分时同样校验，作为兜底                            |
| `409` | `NOT_LEAF_EXECUTION`        | 试图撤回非有效主链最末端的历史节点                                                                                                          |
| `409` | `VERSION_CONFLICT`          | 保存时 `revision` 并发冲突（如评审种类词表、评分模型的初始基线与评审的临时基线）：打开后有人保存过，须重新载入                              |
| `409` | `REVIEW_RUBRIC_LOCKED`      | 评审已开评，评审基线已冻结，不能再修改或改选评分模型                                                                                        |
| `409` | `RUBRIC_BOUND_TO_REVIEW`    | 修改或确认绑定在评审上的评分模型的初始基线（由该评审维护，开评后解除），`data.details.reviewId` 指出评审                                    |
| `409` | `JOB_IN_PROGRESS`           | 同一对象已有同类长任务在执行（如同一评审的 AI 调整或 Excel 导入、同一范围的看板分析、手动备份），等它结束后再发起                           |
| `409` | `RUBRIC_IN_USE`             | 删除已有评审基线、或正绑定在评审上的评分模型                                                                                                |
| `413` | `PAYLOAD_TOO_LARGE`         | 请求体超出上限：JSON 接口 5 MB；上传接口的单个文件超过 `upload.maxSizeMb`（默认 50 MB），或整个请求超过 `MAX_REQUEST_BODY_MB`（默认 60 MB） |
| `422` | `RUBRIC_NOT_COMPLETED`      | 选用了其他评审尚未开评的临时基线（只能选初始基线或已冻结的评审基线）                                                                        |
| `422` | `RUBRIC_FORMULA_INVALID`    | 确认基线时仍有错误的公式，或自动样例求值出错，`data.details[]` 列出评估项、错误、位置或样例                                                 |
| `422` | `RUBRIC_NOT_CONFIRMED`      | 开评时评审基线尚未确认，或确认后又保存或改选                                                                                                |
| `422` | `EXPERT_AVOIDANCE_CONFLICT` | 专家与项目同行业、同部门或为项目成员，不在专家库或账号已停用                                                                                |
| `423` | `ACCOUNT_LOCKED`            | 连续 5 次密码错误触发 15 分钟锁定                                                                                                           |
| `429` | `RATE_LIMITED`              | 登录接口单来源请求频率超限（每分钟 30 次）                                                                                                  |
| `502` | `MODEL_GATEWAY_ERROR`       | 内部模型网关不可达或返回协议异常（Excel 编译接口可按配置降级）                                                                              |

> **401 与登录失效**：前端收到 401（登录、退出接口除外）即切回登录页，说明原因，重新登录后停在原页面（换了账号回首页）。因此「填错了」一类的错误一律用 400，例如改密码时原密码不正确回 `400 VALIDATION_ERROR`。专家评分页未提交的内容暂存在本浏览器标签页，重新登录后恢复（2026-12-18）。

---

## 2. 共享评分契约 DTO（`packages/rubric-core`，评分模型 3.0）

业务含义见 `DOC-02-ONTOLOGY-DESIGN` §9.1。3.0 不兼容 2.0：`schemaVersion` 不是 `'3.0'` 的评分模型一律校验失败。

### 2.1 `HybridRubricSchemaDTO`（评分模型与判定规则）

```typescript
export type RubricItemSource = 'SUBJECTIVE' | 'OBJECTIVE'; // 由计分方式推出，不单独存
export type RubricItemType = 'SCORE' | 'PASS_FAIL' | 'TEXT'; // 计分项 / 通过项 / 意见项，由计分方式推出

// —— 主观（每位专家填）——
export interface ExpertScoreMethodDTO {
  method: 'EXPERT_SCORE'; // 计分项：专家打分，定点整数求均值
  maxScore: number; // > 0，且为 scoreStep 的整数倍
  requireCommentBelowRatio?: number; // 得分/满分低于该比例时必填说明，默认 0.8
}
export interface ExpertPassMethodDTO {
  method: 'EXPERT_PASS'; // 通过项：专家判断通过/不通过
  voteRule: 'UNANIMOUS' | 'MAJORITY';
  majorityRatio?: number; // MAJORITY 时生效，默认 0.5001（过半）
  requireCommentWhenFailed?: boolean; // 默认 true
}
export interface ExpertCommentMethodDTO {
  method: 'EXPERT_COMMENT'; // 意见项：只收文字
}

// —— 客观（每个执行节点开评前录入一次，录入的是个数）——
// 录入固定为两个个数：应完成（target，整数 >= 1）与已完成（actual，整数 >= 0，可超过应完成）。
// 公式只能引用：应完成、已完成、完成率（= 已完成 / 应完成 × 100，百分数）、满分（仅计分项）。
export interface ObjectiveMethodDTO {
  method: 'OBJECTIVE';
  kind: 'SCORE' | 'PASS_FAIL'; // 客观项只能是计分项或通过项
  maxScore?: number; // kind = 'SCORE' 时必填
  unit?: string; // 计数单位，如“件”“项”“篇”，仅用于显示，≤ 10 字
  allowNotApplicable?: boolean; // 可不适用：允许两列填「/」，默认 false
  notApplicableScore?: number; // 仅 SCORE 且可不适用时：填「/」的得分，0 <= v <= maxScore；缺省为 maxScore（加分项缺省为 0）
  formula: string; // Excel 式公式；SCORE 结果为数值，PASS_FAIL 结果为真假
}

export type ScoringMethodDTO =
  | ExpertScoreMethodDTO
  | ExpertPassMethodDTO
  | ExpertCommentMethodDTO
  | ObjectiveMethodDTO;

export interface RubricItemDTO {
  itemId: string; // 全表唯一 /^[a-z0-9_]+$/
  title: string;
  categoryTag?: string;
  sopAnchor: string;
  bonus?: boolean; // 加分项（附加题）：只允许在计分项上；满分不计入总满分
  scoring: ScoringMethodDTO;
}

export interface RubricDimensionDTO {
  dimensionId: string;
  title: string;
  items: RubricItemDTO[];
}

export interface VerdictRuleDTO {
  passScore?: number; // 及格线；与含加分的总分（经轮次上限后）比较；没有计分项时不得设置
  customSummaryNote?: string; // AI 提取并由人工确认的判定逻辑文字说明
}

export interface RetryPolicyDTO {
  allowRetry: boolean;
  maxAttempts?: number | null; // null 表示不限有效次数
  attemptScoreCaps?: number[]; // 按主链深度生效的总分上限（如 [105, 85, 85]），唯一的计分调整
}

export interface HybridRubricSchemaDTO {
  schemaVersion: '3.0';
  scoreStep: number; // 主观计分项的打分步长，默认 0.5
  requireOverallComment: boolean; // 默认 true
  verdictRule: VerdictRuleDTO;
  defaultRetryPolicy: RetryPolicyDTO; // 评审的再评规则（字段名沿用），评审与评审种类不再另存
  dimensions: RubricDimensionDTO[];
}
```

保存时的校验（失败返回 `400 VALIDATION_ERROR`，`details[]` 指出评估项与原因）：

- `itemId` 全表唯一；`bonus` 只出现在计分项上；至少有一个评估项。
- 客观项公式（保存时允许有错误，错误随响应返回；确认与开评时必须没有错误）：语法正确、开头可带 `=`、只引用 `应完成`、`已完成`、`完成率` 与 `满分`（通过项不得引用 `满分`）、函数名与参数个数合法、结果类型与 `kind` 一致；长度 $\le 1000$、嵌套深度 $\le 40$。
- `notApplicableScore` 只能出现在可不适用的客观计分项上，且在 `0 ~ maxScore` 之间。

### 2.2 评分记录：`ExpertScoreDTO` 与 `OverallScoreDTO`

专家评分与总体评分是同一种逐项结构；专家评分只含主观项，在形式上是总体评分的子集。

```typescript
export interface ItemScoreDTO {
  itemId: string;
  score?: number; // 计分项：主观项 0 <= val <= maxScore 且为 scoreStep 整数倍
  passed?: boolean; // 通过项
  comment: string; // 说明或扣分/不通过原因；意见项只有 comment
}

// 专家评分：提交（及出分前重新提交）时整份写入，只含主观项
export interface ExpertScoreDTO {
  items: ItemScoreDTO[];
  overallComment: string;
}

// 总体评分：出分时写入一次，含全部评估项
export interface OverallItemScoreDTO extends ItemScoreDTO {
  source: 'SUBJECTIVE' | 'OBJECTIVE';
  itemType: 'SCORE' | 'PASS_FAIL' | 'TEXT';
  bonus?: boolean;
  maxScore?: number; // 计分项满分
  votes?: { passed: number; total: number }; // 主观通过项的票数
  counts?: { target: number; actual: number }; // 客观项录入的应完成、已完成（抄自录入记录；填「/」时没有）
  notApplicable?: boolean; // 客观项填了「/」：计分项 score 为不适用时得分，通过项没有 passed 且不参与判定
}
export interface OverallScoreDTO {
  items: OverallItemScoreDTO[]; // 主观计分项 score 为主观得分（多位专家的平均）
  subjectiveScore: number; // 主观计分项（不含加分项）之和
  objectiveScore: number; // 客观计分项（不含加分项）之和
  bonusScore: number; // 加分项之和
  totalScore: number | null; // 三者之和，封顶前；没有计分项时为 null
  maxScoreSum: number | null; // 总满分 = 非加分计分项满分之和
  scoreCap: number | null; // 本轮总分上限；不封顶为 null
  finalScore: number | null; // 按轮次上限截断后
  capped: boolean;
  passScore: number | null; // 及格线，与 finalScore 比较
  failedPassItemIds: string[]; // 未通过的通过项（填「/」的不适用通过项不计入）
  outcome: 'PASSED' | 'FAILED_RETRYABLE' | 'FAILED_FINAL';
  expertCount: number; // 参与汇总的专家人数
}
```

### 2.3 `ObjectiveValuesDTO`（客观数据录入）

```typescript
export interface ObjectiveValueDTO {
  itemId: string; // 只能是客观项
  notApplicable?: boolean; // 填「/」：只允许可不适用的项，此时不传 target、actual
  target?: number | null; // 应完成，整数 1 ~ 1000000
  actual?: number | null; // 已完成，整数 0 ~ 1000000，可超过应完成
  comment?: string; // 数据来源或说明，≤ 1000 字
}

export interface ObjectiveValuesDTO {
  values: ObjectiveValueDTO[]; // 只传要保存的项，按评估项整条覆盖
}

// 一项算“已录完”：填了「/」，或两个个数都已填
export interface ObjectiveItemResultDTO {
  score?: number; // 计分项：公式结果；填「/」时为不适用时得分
  passed?: boolean; // 通过项：公式结果；填「/」时没有
  notApplicable?: boolean;
}

export interface ObjectiveEntryItemDTO {
  itemId: string;
  title: string;
  dimensionTitle: string;
  kind: 'SCORE' | 'PASS_FAIL';
  bonus?: boolean;
  maxScore?: number;
  unit?: string;
  allowNotApplicable: boolean;
  notApplicableScore?: number; // 已按缺省规则补齐
  formula: string;
  value?: ObjectiveValueDTO & {
    complete: boolean;
    result?: ObjectiveItemResultDTO; // 已录完时才有
    enteredBy?: { userId: string; name: string };
    enteredAt?: string;
  };
}

// GET /executions/{execId}/objective 与 PUT 的返回
export interface ObjectiveEntryViewDTO {
  executionId: string;
  lifecycleStatus: 'PREPARING' | 'SCORING' | 'COMPLETED';
  editable: boolean; // 仅业务管理员、PREPARING 且未撤回时为 true
  items: ObjectiveEntryItemDTO[]; // 按评分模型顺序，只含客观项
  progress: { total: number; entered: number }; // entered 为已录完的项数
}
```

- **保存**：`PUT` 只传要保存的项，每项整条覆盖；两个个数都为空、未填「/」且没有说明时删除该项录入。只填了一个个数也可以保存（录入页自动保存半填的行），这一项算未录完，不算结果。
- **校验**（失败 `400 VALIDATION_ERROR`，`details` 指出评估项，整批不保存）：评估项须是当前快照里的客观项；个数须为范围内的整数；「/」只用于可不适用的项，且不能同时给个数；两个个数都有时按公式求值，除以零或计分结果超出 `0 ~ 满分` 报错，提示联系评分模型维护人。
- **结果**在保存时算出并存下；筹备期执行节点的评分模型快照被更换时（`PATCH /executions/{execId}` 或 `PATCH /reviews/{reviewId}` 改评分模型），按新快照重算全部已录入项，在新快照里不存在、不再是客观项或不再允许「/」却填了「/」的项被删除，响应附 `clearedObjectiveItemIds`（`PATCH /executions` 为评估项 id 列表；`PATCH /reviews` 为 `[{ executionId, itemIds }]`，只列有清除的节点），并写审计。评审项的执行不能单独换评分模型（`409`），所以实际只经 `PATCH /reviews` 触发。
- **带出**：新建执行节点时，从同一评审项最近一个有客观录入的节点（含已撤回节点）复制录入值，按新节点快照重算；不适用于新快照的项不带出。
- **冻结**：开评后不可写，出分与撤回都不删除录入，作为留痕随节点保留。

### 2.4 共享确定性引擎导出（`packages/rubric-core`）

| 导出                             | 输入                                                                                | 确定性行为                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| :------------------------------- | :---------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HybridRubricSchema`             | `unknown`                                                                           | 校验 3.0 结构与 §2.1 规则，含公式语法与类型检查。                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `parseFormula` 等公式函数        | 公式文本 / 语法树 / 变量表                                                          | `parseFormula`、`typeCheckFormula`、`evaluateFormula`：自写解析与求值，不使用 `eval`；除以零与结果越界报错。                                                                                                                                                                                                                                                                                                                                                                                     |
| `FORMULA_MODELS`                 | —                                                                                   | 六种公式模型（`DOC-02-ONTOLOGY-DESIGN` §9.1 客观项）的 `{ id, name, kind, starterFormula }`，只是起始公式文本。                                                                                                                                                                                                                                                                                                                                                                                  |
| `checkFormula`                   | `(formula, kind)`                                                                   | 语法、名称、函数、参数个数与结果类型检查，返回 `{ ok }` 或 `{ ok: false, message, position }`（出错的字符位置）；编辑台即时检查、保存、确认与开评共用。                                                                                                                                                                                                                                                                                                                                          |
| `buildHybridSubmissionValidator` | `HybridRubricSchemaDTO`                                                             | 校验 `ExpertScoreDTO`，只含主观项：必填、值域、步长及低分/不通过必填原因。                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `evaluateObjectiveItem`          | `(item, value)`                                                                     | 校验应完成、已完成或「/」，按公式求值（`完成率` 由系统算出），返回 `{ score }`、`{ passed }` 或 `{ notApplicable, score? }`；录入保存、重算、带出与试算共用。                                                                                                                                                                                                                                                                                                                                    |
| `evaluateExecutionVerdict`       | `(schema, retryPolicy, depth, activeAttemptCap, humanSubmissions, objectiveValues)` | 1. 主观项按方式聚合（计分项按定点整数求多位专家的平均得主观得分、通过项全票或多数、意见归集）；<br>2. 客观项抄录录入保存时已算出的结果（不重算），缺值即报 `OBJECTIVE_DATA_INCOMPLETE`（开评前已校验，此处为兜底）；<br>3. 任一通过项不通过即不通过，填「/」的客观通过项不参与；<br>4. 总分 = 全部计分项得分直接相加（含加分），按 `activeAttemptCap` 截断后与 `passScore` 比较；<br>5. 结合 `retryPolicy` 与 `depth` 输出 `OverallScoreDTO`（结论、主观分/客观分/加分/总分/最终分与逐项结果）。 |
| `simulateRubricVerdict`          | `(schema, sample?)`                                                                 | 评分模型试算（评审编辑台）：可给出样例专家打分与样例应完成/已完成（或「/」）；未给出时自动构造“全部满分且通过 / 通过项不通过 / 总分不足 / 加分超过满分”等样例。                                                                                                                                                                                                                                                                                                                                  |

---

## 3. 全量 REST 接口清单（`/api/v1`）

### 3.1 身份认证与基础支撑（`/api/v1/auth`, `/api/v1/admin`, `/api/v1/dicts`）

| 方法                        | 路径                                                                                    | 权限                              | 说明                                                                                                                                                                                                                                                                                                                                                                                                           |
| :-------------------------- | :-------------------------------------------------------------------------------------- | :-------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`                      | `/auth/login`                                                                           | 公开                              | 账号密码登录（单来源每分钟限 30 次，超限 `429 RATE_LIMITED`；5 次错密锁 15 分钟；账号不存在与密码错误统一回 `401`「账号或密码错误」），返回 `{ user, mustChangePwd, sessionToken }` 并写 Cookie。                                                                                                                                                                                                              |
| `POST`                      | `/auth/logout`                                                                          | 已登录                            | 吊销会话并清 Cookie。                                                                                                                                                                                                                                                                                                                                                                                          |
| `POST`                      | `/client-errors`                                                                        | 公开（同源，每来源每分钟 30 条）  | 前端未捕获异常与渲染崩溃回报，写入服务端日志；`X-Trace-Id` 为界面显示的错误编号；固定回 `204`。                                                                                                                                                                                                                                                                                                                |
| `GET`                       | `/auth/me`                                                                              | 已登录                            | 返回当前用户与未读待办数。                                                                                                                                                                                                                                                                                                                                                                                     |
| `POST`                      | `/auth/change-password`                                                                 | 已登录                            | 修改密码并解除首次登录改密限制；同时吊销本会话以外的全部会话。                                                                                                                                                                                                                                                                                                                                                 |
| `GET/POST/PATCH`            | `/admin/users`, `/admin/users/import`                                                   | `SYS_ADMIN` / `BIZ_ADMIN`（只读） | 人员管理、批量导入（仅 `.xlsx`，含部门与行业；逐行成功或失败，初始口令与单个新建一样至少 8 位，相同的初始口令只算一次哈希）、禁用与重置密码即时踢出。                                                                                                                                                                                                                                                          |
| `GET/POST/PATCH/DELETE/PUT` | `/admin/models`, `/admin/models/{id}`, `/admin/models/{id}/test`, `/admin/models/order` | `SYS_ADMIN`                       | 本应用使用的模型清单：按优先顺序调用（第 1 个为主模型，其余依次备用），AES-256-GCM 密钥托管、连通探针、排序与删除。修改或测试时换了接口地址（`mock://` 除外）必须同时填写 API Key，否则 `400`：已保存的密钥只发给原地址；试填参数的测试结果不记到模型上。列表与详情另返回真实调用的状态 `lastCallOkAt`、`lastCallFailedAt`、`lastCallError`、`consecutiveCallFailures`（改地址、密钥、模型标识或超时后清零）。 |
| `GET/PUT`                   | `/admin/configs`, `/admin/configs/{configKey}`                                          | `SYS_ADMIN`                       | 系统全局参数读取与维护。                                                                                                                                                                                                                                                                                                                                                                                       |
| `GET`                       | `/admin/health`                                                                         | 已登录                            | 服务运行态、数据库与模型连通健康探针。                                                                                                                                                                                                                                                                                                                                                                         |
| `POST`                      | `/admin/backups/trigger`                                                                | `SYS_ADMIN`（`BACKUP_TRIGGER`）   | 手动备份数据库（与每日自动备份同一流程，保留最近 14 份，审计 `BACKUP_RUN`，来源 `MANUAL_TRIGGER`）。**长任务**：立即返回 `{ job }`（执行中），结果 `{ backupFile, createdAt }` 经 `GET /jobs/{jobId}` 取回。同时只允许一个手动备份在执行（不分发起人），否则 `409 JOB_IN_PROGRESS`。（2026-12-18 起，原为同步返回结果。）                                                                                      |
| `GET/PUT/POST`              | `/dicts/{dictType}`, `/admin/dicts`, `/admin/audit-logs`                                | 已登录 / 管理员                   | 部门与行业字典；审计日志检索（`SYS_ADMIN` 视图自动脱敏任何分数）。                                                                                                                                                                                                                                                                                                                                             |

### 3.2 有序阶段词表（`/api/v1/stages`）

| 方法  | 路径      | 权限        | 请求体 / 说明                                                                                                                           |
| :---- | :-------- | :---------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| `GET` | `/stages` | 已登录      | 返回按 `sortOrder ASC` 排列的全局有序阶段列表。                                                                                         |
| `PUT` | `/stages` | `BIZ_ADMIN` | 维护有序阶段名称、编码与递增强排序（不作跨阶段流转锁）；每个阶段可带 `projectStatusLabel`（该阶段评审通过后的项目状态，可空，≤20 字）。 |

### 3.3 评分模型与基线（`/api/v1/rubrics`、`/api/v1/rubric-baselines`）

> 本节为 2026-12-18 确定的基线设计（`DOC-02-ONTOLOGY-DESIGN` §9.2），已按 `DOC-08-IMPL-PLAN` 阶段 P6 实施（本节与 §3.6 的接口、评分模型页编辑与评审选用基线界面均已完成）。原 `POST /rubrics/{rubricId}/publish`、`/rubrics/compile-excel` 已删除。

| 方法     | 路径                                           | 权限               | 请求体 / 响应说明                                                                                                                                                                                                                                                                                    |
| :------- | :--------------------------------------------- | :----------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/rubrics`                                     | `BIZ_ADMIN` / 专家 | 分页查询评分模型（按名称过滤）。每个评分模型附初始基线摘要 `{ baselineId, revision, confirmed, confirmedAt?, updatedAt }`、`boundReview?: { reviewId, reviewCode, title }` 与评审基线列表 `[{ baselineId, reviewId, reviewCode, title, frozen, frozenAt? }]`（未冻结的即临时基线，界面标「临时」）。 |
| `GET`    | `/rubrics/{rubricId}`                          | `BIZ_ADMIN` / 专家 | 评分模型（编码、名称、绑定的评审）与初始基线的完整内容，格式同 `GET /rubric-baselines/{baselineId}`。                                                                                                                                                                                                |
| `GET`    | `/rubric-baselines/{baselineId}`               | `BIZ_ADMIN` / 专家 | 任一基线的完整内容：`{ baselineId, rubricId, kind: 'INITIAL' \| 'REVIEW', reviewId?, frozen, revision, schemaJson, sopMarkdown, sourceMetaJson, copiedFromBaselineId?, confirmation?: { confirmedBy, confirmedAt, confirmedRevision, current }, formulaErrors[] }`。                                 |
| `GET`    | `/rubric-baselines/selectable`                 | `BIZ_ADMIN`        | 评审可选用的基线：全部评分模型的初始基线（附是否已确认）与已冻结的评审基线（附评审编码、标题、种类；可按种类过滤，同种类优先）。不含临时基线。                                                                                                                                                       |
| `POST`   | `/rubrics`                                     | `BIZ_ADMIN`        | 手工新建评分模型 `{ name, schemaJson?, sopMarkdown? }`：建立评分模型与初始基线（未确认），编码由系统生成。                                                                                                                                                                                           |
| `POST`   | `/rubrics/import-excel`                        | `BIZ_ADMIN`        | 在评分模型页导入：`multipart/form-data`（`file`: `.xlsx`, `name?`）。**长任务**，流程与评审里的导入相同（§3.6），结果是一个新的评分模型与它的初始基线（未确认），不涉及评审。                                                                                                                        |
| `PUT`    | `/rubrics/{rubricId}/initial-baseline`         | `BIZ_ADMIN`        | 修改初始基线 `{ revision, schemaJson, sopMarkdown?, name? }`：`revision` 须等于当前修订号，否则 `409 VERSION_CONFLICT`；成功后修订号加一，确认失效。公式允许有错误，错误随响应返回。评分模型绑定在评审上时返回 `409 RUBRIC_BOUND_TO_REVIEW`。                                                        |
| `POST`   | `/rubrics/{rubricId}/initial-baseline/confirm` | `BIZ_ADMIN`        | 确认初始基线 `{ revision }`：`revision` 须等于当前修订号（确认的就是页面上看到的内容），否则 `409 VERSION_CONFLICT`；检查同评审确认（`422 RUBRIC_FORMULA_INVALID`）；记下确认人、时间与修订号。可以多次确认。绑定在评审上时返回 `409 RUBRIC_BOUND_TO_REVIEW`。                                       |
| `POST`   | `/rubrics/{rubricId}/copilot/chat`             | `BIZ_ADMIN`        | 对话调整初始基线，与评审里的对话调整相同（§3.6）：**长任务**，结果只作为建议，附发起时的 `baseRevision`；页面采纳时以 `baseRevision` 调用 `PUT /rubrics/{rubricId}/initial-baseline`，期间有人保存过即 `409 VERSION_CONFLICT`。绑定在评审上时返回 `409 RUBRIC_BOUND_TO_REVIEW`。                     |
| `POST`   | `/rubric-baselines/{baselineId}/simulate`      | `BIZ_ADMIN`        | 对任一基线运行 `simulateRubricVerdict`，返回试算验证结果；可传 `{ submissions?, objectiveValues? }` 样例，界面只用自动样例；有公式错误时不试算，返回 `formulaErrors[]`，`results` 为空。                                                                                                             |
| `DELETE` | `/rubrics/{rubricId}`                          | `BIZ_ADMIN`        | 删除没有任何评审基线、也未绑定评审的评分模型（连同初始基线），返回 `{ deleted: true, rubricId }`；有评审基线、正绑定评审，或初始基线仍被评审项规则、执行节点引用时返回 `409 RUBRIC_IN_USE`。界面在评分模型页提供。                                                                                   |

### 3.4 顶级骨架：项目与阶段活动（`/api/v1/projects`, `/api/v1/activities`）

| 方法    | 路径                               | 权限                              | 请求体 / 响应说明                                                                                                                                                                                                                                                  |
| :------ | :--------------------------------- | :-------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`   | `/projects`                        | 已登录                            | 按可见范围过滤分页列表，返回项目信息、当前阶段属性、所属批次名称（`batchName`）、项目状态 `progress { stageCode, label }`（由评审通过的阶段推出）及各活动汇总统计；可按 `progress`（阶段编码，或 `NONE` 表示未开始）、`keyword`、`industryCode`、`batchId` 过滤。  |
| `POST`  | `/projects`                        | `BIZ_ADMIN`                       | `{ projectCode, name, description?, deptCode, industryCode, ownerId, currentStageCode, visibilityScope, memberIds[] }`。                                                                                                                                           |
| `GET`   | `/projects/{projectId}`            | 项目可见权限                      | 返回项目详情、项目状态 `progress`、成员列表，以及按 `stageOrder` 有序分组的 **`activities[]`**（携带 `activityType`、`stageCode`、`materials[]`、`status`、`currentExecutionSummary`）。                                                                           |
| `PATCH` | `/projects/{projectId}`            | `BIZ_ADMIN` / 负责人              | 更新项目基础信息或手动调整 `currentStageCode`（不设强锁）。                                                                                                                                                                                                        |
| `PUT`   | `/projects/{projectId}/members`    | `BIZ_ADMIN` / 负责人              | 维护项目成员名单。                                                                                                                                                                                                                                                 |
| `POST`  | `/projects/{projectId}/activities` | `BIZ_ADMIN`                       | 在项目指定有序阶段下创建非评审类活动：`{ title, activityType: 'MONTHLY_AUDIT' \| 'CHECKPOINT', stageCode, sortOrder?, description?, dependsOnActivityId?, materials?: MaterialRef[] }`（`REVIEW` 评审项须经 `POST /reviews` 创建，此处传入 `REVIEW` 返回 `400`）。 |
| `GET`   | `/activities/{activityId}`         | `BIZ_ADMIN` / 项目成员 / 关联专家 | 返回活动详情、材料说明（含 `isOnline`）、再评约定，以及**完整分支链表 `executions[]`**（含 `parentExecutionId`, `depth`, `lifecycleStatus`, `outcome`, `isRevoked`, `revokeReason`；`SCORING` 期间隐藏未出分节点的分值）。                                         |
| `PATCH` | `/activities/{activityId}`         | `BIZ_ADMIN`                       | 更新活动标题、阶段归属、`materials[]`（含 `isOnline` 与 `onlineUrl`/`artifactId`）；`REVIEW` 评审项的评分模型与再评规则不在此修改（见 §3.6 评审接口与文末收口说明）。                                                                                              |

### 3.5 评审执行、专家分配、打分、汇总与分支链表撤回（`/api/v1/reviews`）

| 方法       | 路径                                            | 权限                              | 请求体 / 响应说明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| :--------- | :---------------------------------------------- | :-------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`      | `/activities/{activityId}/expert-candidates`    | `BIZ_ADMIN`                       | 更换专家时的候选人：满足回避规则的活跃专家及其进行中任务里尚未结束的项目数（`pendingCount`），按负荷、姓名排序。只用于更换专家，首次分派走 `/tasks/dispatch/preview`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `POST`     | `/activities/{activityId}/executions`           | `BIZ_ADMIN`                       | **筹备或发起一次评审执行节点（含首次发起、再评及撤回后再发起）**：<br>`{ baselineId?: string, rubricSnapshot?: HybridRubricSchemaDTO, sopSnapshot?: string, materialsSnapshot?: MaterialRef[], scoreCap?: number, startImmediately?: boolean }`。<br>专家集合不由请求指定，首次开评取自该评审中包含本项目的任务承办人（`assignMode = 'TASK'`），再评沿用前一节点（`'CARRY_OVER'`）；传 `expertUserIds` 返回 `400`，尚未分派时开评返回 `409 EXECUTION_NOT_READY`。<br>校验：当前无进行中节点；若主链末端存在节点，须为 `FAILED_RETRYABLE`（或当前无有效节点），在当前主链末端（`parentExecutionId = tail?.id ?? null`）新建节点。若 `startImmediately = true` 则直接冻结快照进入 `SCORING`。<br>新节点自动带出同一评审项上一个节点的客观数据（§2.3）；`startImmediately` 时若带出后客观数据仍未录完，返回 `422 OBJECTIVE_DATA_INCOMPLETE`，不创建节点；同样先校验评审已确认评分模型（`422 RUBRIC_NOT_CONFIRMED`）。评审的首次开评同时冻结本评审的评审基线（之后可被其他评审选用），并解除绑定在本评审上的评分模型。 |
| `PATCH`    | `/executions/{execId}`                          | `BIZ_ADMIN`                       | 当执行节点处于 `PREPARING` 时调整 `{ baselineId?, rubricSnapshot?, sopSnapshot?, materialsSnapshot?, scoreCap? }`；专家集合随任务变化，开评时按任务重新同步，`expertUserIds` 返回 `400`。 更换评分模型时按新快照重算已录入的客观数据，清除不再适用的项，响应附 `clearedObjectiveItemIds`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `POST`     | `/executions/{execId}/start`                    | `BIZ_ADMIN`                       | 校验模型已就绪（评审已确认评分模型且确认后未再修改或改选，公式没有错误，否则 `422 RUBRIC_NOT_CONFIRMED`；评审项先锁评审再锁评审项与节点）、有效专家 $\ge 1$ 且客观数据已全部录完（否则 `422 OBJECTIVE_DATA_INCOMPLETE`），冻结 `rubricSnapshotJson`、`materialsSnapshotJson` 与客观数据，状态进入 `SCORING` 并通知专家。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `GET`      | `/executions/{execId}`                          | `BIZ_ADMIN` / 本次专家 / 项目成员 | 返回执行详情、冻结的材料说明与评分表结构（`SCORING` 期间不返回任何他人分数）；附 `objectiveProgress: { total, entered }`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `GET`      | `/executions/{execId}/submissions/me`           | 本次专家                          | 返回评分表结构与细则、本人已提交的 `ExpertScoreDTO`（未提交为空），以及只读的客观数据与算出结果（字段 `objectiveItems: ObjectiveEntryItemDTO[]`，开评时已冻结）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `POST`     | `/executions/{execId}/submissions/me/submit`    | 本次专家                          | `ExpertScoreDTO`，确定性校验全部主观项（计分、通过、意见）必填后整份写入；出分前可重新提交覆盖本人上次的评分，出分后 `409 INVALID_STATE_TRANSITION`。不设草稿接口与退回接口。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `GET`      | `/executions/{execId}/progress`                 | `BIZ_ADMIN`                       | 仅返回每位专家的 `submitted`、`submittedAt` 与分配状态（严禁返回分数）；已提交的专家不能更换。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `POST`     | `/executions/{execId}/experts/{userId}/replace` | `BIZ_ADMIN`                       | 更换尚未提交的专家 `{ newUserId, reason }`（回避校验按三条规则，并把该项目移到新专家的任务）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `POST`     | `/executions/{execId}/complete`                 | `BIZ_ADMIN`                       | `{ summaryComment?: string }`：全部有效专家提交后（否则 `409 NOT_ALL_SUBMITTED`；客观数据在开评前已录齐，缺失时仍按 `422 OBJECTIVE_DATA_INCOMPLETE` 兜底），调用 `evaluateExecutionVerdict` 生成 `OverallScoreDTO` 并一次写入，置 `lifecycleStatus = 'COMPLETED'`、`outcome ∈ {'PASSED', 'FAILED_RETRYABLE', 'FAILED_FINAL'}`，并重算活动投影状态。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `POST`     | `/executions/{execId}/revoke`                   | `BIZ_ADMIN`                       | **分支链表撤回**：`{ reason: string }`。<br>• 若节点为 `COMPLETED`：强制校验为当前主链末端节点（否则 `409 NOT_LEAF_EXECUTION`），置 `isRevoked = true`（`lifecycleStatus` 与 `outcome` 不变）；<br>• 若节点处于 `PREPARING / SCORING`（异常收口）：置 `lifecycleStatus = 'COMPLETED'`、`outcome = 'FAILED_RETRYABLE'`（仅作 `COMPLETED` 非空占位，因 `isRevoked = true` 不进入有效主链且即使 `allowRetry = false` 亦允许重新发起）、`isRevoked = true`、`submittedExpertCount = 0`、`overallScoreJson = { abortedBeforeCompletion: true }`。<br>重算活动投影状态（解锁主链回退至父节点），写只追加审计日志。                                                                                                                                                                                                                                                                                                                                                                                                       |
| `GET`      | `/executions/{execId}/result`                   | `BIZ_ADMIN` / 项目成员            | `SCORING` 期返回 `403`；完成后（含已撤回记录可只读审计查看）返回打分记录表：`OverallScoreDTO` 与各专家的 `ExpertScoreDTO`（每个评估项一行，专家 1~n 与总体并列），及全部评审意见汇编；若为打分中异常收口记录（`overallScore.abortedBeforeCompletion === true`），直接返回中止标记与 `revokeReason` 而不读取缺失打分。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `GET`      | `/executions/{execId}/export`                   | `BIZ_ADMIN` / 项目成员            | 导出 `.xlsx` 评审汇总结果表（适配异构分项列、结论与多专家意见）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `GET`      | `/executions/{execId}/objective`                | `BIZ_ADMIN` / 本次专家            | 返回 `ObjectiveEntryViewDTO`。业务管理员随时可看；本次专家只在开评后可看（只读），筹备期返回 `403`；其他人 `404`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `PUT`      | `/executions/{execId}/objective`                | `BIZ_ADMIN`                       | `ObjectiveValuesDTO`，按评估项整条覆盖保存（录入页逐行自动保存）；仅 `PREPARING` 且未撤回的节点可写，否则 `409 INVALID_STATE_TRANSITION`；保存时按当前快照公式算出结果一并存下；校验规则见 §2.3，失败 `400 VALIDATION_ERROR` 并指出评估项；返回保存后的 `ObjectiveEntryViewDTO`；审计日志记录操作人与评估项，不记数值。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `GET/POST` | `/notifications`, `/notifications/{id}/read`    | 本人                              | 站内待办与未读提醒。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

### 3.6 项目批次、评审种类、跨项目评审、任务分派与结果看板

| 方法           | 路径                                      | 权限                   | 请求体 / 响应说明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| :------------- | :---------------------------------------- | :--------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET/POST`     | `/batches`                                | 已登录 / `BIZ_ADMIN`   | 项目批次列表（返回 `projectCount`）与新建 `{ batchCode, name, description?, sortOrder? }`，编码重复 `400`。批次不设停用。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `PATCH/DELETE` | `/batches/{batchId}`                      | `BIZ_ADMIN`            | 修改批次名称、说明、排序（编码不可改）；删除只允许没有项目的批次，否则 `409`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `PUT`          | `/projects/batch`                         | `BIZ_ADMIN`            | 批量设置项目批次 `{ projectIds[], batchId \| null }`，`null` 表示移出批次。单个项目也可通过 `POST /projects` 与 `PATCH /projects/{projectId}` 设置（仅 `BIZ_ADMIN` 可调整）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `GET/PUT`      | `/review-kinds`                           | 已登录 / `BIZ_ADMIN`   | 评审种类词表：`[{ kindCode, name, stageCode, allowLateJoin, sortOrder, isActive }]`（种类只用于分类，不带默认评分模型与再评规则），整表保存，可新增、修改、停用（提交中缺少的种类置为停用）；`GET` 默认只含启用的种类，`?includeInactive=true` 含全部。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `GET`          | `/reviews`                                | `BIZ_ADMIN`            | 评审列表，可按 `stageCode`、`kindCode`、`batchId`、`status` 过滤，返回各评审的评审项数量与结果分布。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `POST`         | `/reviews`                                | `BIZ_ADMIN`            | `{ title, kindCode, derivedFromReviewId?, baselineId?, materials?, projectIds: string[] }`（不设录入人；不接受 `retryPolicy`，再评规则取自评分模型）。评分模型：`derivedFromReviewId` 为派生来源评审，复制它已冻结的评审基线，只带评分模型；或传 `baselineId` 选某个评分模型的初始基线或某个已冻结的评审基线；两者都传 `400`；派生来源尚未开评，或 `baselineId` 是临时基线，返回 `422 RUBRIC_NOT_COMPLETED`。所选内容复制为本评审的临时基线（未确认，记下复制来源）。都不传时评审暂无评分模型，须在评审里选用或导入后才能确认（界面要求明确选择“派生 / 选基线 / 稍后导入”，不设默认）。编码自动生成为 `RV-年份-序号`；阶段取自种类；为每个项目生成评审项（`activity.review_id`）。                                                                                                                                                                                                                                  |
| `GET`          | `/reviews/{reviewId}`                     | `BIZ_ADMIN`            | 评审详情、评审项列表（项目、状态、当前执行摘要、`assignees` 承办专家、`needsDispatch`）与 `dispatch: { params, taskCount, needsDispatchCount }`（`params` 为上次确认分派的参数），以及评审基线摘要 `rubricMeta: { baselineId, rubricId, code, name, revision, frozen, confirmed } \| null` 与派生来源 `derivedFrom`。`POST /reviews` 与 `PATCH /reviews/{reviewId}` 的响应同此格式。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `PATCH`        | `/reviews/{reviewId}`                     | `BIZ_ADMIN`            | 修改标题、通用材料说明（标题同步到仍沿用原标题的评审项）；改选评分模型 `baselineId`（含再评规则，可选范围同 `POST /reviews`）仅在所有评审项尚未开评时可改：用所选内容覆盖本评审的临时基线，修订号加一，确认清除，同步各筹备中节点的快照并重算客观数据（见 §2.3）；原先绑定在本评审上的评分模型解除绑定、保留。传的正是当前基线的复制来源时不改选、不动修订号；评审已有基线时传 `baselineId: null` 返回 `400`（评分模型不能取消，只能改选）。不接受 `retryPolicy`；开评后改选返回 `409 REVIEW_RUBRIC_LOCKED`。                                                                                                                                                                                                                                                                                                                                                                                                       |
| `GET`          | `/reviews/{reviewId}/rubric`              | `BIZ_ADMIN`            | 返回本评审的评审基线：评分模型编码与名称、`schemaJson`、`sopMarkdown`、`revision`、`frozen`（评审已开评；未冻结即临时基线）、复制来源、确认 `{ confirmedBy, confirmedAt, confirmedRevision, current }`、各公式的检查结果，以及 `boundRubricId?`（本评审导入、尚绑定在本评审上的评分模型）。所有业务管理员可读，不设修改锁。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `PUT`          | `/reviews/{reviewId}/rubric`              | `BIZ_ADMIN`            | 修改本评审的临时基线 `{ revision, schemaJson, sopMarkdown? }`：`revision` 须等于当前修订号，否则 `409 VERSION_CONFLICT`（须重新载入）；再评规则随 `schemaJson.defaultRetryPolicy` 一起修改，并同步到本评审各评审项。公式允许有错误，错误随响应返回。修改后在同一事务内同步本评审的筹备中执行节点（快照与客观录入，见 §2.3），修订号加一，本评审的确认失效。响应附 `{ baselineId, revision, syncedExecutionCount, clearedObjectiveItemIds: [{ executionId, itemIds }], formulaErrors[] }`。评审已开评返回 `409 REVIEW_RUBRIC_LOCKED`。                                                                                                                                                                                                                                                                                                                                                                               |
| `POST`         | `/reviews/{reviewId}/rubric/import-excel` | `BIZ_ADMIN`            | `multipart/form-data`（`file`: `.xlsx`, `name?`）。**长任务**：检查评审可改与文件类型（不对按普通错误返回，如 `400`）后立即返回 `{ job }`（执行中），并记下本评审临时基线发起时的修订号（还没有评分模型时记为空）。之后在服务端解析 Excel，调用 `RUBRIC_COPILOT` 编译（客观项先选公式模型再写公式），无可用模型时降级为确定性解析；新建评分模型与它的初始基线。若本评审基线的修订号与发起时相同，在同一事务内把内容复制为本评审的临时基线（改选，确认清除），新评分模型绑定在本评审上，原先绑定的评分模型解除绑定；若期间有人保存过，或评审已在期间开评（基线已冻结），不替换本评审的基线，结果标 `applied: false`，提示可改为选用新的评分模型。结果 `{ rubricId, baselineId, applied, aiInferences[], warnings[], degraded, traceRecordId, formulaErrors[] }` 写入任务，经 `GET /jobs/{jobId}` 取回；断线不影响导入。同一评审已有导入在执行返回 `409 JOB_IN_PROGRESS`；评审已开评返回 `409 REVIEW_RUBRIC_LOCKED`。 |
| `POST`         | `/reviews/{reviewId}/rubric/copilot/chat` | `BIZ_ADMIN`            | 对话调整本评审的临时基线（最近 6 轮消息，原子工具增删改评估项、计分方式、公式与判定条件，支持单步撤销）。**长任务**：权限与指令检查通过后立即返回 `{ job }`（执行中），进度与结果经 `GET /jobs/{jobId}` 轮询。结果 `{ status, assistantMessage, schemaJson, sopMarkdown, formulaErrors[], preSnapshot, appliedTools[], errors[], traceRecordId, baseRevision }` 只作为建议存在任务里，不改基线；页面采纳后以 `baseRevision` 经 `PUT /reviews/{reviewId}/rubric` 保存，期间有人保存过即 `409 VERSION_CONFLICT`。同一评审已有 AI 调整在执行返回 `409 JOB_IN_PROGRESS`；评审已开评返回 `409 REVIEW_RUBRIC_LOCKED`。                                                                                                                                                                                                                                                                                                    |
| `POST`         | `/reviews/{reviewId}/rubric/confirm`      | `BIZ_ADMIN`            | 确认本评审的临时基线 `{ revision }`：`revision` 须等于当前修订号，否则 `409 VERSION_CONFLICT`；任一公式有错误，或用自动样例（应完成 1~100、完成率 0%~200% 的几组个数）逐项求值时出现除以零、结果类型不对、计分结果超出 0~满分，返回 `422 RUBRIC_FORMULA_INVALID` 并指出评估项与样例；成功后记下确认人、时间与修订号，可以多次确认。有评分模型绑定在本评审上时，同一事务内把确认的内容同步到它的初始基线并记为已确认。逐项打勾只在页面上，不提交。                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `POST`         | `/reviews/{reviewId}/rubric/lock`         | `BIZ_ADMIN`            | 已删除：评分模型不设修改锁，改为保存时的修订号检查（评审层面的锁另行设计）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `DELETE`       | `/reviews/{reviewId}/rubric/lock`         | `BIZ_ADMIN`            | 已删除，同上。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `PUT`          | `/reviews/{reviewId}/projects`            | `BIZ_ADMIN`            | `{ projectIds: string[] }`：加入项目生成评审项；评审开评后仅 `allowLateJoin` 的评审种类可加入。新加入的项目标为待分派，由管理员按上次参数生成预案并确认（不自动改动任务）；移出项目仅限尚未开评的评审项，否则 `409`，移出的项目同时从任务中摘除。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `POST`         | `/reviews/{reviewId}/discard`             | `BIZ_ADMIN`            | `{ reason: string }` 废弃尚未开评的评审，即删除（`status = PLANNING`，否则 `409 INVALID_STATE_TRANSITION`）：删除评审、评审项、筹备中的执行节点、专家分派、客观录入与任务，以及评审的临时基线；绑定在本评审上的评分模型解除绑定、保留；写审计 `REVIEW_DISCARDED`（编码、标题、评审项数、原因）。不可恢复；响应 `204`，之后 `GET /reviews/{reviewId}` 返回 `404`。执行节点的撤回仍用 `/executions/{id}/revoke`，保留快照。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `POST`         | `/reviews/{reviewId}/close`               | `BIZ_ADMIN`            | 全部评审项进入终态后关闭评审，否则 `409`；评审不设重新开放：关闭后其评审项不能再新建、修改或启动执行；唯一例外是撤回（废止）某评审项的结果，该项回到未结束状态，评审随之回到进行中，该项继续评审。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `POST`         | `/tasks/dispatch/preview`                 | `BIZ_ADMIN`            | `{ taskType?, sourceRef, projectIds?, candidateUserIds?, params }` $\rightarrow$ `DispatchPlanDTO` 加名册 `candidates`、`projects`（只计算，不写库）。范围为尚未开评的项目；已锁定任务保持不动，其项目数与范围外项目一并计入每位专家的上限，排满不再分派。评审任务 `params = { expertsPerProject, maxProjectsPerExpert? }`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `POST`         | `/tasks/dispatch/confirm`                 | `BIZ_ADMIN`            | `{ plan }`（可为人工调整后的预案）：重新校验回避，命中则 `409 AVOIDANCE_CONFLICT` 并返回冲突明细；每个项目的人数或每人上限（计入锁定任务）超出时 `400 VALIDATION_ERROR`，`data.details` 为 `{ overloaded, overstaffed }`；通过则未锁定任务去掉范围内项目（变空则取消），新项目并入同一承办人的未锁定任务，保存本次参数，并站内通知承办人。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `GET`          | `/tasks`                                  | `BIZ_ADMIN` / 本人     | 任务列表，可按 `taskType`、`status`（逗号分隔）、`sourceType`/`sourceId`、`assigneeId`、`mine` 过滤；普通用户只返回自己承办的任务。每项含 `locked`、承办人、来源评审、各项目状态与 `finishedCount`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `GET/PATCH`    | `/tasks/{taskId}`                         | 承办人 / `BIZ_ADMIN`   | 任务详情（承办人、项目、类型投影状态）；`PATCH` 由 `BIZ_ADMIN` 修改标题或取消任务，已锁定任务不能取消（`409 TASK_LOCKED`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `PUT`          | `/tasks/{taskId}/projects`                | `BIZ_ADMIN`            | 调整任务内的项目，逐个校验回避，评审记有分派参数时同样校验人数与每人上限；任务内任一评审项已开评时 `409 TASK_LOCKED`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `GET`          | `/dashboard/overview`                     | `BIZ_ADMIN`            | 整体视图，可按 `batchId`、`stageCode`、`reviewId` 过滤（条件为“与”，编号格式不对返回 `400`，不存在的批次、阶段或评审返回 `404`）：`totals` 与 `byBatch`、`byStage`、`byReview` 分组，每组含结果分布、再评次数、进行中评审的提交进度（只含人数）；指定 `reviewId` 时 `items` 给出各评审项进度。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `GET`          | `/dashboard/projects/{projectId}`         | `BIZ_ADMIN` / 项目成员 | 单项目视图：各研发阶段评审结果时间线（每个评审项的各轮次），意见按轮次汇总；每轮 `details` 为本轮已提交专家的明细（总分与总体意见，按提交先后编号、不署名），打分中的轮次另给 `progress`（有效专家人数与已提交人数），未提交的看不到；本轮分配的专家（同组）查看时该轮 `details`、`opinions` 为空，只有 `progress`；已废止的轮次只给状态与原因。系统管理员 `403`，非成员 `404`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `GET`          | `/dashboard/analyses`                     | `BIZ_ADMIN`            | 某范围的 AI 分析：`?scope=OVERVIEW`（可加 `batchId`、`stageCode`、`reviewId`，校验同整体视图）或 `?scope=PROJECT&projectId=`。返回 `{ scope, scopeLabel, scopeKey, modelAvailable, latest, stale, history[] }`：`scopeKey` 为范围键（如 `PROJECT:<编号>`、`OVERVIEW:<批次>:<阶段>:<评审>`，未筛选的位置为 `-`），页面用它找回本范围的分析任务；`latest` 为最近一次分析，`stale` 为底层数据是否在其后变动（无分析时为 `null`），`history` 为最近 10 次（时间与模型）。                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `GET`          | `/dashboard/analyses/{analysisId}`        | `BIZ_ADMIN`            | 读取一次保存的分析：`{ id, scopeType, scope, scopeLabel, output: { summary, findings[], watchItems[] }, modelName, toolsUsed[], createdAt }`，要点为 `{ title, detail, refs[] }`，`refs` 为项目或评审编号。不存在 `404`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `POST`         | `/dashboard/analyses`                     | `BIZ_ADMIN`            | 生成分析 `{ scope: { type: 'OVERVIEW', batchId?, stageCode?, reviewId? } \| { type: 'PROJECT', projectId } }`。编号格式不对 `400`，范围不存在 `404`，没有启用的模型 `409 MODEL_GATEWAY_ERROR`（这些检查按普通接口返回）。**长任务**：检查通过后立即返回 `{ job }`（执行中，任务对象为范围键），之后在服务端生成；成功时任务结果为已保存的分析（同 `GET /dashboard/analyses/{analysisId}`），模型未给出合格结果时任务失败、本次不保存。同一范围已有分析在生成返回 `409 JOB_IN_PROGRESS`。（2026-12-18 起，原为 SSE 流式返回。）                                                                                                                                                                                                                                                                                                                                                                                      |
| `GET`          | `/jobs/latest`                            | 已登录                 | 找回自己最近一次长任务：`?kind=<种类>&targetId=<对象>`（对象为评审编号、`RUBRIC:<评分模型编号>`、`RUBRIC_NEW:<用户编号>`、看板范围键或 `DATABASE`），返回 `{ job }`，没有为 `null`；只看自己发起的。页面重新打开时用它接回：执行中的继续轮询，结束不久且没看过的补一次结果或失败原因。`kind` 不在清单或缺 `targetId` 返回 `400`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `GET`          | `/jobs/{jobId}`                           | 发起人                 | 查询长任务：`{ id, kind: 'RUBRIC_COPILOT' \| 'RUBRIC_EXCEL_IMPORT' \| 'DASHBOARD_ANALYSIS' \| 'SYSTEM_BACKUP', status: 'RUNNING' \| 'SUCCEEDED' \| 'FAILED', progress: { stage, detail? } \| null, result, errorMessage, traceId, createdAt, finishedAt }`。只有发起人能查，别人的任务与不存在、编号格式不对的一样返回 `404 NOT_FOUND`。任务在 API 进程内执行，约每 20 秒刷新心跳；心跳超过 90 秒未刷新（如服务重启）的任务在下次查询或发起时标为 `FAILED`（`errorMessage` 说明已中断，需重新发起）。页面约每 1.5 秒轮询，网络中断时继续重试。已结束的任务保留 7 天，之后在发起新任务时删除。                                                                                                                                                                                                                                                                                                                       |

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
> 再评沿用：对已有执行记录的评审项发起再评时，`POST /activities/{activityId}/executions` 与 `PATCH /executions/{execId}` 不接受 `baselineId`、`rubricSnapshot`、`expertUserIds`，评分模型快照与专家集合沿用前一执行节点。
>
> 旧入口收口：`POST /projects/{projectId}/activities` 只建 `MONTHLY_AUDIT` 与 `CHECKPOINT`，`REVIEW` 或缺省类型返回 `400`（评审项经 `/reviews` 创建）；`PATCH /activities/{activityId}` 不再修改评审项的评分模型与再评约定，也不能改阶段（`409`，在 `/reviews/{reviewId}` 修改）；评审项的执行不能另选评分模型或传快照（`409`）；评审项未传材料快照时，执行快照为评审通用材料加该项目材料。首次开评的专家集合取自任务，`expertUserIds` 一律不接受（`400`）；`expert-suggestions` 已删除，`expert-candidates` 只留给更换专家。任务状态由项目投影：所含项目全部进入终态为 `DONE`，否则 `OPEN`（撤回结果后回到 `OPEN`）；任务内任一评审项开评即锁定，锁定任务不随重新分派调整。更换专家时该项目从原专家的任务移到新专家的任务。

## 修订记录

本文正文只描述系统现状，不再标注版本。以下是原文头部的版本说明，保留作为设计演进的索引（其中说的「标注」指旧版正文里的版本字样）；逐次改动见 `DOC-06-IMPL-PLAN` 与 git 记录。

- **2026-12-25（重新编号）**：本文由 DOC-03 改为 DOC-05；原 `DOC-00` 拆为业务模型 `DOC-01-BUSINESS-MODEL` 与本体设计 `DOC-02-ONTOLOGY-DESIGN`，本文的上游依据与引用随之改指，其他文档的编号同步顺延。
- **原文档版本说明**：v7.4（在 v6 上把共享评分契约升级为评分模型 3.0，并新增客观数据录入接口；v7.2 客观数据改为开评前录入应完成/已完成个数，去掉评审录入人；v7.3 评分模型只有内容、版本号与是否完成，修改、确认移到评审接口；v7.4 评审派生、再评规则归入评分模型、评审评分模型修改锁、废弃评审、确认时跑自动样例，去掉修订号）
- **原实现状态说明**：标注「v6」的内容为 2026-12-13 业务对齐后的设计，已在 v6 第 1~6 步（P4.1~P4.6）全部实现。标注「v7」的内容为 2026-12-15 确认的设计：P5.1（§2 评分契约 3.0、主观评分全链路、出分写入总体评分、`OBJECTIVE_DATA_INCOMPLETE`）已实现；2026-12-16 修订的 v7.2 客观数据部分（§2.1 客观计分方式、§2.3、§3.5 客观数据接口与开评校验）已在 P5.2 实现；2026-12-16 v7.3 修订的评分模型版本与评审内修改、确认（§2.4 公式模型与 `checkFormula`、§3.3 评分模型接口、§3.6 评审的评分模型接口、开评校验 `RUBRIC_NOT_CONFIRMED`）与 AI 编译已在 P5.3 实现。标注「v7.4」的内容（错误码 `RUBRIC_EDIT_LOCK_REQUIRED`、§2.1 再评规则、§3.3、§3.6 的评审种类、新建与修改评审、评审的评分模型接口与修改锁、废弃评审）已在 P5.4 实现。实施步骤见 `DOC-06` 阶段 P5。
- **2026-12-19（后）**：全仓审查补充 `429 RATE_LIMITED` 与登录限流说明，修正评分模型只读接口权限列（`BIZ_ADMIN` / 专家）、`POST /projects/{projectId}/activities` 请求体与 `GET /reviews/{reviewId}` 表格转义，补充 `GET /jobs/latest` 的评分模型目标键。
- **2026-12-19**：§3.3 注明评分模型页的编辑界面已实施。
- **2026-12-18**：评分模型改为基线：§3.3 改为评分模型与基线接口（评分模型页可新建、导入、修改、确认、删除），§3.6 评审的评分模型接口改用修订号检查，删除修改锁接口；错误码 `RUBRIC_EDIT_LOCK_REQUIRED` 改为 `RUBRIC_BOUND_TO_REVIEW`，`RUBRIC_NOT_COMPLETED`、`RUBRIC_IN_USE`、`VERSION_CONFLICT` 等随之改写。实施见 `DOC-06-IMPL-PLAN` 阶段 P6。
