# foliover — 领域本体与系统业务模型（Ontology）

> **文档编号**：DOC-00-ONTOLOGY
>
> **文档版本**：v5.2-only-review（“项目 — 有序阶段脉络 — 活动”极简骨架版）
>
> **下游承接**：业务需求 `DOC-01-PRD` $\cdot$ 系统架构 `DOC-02-ARCH` $\cdot$ 接口契约 `DOC-03-API` $\cdot$ 数据持久化 `DOC-04-DB` $\cdot$ 智能体与规则编译 `DOC-05-AI-HARNESS` $\cdot$ 实施排期 `DOC-06-IMPL-PLAN`
>
> **文档定位**：本文档定义 `foliover`（及 `only-review` 原型分支）的**核心业务视角与领域本体（Single Source of Truth）**。系统以**项目为工作单元、有序阶段流程为脉络、活动（任务）为承载细节的插件化执行体**，保持整体骨架极简正交。

---

## 1. 业务视角与极简骨架定理

### 1.1 整体骨架：三层正交抽象（工作单元 — 流程脉络 — 活动）

系统不把特定业务（如专家打分、轮次、月报审查）的内部步骤泄漏到顶层骨架中，而是统一收敛为极简的三元骨架：

1. **项目（`Project` — 工作单元）**：一切业务活动与内容归属的顶层工作单元，承载项目元信息与利益冲突域（行业、部门）。
2. **流程脉络（`Stage` — 有序阶段坐标）**：研发管理具有天然的有序阶段（如立项 $\rightarrow$ 架构设计 $\rightarrow$ 研发实施 $\rightarrow$ 初验 $\rightarrow$ 终验）。`Stage` 提供全局有序的坐标序列（`sortOrder`），用于组织项目的时间脉络、分组展现活动并标注项目当前所处阶段。
3. **活动 / 任务（`Activity` — 细节封装体）**：挂接在项目的流程脉络上，代表一项具体业务工作。**一切领域细节都封装在活动内部**，通过 `activityType` 实现多态扩展：
   * 例如 **研发进度月报审查活动（`MONTHLY_AUDIT`）**：内部封装“收集月报 $\rightarrow$ 量化评估 $\rightarrow$ 整理通报”等细节；
   * 例如 **项目评审活动（`REVIEW`）**：内部封装“评分模型创建与修改 $\rightarrow$ 专家选定与分配 $\rightarrow$ 专家评审 $\rightarrow$ 汇总判定”等细节；
   * 例如 **常规确认/检查活动（`CHECKPOINT`）**：内部封装里程碑确认或检查清单。

### 1.2 “基于顺序与活动，而不锁死僵化顺序”

旧版设计（`main` v4.0）的问题在于把“顺序”做成了全局死锁（`ProjectNode` 强串行状态机：上一步不点确认，下一步就完全不能动）。本本体确立更符合真实研发管理的原则：

* **有序性用于引导与组织，而非机械强锁**：`Stage` 与同一阶段内的 `Activity` 都有明确的 `sortOrder`（顺序属性），体现工作推进的自然顺序；
* **依赖按需声明、而非默认锁死**：跨活动默认采用**有序引导（Advisory Order）**，仅在确有前置依赖时通过显式可选属性（如 `dependsOn` / `isBlocking`）约束先后；诸如月报审查等周期性活动与评审活动可并存推进，互不阻塞；
* **评审原型聚焦范围（`only-review`）**：本分支在保持“项目 $\rightarrow$ 有序阶段脉络 $\rightarrow$ 活动”通用骨架的前提下，**只实现 `REVIEW` 类活动与配套的项目/阶段/人员基础支撑**，其余活动类型仅在本体与扩展接口上预留位置，不提前堆砌代码。

---

## 2. 骨架本体对象（Top-Level Skeleton）

### 2.1 `Project`（工作单元）

* **职责**：项目主数据与成员/可见性边界。
* **核心属性**：`id`, `projectCode`, `name`, `description?`, `deptCode`, `industryCode`（冲突域）, `ownerId`, `currentStageCode`（当前所处阶段坐标）, `status`（`ACTIVE` / `COMPLETED` / `ARCHIVED`）, `visibilityScope`（`PUBLIC_INTERNAL` / `DEPT_ONLY` / `RESTRICTED`）。

### 2.2 `StageDefinition`（有序阶段词表）

* **职责**：定义项目流程脉络的标准阶段及其严格顺序。
* **核心属性**：`stageCode`（唯一编码）, `name`（阶段名称）, `sortOrder`（**严格递增顺序号**）, `isActive`。
* **语义说明**：用于为 `Project` 标注进度位置、为 `Activity` 提供有序分组坐标；阶段准入校验源自研发管理活动本身，骨架不强制要求“前置阶段必须存在并通过某评审”。

