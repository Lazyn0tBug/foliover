# foliover 本体驱动的自动化构建与可审计演进设计规范

> **文档编号**：DOC-11-ONTOLOGY-AUTOMATION
> **状态**：待评审
> **上游依据**：`DOC-01-BUSINESS-MODEL`、`DOC-02-ONTOLOGY-DESIGN`、`DOC-04-ARCH`、`DOC-07-AI-HARNESS`、`DOC-10-COMMON-CAPABILITIES`
> **范围**：以 `packages/ontology` 为语义中心，建立「**AI 辅助提案 + 自动冲突与影响面分析 + 人工审慎采纳 + 确定性契约生成 + 分级一致性守卫**」的半自动化演进体系。

---

## 1. 核心理念与设计立场

### 1.1 不追求「100% 黑盒全自动」，坚持「自动化与可审计并重」
传统 MDA（模型驱动架构）和「全自动 AI 编程」的共同失败点，在于试图把 100% 的业务实现直接从模型生成出来，结果导致模型膨胀、隐藏逻辑失控、人无法审计。

foliover 确立 **「80% 结构与契约确定性推导 + 20% 核心规则手写实现 + 100% 边界可审计校验」** 的务实立场：
- **AI 的位置**：负责高熵工作——从自然语言需求、外部表格样本或代码现状中**提炼本体变更提案**、解释冲突与影响面、起草定制逻辑与测试；**绝不绕过人工审查直接改写主干本体或主库**。
- **确定性工具的位置**：负责零误差工作——结构校验、影响面计算、字典/Zod/Excel 列定义/MCP Tool 清单生成、静态门禁守卫。
- **人的位置**：只评审**高信息密度的本体变更提案与影响面报告**（几十行本体变更比几千行分散代码容易审查得多），决定「采纳 / 修订 / 拒绝」。

### 1.2 正视漂移：采用「受控部分一致性」而非「绝对全量一致」
业务更新必然带来本体与现有实现之间的阶段性差异——本体演进不是往固定字典里无缝塞一条记录，而是**以本体更新驱动业务流程更新和代码更新**。如果强求本体与代码每一刻都 100% 全量一致，要么锁死演进，要么逼迫开发者敷衍门禁。

因此本规范确立 **分级部分一致性（Scoped / Partial Consistency）**：

| 一致性级别 | 适用对象 | 门禁策略 |
| :--- | :--- | :--- |
| **强一致（`LOCKED`）** | **本次变更未触及的旧有对象与已收口模块** | 严格阻断任何非预期漂移（属性、状态、DB 列、`implementedBy`、权限边界必须一致），确保回归不破坏存量业务。 |
| **受控演进（`EVOLVING` / `PARTIAL`）** | **本次已采纳提案显式声明变更的对象与流程** | 放行提案声明范围内的预期差异（Expected Delta），明确列出待更新的 DB / API / UI / 测试清单；禁止超出提案范围的意外破坏；代码更新完成后收口回归强一致。 |
| **待退役（`DEPRECATED`）** | **被新模型替代但暂未删除的旧对象/接口** | 允许旧实现暂存兼容，禁止新业务模块继续新增引用。 |
| **远期规划（`PLANNED`）** | **已纳入本体蓝图但尚未进入排期的对象/动作** | 仅校验本体内部结构自洽，不要求存在 `implementedBy` 代码实现。 |

---

## 2. 自动化边界划分

