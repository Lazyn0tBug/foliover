# foliover — 智能编译与 Agent Harness 设计（AI & Harness）

> **文档编号**：DOC-05-AI-HARNESS
>
> **文档版本**：v6.0（Excel 异构评分规则编译 + 人工校准流水线；预留结果看板 AI 增强分析）
>
> **实现状态**：标注「v6」的内容为 2026-12-13 业务对齐后的目标设计，尚未实现；未标注部分与当前代码一致。
>
> **上游依据**：领域本体 `DOC-00-ONTOLOGY` $\cdot$ 业务需求 `DOC-01-PRD` $\cdot$ 系统架构 `DOC-02-ARCH` $\cdot$ 接口契约 `DOC-03-API`
>
> **文档定位**：定义 `only-review` 原型中 **AI 的精准定位与工程护栏**：负责把任意非标准 Excel 评审表编译为结构化 **`HybridRubricSchemaDTO`** 与多专家聚合规则，经人工校准生成评分表；严格守卫“AI 只工作在编译期，执行期 100% 确定性计算”的架构边界。

---

## 1. AI 工程定位：为什么需要 AI、边界在哪里

### 1.1 异构 Excel 编译挑战

真实研发与管理评审中的 Excel 评分表无法靠固定列号写死解析，原因在于：

1. **结构不统一**：存在多级合并单元格表头、跨行分组、批注中的隐藏扣分/否决说明；
2. **评价逻辑多态混合**：同一张表同时出现：
   - `SCORE`（如“架构合理性 20 分，按档次打分”）；
   - `PASS_FAIL`（如“是否通过信息安全合规检查；存在高危漏洞则一票否决”）；
   - `THRESHOLD`（如“单元测试覆盖率 $\ge 80\%$ 方可通过”“平均响应耗时 $\le 200\text{ms}$”）；
   - `TEXT`（如“评审主要风险与改进建议”）；
3. **隐含的多专家聚合口径**：表内文字常决定“任一专家判不通过即一票否决（`UNANIMOUS_PASS`）”还是“半数以上专家通过即算达标（`MAJORITY_PASS`）”。

### 1.2 核心边界铁律

| 阶段                                         | 责任方                                              | 确定性保障                                                                                                                                                                        |
| :------------------------------------------- | :-------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. 编译期（Excel $\rightarrow$ 草稿）**    | `exceljs` 预处理 + `RUBRIC_COPILOT`（AI）+ 人工微调 | AI 生成的每一条结构化规则均经 `HybridRubricSchema` Zod 校验与有限自愈（$\le 2$ 次）；明确标注哪些聚合规则由 AI 推断（`aiInferences[]`），交由人工审核调整后才发布使用。           |
| **2. 执行期（打分 $\rightarrow$ 汇总判定）** | `packages/rubric-core` 确定性引擎                   | **严禁模型介入算分与合格判定**；所有分项聚合、一票否决、阈值比对与三态结果输出完全确定性执行。                                                                                    |
| **3. 离线兜底（无模型时）**                  | 确定性启发式表格解析器                              | 若未配置可用模型端点或模型网关超时，系统自动降级执行规则化列名识别，依然同步返回可编辑的 `HybridRubricSchemaDTO` 草稿（标记 `degraded: true`），保障原型在无 LLM 密钥环境下可用。 |

---

## 2. 模型优先顺序与 Harness 安全护栏

复用既有的轻量 Model Router 与 Harness 运行底座（`packages/agent-harness`）：

- **按优先顺序调用**：全部 AI 工作共用 `ai_model_config` 中启用的模型（`apiKey` 经 `APP_MASTER_KEY` 进行 `AES-256-GCM` 静态加密存储），按 `priority` 从主模型开始调用，失败或超时即依次切换下一个备用模型，并在 `agent_run_trace` 记录实际使用的模型；全部不可用时回退确定性离线解析。`ai_agent_route` 已停用；
- **工具权限物理降级**：Harness 仅开放 `READ_ONLY` 与 `DRAFT_WRITE` 权限工具，**物理上不存在修改正式评审记录、发布模板或篡改分数的工具**；
- **全链路追溯**：每次 Excel 编译与对话微调均写入 `agent_run_trace`（不含明文 API Key）。

---

## 3. Excel 同步编译流水线（`POST /api/v1/rubrics/compile-excel`）

在 `only-review` 原型中，Excel 导入不再走冗长的异步队列，而是采用**即时预处理 + 同步编译返回**：