### 2.3 `Activity`（统一活动 / 任务槽位）

* **职责**：流程脉络上的工作项载体，骨架层只关心它的坐标、顺序、生命周期与结果状态，具体执行细节下沉至各类型活动的领域载荷（Payload）。
* **通用属性**：
  * `id`, `projectId`（所属项目）
  * `stageCode`, `stageName`, `stageOrder`（挂载的有序阶段坐标，可为空或标记为跨阶段持续活动）
  * `activityType`：`REVIEW` | `MONTHLY_AUDIT` *(预留)* | `CHECKPOINT` *(预留)*
  * `title`（活动名称，如“立项评审”“架构技术评审”“研发月报审查”）, `description?`
  * `sortOrder`（同阶段下的建议顺序）
  * `dependsOnActivityId?`（可选显式前置活动引用，默认空、不强锁）
  * **`materials`**（`MaterialRef[]` — 通用材料说明属性，见 2.4）
  * `status`（骨架统一抽象态）：`PENDING`（待开展/筹备中） $\rightarrow$ `IN_PROGRESS`（进行中） $\rightarrow$ `PASSED`（完成/通过） | `FAILED_RETRYABLE`（未通过可再评） | `FAILED_FINAL`（未通过且终止） | `CLOSED`（已关闭）

### 2.4 `MaterialRef`（材料说明与在线扩展属性）

作为活动上下文的通用证据描述结构（当前聚焦 `REVIEW` 活动，亦可用于其他活动），**不阻塞活动启动**：

```typescript
export interface MaterialRef {
  id: string;
  title: string;          // 材料标题（如 "V2.1 立项可行性报告"）
  description?: string;   // 材料说明 / 版本与获取方式备注
  versionTag?: string;    // 受评版本标记
  isOnline: boolean;      // 核心属性：false=仅材料说明；true=可映射到实际线上材料并支持预览
  onlineUrl?: string;     // isOnline=true 时的在线链接（可选）
  artifactId?: string;    // isOnline=true 时预留映射至线上文件存储 ID
  previewUrl?: string;    // isOnline=true 时预留映射至在线预览地址
  mimeType?: string;      // 预留线上文件格式
}
```

---

## 3. `REVIEW` 活动内部细节模型（`only-review` 核心实现域）

当 `Activity.activityType === 'REVIEW'` 时，评审全部业务细节内聚在评审活动内部，对外仅向骨架反馈最终结论。

### 3.1 评审活动的内部组成要素（无死板顺序）

一个评审活动在进入正式“专家评审”前，需要完成两项准备动作——**二者无强制先后顺序，可并行/交替筹备，只在“发起专家评审”时共同满足就绪条件**：

1. **评分模型创建与修改（`Rubric`）**：
   * 可直接选用已有评分模型，或**从 Excel 上传由 AI 同步分析编译**出结构化评分模型草稿，再由人工在线校准修改并**生成动态评分表**。
2. **专家选定与分配（`ExpertAssignment`）**：
   * 从专家库手动挑选或按待评负荷推荐（支持行业回避 `expert.industryCode !== project.industryCode`）；确认本评审的参与专家集合。

### 3.2 异构评分模型与“AI 编译 — 确定性执行”

真实评审表的评价逻辑并非统一二维加减，而是混合评分、判断通过与数值比较。因此引入两阶段模型：

1. **编译期（AI + 人工校准）**：
   * 针对上传的 Excel，由 AI 识别表格结构与条件描述，编译为 **`HybridRubricSchema`**，涵盖 4 类测量项与多专家聚合策略（由 AI 自动推断，人工可微调）：
     * **`SCORE`（数值打分）**：按步长打分；多专家默认取算术平均（`MEAN`）或按权重聚合。
     * **`PASS_FAIL`（判断通过）**：通过 / 不通过（含一票否决标记 `isVeto`）；多专家聚合支持 **全票通过（`UNANIMOUS_PASS`）** 或 **多数通过（`MAJORITY_PASS`）**。
     * **`THRESHOLD`（比例/数值比较）**：填报实测数值或比例（如覆盖率 $\ge 80\%$、可用率 $\ge 99.9\%$）；支持 **先均值再比阈值（`AVG_THEN_COMPARE`）**、**全票达标** 或 **多数达标**。
     * **`TEXT`（定性意见）**：撰写文字评语，汇总时全量归集展示。
   * **总体判定逻辑**：支持纯数值达标、纯门禁/比较达标，或“门禁一票否决 + 数值总分达标”混合判定；确认后立即生成对应的前端动态评分表。