| 层次 | 自动化方式 | 具体产出物 | 变更管理 |
| :--- | :--- | :--- | :--- |
| **L1：结构与字典层** | **全自动确定性生成** | • 状态枚举与中文标签字典（对接 `src/lib/labels.ts`）<br>• Zod 基础枚举与对象契约片段<br>• 声明式 Excel `TabularColumnDef`（对接 `packages/data-io`）<br>• 标准 MCP / Skill Tool 描述清单（对接 `CapabilityRegistry`）<br>• 可读本体文档与 Mermaid 状态机图 | 统一输出到 `__generated__/`，**禁止手改**，CI 通过 `codegen --check` 校验干净。 |
| **L2：边界与脚手架层** | **按需一次性生成骨架** | • 新业务对象的 Domain 类型、双栈仓储接口草案、SQLite/PG 迁移草案、REST 路由骨架与单测模板 | 仅在新增对象或明确迁移时按需生成，生成后交由开发者/AI 按业务细化，不覆盖手写代码。 |
| **L3：核心逻辑与定制 UI** | **手写 / AI 辅助编写 + 双向契约校验** | • 复杂推导规则（`explainProjectStage`、`planDispatch`、`rubric-core` 公式引擎）<br>• 并发事务、加锁顺序、审计与事件派发<br>• 核心差异化工作台（项目集全景矩阵、专家打分台、决策简报） | 通过 `implementedBy` 与门禁建立双向绑定，绝不试图把复杂算法塞回本体配置里。 |

---

## 3. 五步可审计演进闭环

以 **Git-as-Governance（Git 即治理与审计）** 为底座，不引入重型元数据库或在线热加载平台：

```mermaid
flowchart LR
  I["业务变更 / 外部数据样本 / 代码现状"] --> S1["1. AI 起草本体变更提案<br/>(OntologyChangeProposal)"]
  S1 --> S2["2. 三层自动冲突与影响面分析<br/>结构 / 存量兼容 / 业务红线"]
  S2 --> S3["3. 人工审查与决策<br/>采纳 / 修订 / 拒绝"]
  S3 -- "退回修订" --> S1
  S3 -- "采纳 (Adopt)" --> S4["4. 合入本体 & 确定性生成<br/>__generated__ 字典 / 契约 / 列定义 / MCP"]
  S4 --> S5["5. 分步实现业务流程与代码<br/>EVOLVING → IMPLEMENTED 收口"]
```

### 3.1 步骤 1：结构化本体变更提案（`OntologyChangeProposal`）
AI（或人工）不直接修改散落的几十个代码文件，而是先产出一份可审查、可 diff 的结构化提案：

```ts
export interface OntologyChangeProposal {
  id: string;                          // 如 'OCP-2026-001'
  title: string;                       // 变更摘要
  motivation: string;                  // 业务动因（为何需要改流程/对象）
  source: 'AI_PROPOSED' | 'HUMAN';
  changes: Array<{
    kind: 'ADD_OBJECT' | 'MODIFY_OBJECT' | 'DEPRECATE_OBJECT' | 'MODIFY_STATES' | 'ADD_ACTION' | 'MODIFY_ACTION';
    target: string;                    // 对象名或动作名
    summary: string;
    patch: Record<string, unknown>;    // 结构化变更内容
  }>;
  expectedDrift: Array<{               // 显式声明演进期间允许的受控差异
    scope: 'DB' | 'DOMAIN' | 'API' | 'UI';
    target: string;
    reason: string;
  }>;
}
```

### 3.2 步骤 2：三层自动冲突与影响面分析
在人工评审前，确定性检查器先对提案跑完三层分析并输出报告：
1. **结构自洽层（确定性）**：检查命名冲突、悬空引用、状态机孤立/不可达状态、派生关系成环。
2. **存量保护与影响面层（确定性）**：
   - 对**未在提案 `changes` 中声明的旧有对象**执行强一致检查，确保零意外回归；
   - 对**受影响对象**自动列出波及面（关联表/列、关联 `implementedBy` 用例、依赖该状态的前端视图与权限能力）。
3. **业务不变量红线层（确定性规则 + AI 辅助审查）**：
   - 专门核查是否破坏核心红线：系统管理员成绩盲视、评审确认后才对项目方生效、项目终止不可撤销、5 大应用域单向依赖边界（`tasks/` 不反向依赖执行器、`capability/` 不反向依赖调度）。