```text
用户上传 .xlsx
      │
      ▼
[Step 1: exceljs 确定性预处理 (< 30ms)]
  1. 展开所有合并单元格（Merged Cells），填充主值还原二维语义矩阵；
  2. 提取单元格批注（cell.note），附着到所在行末尾列；
  3. 识别数值比例、百分比（>= 80%）、对比算子、权重列与潜在“否决/通过/一票”关键词提示；
  4. 生成结构化 Markdown 摘要 + 行级原始提示送入编译器。
      │
      ├──[存在已启用模型（按优先顺序）]──────────────────────────────┐
      ▼                                                          │
[Step 2A: 启发式规则降级解析]                      [Step 2B: RUBRIC_COPILOT AI 编译]
  • 按常见表头映射维度/指标/分值/标准              • 单次结构化 Tool Call (compile_hybrid_rubric)
  • 含 %/>=/<= 推断 THRESHOLD，含"是否/通过"       • 识别异构 itemType (SCORE/PASS_FAIL/THRESHOLD/TEXT)
    推断 PASS_FAIL，其余默认 SCORE                • 推断 isVeto / isGate 与 aggregationRule
  • 返回 degraded: true 与待核对告警               • 提取阈值算子与 targetValue + 总体 verdictRule
      │                                            • 若含百分比权重与子分制（如“权重 30%、10 分制”），
      │                                              确定性折算条目 maxScore 或保留原始满分并启用
      │                                              totalTargetScore + normalizeToTarget=true
      │                                            • 输出 aiInferences[] 解释每条推断与折算依据
      └───────────────────────┬──────────────────────────────────┘
                              ▼
[Step 3: HybridRubricSchema 校验与有限自愈 (maxRepairRetries = 2)]
  • 检查维度/条目结构、itemId 唯一性、聚合策略合法性、THRESHOLD 必填算子与阈值、SCORE 必填满分；
  • 校验失败时自动把结构化错误回注模型重试；超限则安全降级至 Step 2A 结构化草稿；
  • 同步落库为 Rubric (DRAFT) 并返回前端可视化工作台供人工确认微调。
```

---

## 4. `RUBRIC_COPILOT` 扁平 Tool Calling 原子工具集

为适配各类开源/内网中小参数模型，所有工具入参保持扁平确定：

| 工具名                           | 权限          | 用途与核心入参                                                                                                                                                                                                                   |
| :------------------------------- | :------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`compile_hybrid_rubric`**      | `DRAFT_WRITE` | Excel 冷启动编译整套异构评分模型：`scoreStep`, `verdictRule`, `defaultRetryPolicy`, `dimensions[]`（含每项 `itemType`, `aggregationRule`, `maxScore?`, `operator?`, `targetValue?`, `isVeto?`, `sopHint?`）及 `aiInferences[]`。 |
| **`upsert_dimension`**           | `DRAFT_WRITE` | 新增或修改一级分组维度。                                                                                                                                                                                                         |
| **`upsert_item`**                | `DRAFT_WRITE` | 新增或修改任意类型的单个条目（支持将某条从 `SCORE` 切换为 `PASS_FAIL` 或 `THRESHOLD` 并设定阈值与聚合策略）。                                                                                                                    |
| **`remove_item`**                | `DRAFT_WRITE` | 移除指定评分项及对应 SOP 锚点。                                                                                                                                                                                                  |
| **`set_verdict_and_retry_rule`** | `DRAFT_WRITE` | 自然语言调整总体判定逻辑（如“总分 $\ge 80$ 且安全一票否决项全票通过；允许再评最多 2 次，第 2 次封顶 90”）并自动跑一次 `simulateRubricVerdict` 返回验证样例。                                                                     |
| **`update_sop_section`**         | `DRAFT_WRITE` | 补充或润色某条目的评审说明与扣分档位描述。                                                                                                                                                                                       |

### 交互式对话与单步撤销

- 管理员在工坊页面可通过右侧可视化表单直接手改，也可通过左侧 AI 对话框继续提要求（携带最近 6 轮对话上下文，SSE 实时推送执行进度与更新后的草稿），每次 AI 修改均保留修改前快照支持一键撤销。

---

## 5. 未来活动与预览演进预留（不在 `only-review` 原型期激活）

1. **`MATERIAL_PREVIEW` & `PRE_REVIEW`（对接 `isOnline = true` 材料）**：当材料映射至实际线上存储文件后，按需挂载多模态解析与原文页码定位参考（参考结论仍严禁计入正式汇总）。
2. **`MONTHLY_AUDIT`（研发进度月报审查活动）**：依托统一 `Activity` 插件接口，封装“收集月报 $\rightarrow$ 对接只读 Git/工单 MCP 量化核查 $\rightarrow$ 整理通报”智能体流水线。
3. **`DASHBOARD_ANALYSIS`（v6 第二步，结果看板增强分析）**：在规则统计看板之后引入，以看板聚合结果与已出分的评审结果为输入，按模型优先顺序调用，生成对项目与项目批次情况的分析。作用范围不预先设限；评审判定仍由确定性引擎产生（见 1.2）。