2. **执行期（100% 确定性计算）**：
   * 专家打分校验、单人填报提交与多人结果汇总判定完全由确定性规则引擎执行，确保结论可重复、可审计。

### 3.3 评审结果、再评约定与分支链表模型（`ReviewExecution`）

在旧设计中，每次评审都强制套一层显式 `Round 1 / Round 2` 重型概念；在本本体中：

* **轮次不是必选概念**：若评审一次通过，业务上就是“发起评审 $\rightarrow$ 专家打分写意见 $\rightarrow$ 汇总通过”，用户无需感知“第 1 轮”概念。
* **以“再评约定（Retry Policy）”替代强制轮次**：创建评审活动时仅需约定未通过时是否允许再评：
  * `allowRetry`：`false` 为一锤定音；`true` 表示未通过时允许发起**一次新的评审**（可设最大有效次数 `maxAttempts` 或不限次数）；
  * 若允许再评，可选设定再评策略约束（如再评满分封顶 `retryScoreCaps` 或沿用原阈值）。
* **单次评审执行节点的三维正交属性（`ReviewExecution`）**：
  每次评审执行严格区分三个正交状态，互不混用：
  1. **活动完成态（`lifecycleStatus`）**：`PREPARING` $\rightarrow$ `SCORING` $\rightarrow$ **`COMPLETED`**。**任何评审节点只要结束，作为业务活动本身永远保持 `COMPLETED`（已完成）**，撤回操作不改变其已完成事实。
  2. **评审结果态（`outcome`，仅在 `COMPLETED` 后确定，共 3 种）**：
     * **`PASSED`**：通过；
     * **`FAILED_RETRYABLE`**：未通过可再评；
     * **`FAILED_FINAL`**：未通过不可再评（未允许再评或已达有效次数上限）。
  3. **撤回效力标记（`isRevoked`）**：默认 `false`（正常有效节点）；管理员对异常评审执行撤回时置为 `true`（记录 `revokeReason`、`revokedBy`、`revokedAt`），表示该次完成节点的结论不采信、从有效主链摘除为旁枝。
* **分支链表结构（Branching Linked List）与仅追加不覆盖规则**：
  * 每个 `ReviewExecution` 节点持有 `parentExecutionId`（指向紧邻的前一个有效 `COMPLETED` 节点，首层节点为 `null`）以及主链深度 `depth`（`parent ? parent.depth + 1 : 1`）。
  * **分支链表不变量**：任意父节点（含根 `null`）下最多包含 $n$ 个直接子节点，其中 **至多 1 个正常节点（`isRevoked = false`，构成主链）** 与 **$n-1$ 个已撤回节点（`isRevoked = true`，作为历史旁枝留存）**。
  * **典型拓扑形态**：
    ```text
    形态 1（正常多轮再评至终止）：
      review ── E1(未通过可再评) ── E2(未通过可再评) ── E3(未通过不可再评)

    形态 2（末端异常撤回后再发起新评审通过）：
      review ── E1(未通过可再评) ── E2(未通过可再评) ── E3b(通过)
                                                     └── E3a(未通过不可再评, revoked)

    形态 3（中间位置多次撤回旁枝后继续向后推进）：
      review ── E1(未通过可再评) ── E2c(未通过可再评) ── E3(未通过不可再评)
                                   ├── E2a(未通过可再评, revoked)
                                   └── E2b(未通过可再评, revoked)
    ```
* **撤回（`RevokeExecution`）的两项边界规则**：
  1. **仅允许撤回主链末端有效节点（Leaf-only Revoke）**：只能对当前主链最末端、且无未撤回子节点的 `COMPLETED` 节点执行撤回；若需撤回上游节点，须自末端逐级向前撤回，保证有效主链始终连续无悬空。
  2. **打分中异常中止统一落入完成+撤回（`AbortAndRevokeExecution`）**：若在 `SCORING` 阶段尚未全部提交出分即发现重大异常（如配错评分表或选错项目），由管理员异常收口为 `lifecycleStatus = COMPLETED`、`isRevoked = true`（写入 `abortedBeforeCompletion: true` 空汇总标记与占位 `outcome`），同样作为旁枝归档在链表中；因已标记 `isRevoked = true` 且不计入有效主链，即便活动配置了 `allowRetry = false` 也不消耗额度、不阻断撤回后重新发起有效评审。
  3. **深度与额度自然继承**：被撤回节点与其替代节点挂载于同一 `parentExecutionId`、共享同一 `depth`，因此撤回天然不消耗再评额度；后续新建的评审始终追加为新的执行节点，**绝不覆盖历史记录**。