### 3.3 步骤 3：人工审慎采纳（Adopt）
审查者只看「提案变更内容 + 冲突报告 + 影响面清单」：
- 发现与现有业务逻辑矛盾的提案项，直接**拒绝或局部剔除**；
- 符合业务方向且影响面可控的提案，**正式采纳**并合入 `packages/ontology`（对应条目在代码未同步前标记为 `PARTIAL` / `EVOLVING`）。

### 3.4 步骤 4：确定性生成（`ontology:gen`）
采纳后运行确定性生成器，同步刷新 `__generated__/` 下的低熵产物：
- 状态与属性中文字典（供 `src/lib/labels.ts` 复用）；
- 基础枚举 Zod Schema；
- 二维表导入/导出 `TabularColumnDef` 骨架（供 `packages/data-io/spreadsheet` 复用）；
- `CapabilityRegistry` 动作元数据与 MCP Tool 清单；
- 可读本体网页（现有 `bun run ontology:page`）。

### 3.5 步骤 5：分步业务流程与代码实现，完成后收口
按提案生成的「影响面清单」推进 DB 迁移、领域规则、用例编排、API 与前端交互（延续「Neon 编码 + Helium 测试与审查」节奏）；当受影响范围全部验收通过后，将本体对应条目从 `PARTIAL` 翻绿为 `IMPLEMENTED`，回归 `LOCKED` 强一致保护。

---

## 4. 运行时动态能力的克制边界

与 `DOC-09-UI-DESIGN` 和 `DOC-10-COMMON-CAPABILITIES` 保持一致，运行时动态化只覆盖**高重复、强规整的 80% 场景**：
- **适合动态驱动**：受控 JSON 扩展字段（`TaskConfig.customFields`、`AssetMetadata`）的表单与校验、二维台账的同源导入模板与 DuckDB/AI 混合校验、状态徽标文案与权限可见性、MCP / Skill Tool 导出。
- **保持定制代码**：项目集全景矩阵、专家独立打分台、评分模型公式工坊、研发决策支持中心——不为了「动态化」牺牲核心业务体验。

---

## 5. 分步演进规划（阶段 O）

| 步骤 | 内容 | 验收标准 |
| :--- | :--- | :--- |
| **O1：分级一致性与提案校验器** | • 定义 `OntologyChangeProposal` Schema 与冲突/影响面分析脚本（`ontology:check-proposal`）。<br>• 升级 `scripts/consistency/ontology.ts` 支持区分 `LOCKED`（存量强一致）与 `EVOLVING`（受控部分一致）以及清理历史已实现条目的 `implStatus`。 | 存量对象漂移被阻断；显式声明的 `EVOLVING` 差异输出清晰影响面清单。 |
| **O2：第一条确定性生成线（`ontology:gen`）** | • 新增 `bun run ontology:gen`（与 `--check` 门禁），从 `packages/ontology` 生成 `__generated__/labels.ts` 与枚举 Zod Schema。<br>• 将 `src/lib/labels.ts` 中与本体重合的状态字典切换为引用生成物。 | `ontology:gen --check` 纳入 `check:consistency`；前端与单测零回归。 |
| **O3：AI 辅助本体提案与冲突解释器** | • 复用 `packages/agent-harness` 增加只读本体顾问能力：输入业务变更描述或外部 Excel 样本，输出结构化 `OntologyChangeProposal` JSON 与人类可读的影响面说明。<br>• 强制经过 O1 校验器输出冲突报告，仅人工确认后采纳。 | 端到端演练 1 个真实业务扩展提案（提案 → 冲突报告 → 人工采纳）。 |
| **O4：按需脚手架与标准台账联动** | • 新增 `bun run ontology:scaffold <ObjectName>` 一次性生成 Domain 类型、Zod 契约、Excel `TabularColumnDef`、双栈仓储骨架与测试模板。<br>• 同步更新 `DOC-04-ARCH` 与 `DOC-08-IMPL-PLAN`。 | 全量 `check:consistency`、`lint`、`test`、`test:e2e` 与 `build` 全绿。 |