---

## 4. 本体关系拓扑（Ontology Graph）

```text
[顶层极简骨架：项目 — 有序阶段脉络 — 活动]
  StageDefinition (sortOrder = 1, 2, 3...) ◀──(有序坐标)── Project (顶级工作单元)
                                            ◀──(有序坐标)── Activity (统一活动槽位)
                                                             │
       ┌─────────────────────────────────────────────────────┼──────────────────────┐
       │ activityType = 'REVIEW'（only-review 核心实现）       │ 'MONTHLY_AUDIT'(预留) │ 'CHECKPOINT'(预留)
       ▼                                                     ▼                      ▼
  [评审活动内部细节]                                      [月报审查内部细节]     [检查清单内部细节]
    ├── MaterialRef[] (含 isOnline 属性)                  (收集→量化→通报)        (待扩展)
    ├── Rubric (Excel→AI编译→人工微调→生成评分表)
    ├── RetryPolicy (allowRetry, maxAttempts?)
    └── ReviewExecution[] (分支链表: parentExecutionId; 至多1正常子节点 + n-1个revoked旁枝)
          ├── ExpertAssignment[] (选定与分配专家，行业回避)
          ├── ReviewSubmission[] (打分 / 判断 / 阈值填报 + 评审意见)
          └── Verdict Synthesis  ──▶ 单节点结果: PASSED | FAILED_RETRYABLE | FAILED_FINAL (活动终态二选一: PASSED | FAILED_FINAL)
```

---

## 5. 核心状态机与不变量

### 5.1 单次执行节点与评审活动投影状态

**1. 单次评审执行节点（`ReviewExecution` — 三维正交，终结后永不覆盖）**：

```text
   PREPARING / SCORING（筹备 / 专家评审中：冻结模型与材料快照；支持退回单人重改 / 换人）
      │
      ├── [CompleteScoring：全部有效专家提交] ──▶ lifecycle = COMPLETED, isRevoked = false
      │                                          outcome ∈ { PASSED, FAILED_RETRYABLE, FAILED_FINAL }
      │                                              │
      │                                              │ [RevokeExecution：末端节点撤回，必填原因]
      │                                              ▼
      └── [AbortAndRevokeExecution：打分中异常收口] ──▶ lifecycle = COMPLETED, isRevoked = true (abortedBeforeCompletion 标记, 挂为父节点旁枝)
```

**2. 评审活动整体状态（由分支链表有效主链末端节点实时投影）**：

```text
  主链末端存在进行中节点 (PREPARING / SCORING) ──▶ IN_PROGRESS（评审进行中）
  主链无有效已完成节点 (tail = null) ─────────────▶ PENDING（待发起，含根节点被撤回后等待新建）
  主链末端有效 COMPLETED 节点 T (!T.isRevoked):
    ├── T.outcome == PASSED ────────────────────▶ PASSED（终态：通过）
    ├── T.outcome == FAILED_RETRYABLE ──────────▶ FAILED_RETRYABLE（未通过可再评 → 可基于 T 发起新子节点）
    └── T.outcome == FAILED_FINAL ──────────────▶ FAILED_FINAL（终态：未通过不可再评；仅当 T 被撤回时解锁回退至 T.parent）
```

### 5.2 系统核心不变量（Invariants）

1. **骨架与细节解耦不变量**：`Project` 与 `StageDefinition` 只感知 `Activity` 的坐标（`stageCode`、`sortOrder`）与状态，严禁将评分表、专家人数、再评规则或月报细节写进项目/阶段骨架模型中。
2. **有序非死锁不变量**：`StageDefinition` 必须保持严格递增顺序；活动间默认按序展示与引导，非显式声明 `dependsOnActivityId` 的活动不得互相阻塞创建或启动。
3. **分支链表与完成态不变量**：每个评审执行节点一旦结束，`lifecycleStatus` 永久为 `COMPLETED`；任意父节点下至多有 1 个未撤回子节点与若干已撤回旁枝；只允许撤回主链末端节点；无论再评还是撤回后再发起，一律新建节点挂载到当前有效末端之后，严禁覆盖历史。
4. **AI 编译与确定性汇总不变量**：异构 Excel（数值/判断/比较/定性及多专家聚合方式）在编译期由 AI 解析并经人工校准固化为模型，执行期的表单校验与结果判定 100% 确定性执行。
5. **材料 `isOnline` 平滑迁移不变量**：材料说明通过 `isOnline` 区分纯描述与线上可映射资源，不阻塞评审启动，且在进入 `SCORING` 时冻结当次评审材料快照。
