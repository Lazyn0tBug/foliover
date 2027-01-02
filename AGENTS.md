# foliover 仓库协作与同步规范

本文件约束所有在本仓库工作的开发者与 AI 助手，确保「需求—本体—代码—文档—测试」持续同步，而不是依赖事后补救。

## 1. 三段式同步协议

1. **事前（需求变更之初）**：任何非纯内部缺陷修复的改动，动手写代码前先明确 3 项并纳入本次交付清单：
   - **变更定性**：`契约/规则变更` 还是 `纯内部实现/缺陷修复`；
   - **必同步文档**：按下方同步矩阵点名需要更新的文档；
   - **必同步用例**：受影响的测试文件与新增回归用例。
2. **事中（提交前语义审查）**：提交前（包括 AI 审查环节）必须对照 `git diff` 与受影响文档做一次语义核对，专门检查自然语言业务规则是否产生隐性矛盾或过时描述。
3. **事后（确定性门禁兜底）**：本地 `.githooks/pre-commit` 与 CI 强制运行 `bun run check:consistency` 与 `bun run format:check`。**禁止使用 `git commit --no-verify` 跳过门禁**。

## 2. 改动—文档同步矩阵

| 改动内容                           | 必须同步核对/更新的文档或产物                                                  |
| :--------------------------------- | :----------------------------------------------------------------------------- |
| 业务规则、流程推进、角色权限       | `docs/01_business_model.md`、`docs/02_ontology_design.md`                      |
| 本体对象、属性、动作、状态、推出值 | `packages/ontology/` 与 `docs/02_ontology_design.md`                           |
| HTTP 路由增删、请求/响应契约       | `docs/05_api.md`                                                               |
| 数据库表、列、约束、迁移           | `docs/06_db.md`（若改 PG 表结构，须同步结构快照 `bun run db:structure:write`） |
| 模块分层、公共能力、技术架构       | `docs/04_arch.md`、`docs/10_common_capabilities.md`                            |
| 界面布局、交互口径、业务术语       | `docs/09_ui_design.md`                                                         |
| 本体演进机制与一致性门禁           | `docs/11_ontology_automation.md`                                               |
| 里程碑完成、规划调整、遗留项       | `docs/08_impl_plan.md`、`todo.md`                                              |
| 仓库定位、文档地图、启动与部署运维 | `README.md`、`tutorial.md`、`docs/12_fde_delivery_guide.md`                    |

## 3. 术语分层红线

- **本体与领域模型层**：统一使用「元任务 / 元任务模板」及「准备 / 实施 / 确认」，保证规则引擎抽象一致。
- **运行态业务界面（`src/` 面向终端用户的文案）**：统一转译为「办理步骤 / 办理步骤模板」及自然业务视角，不把内部抽象术语直接暴露给业务人员（见 `docs/09_ui_design.md`）。

## 4. 提交前最小验证基线

- 本地首次初始化运行 `bun run setup`（会自动启用 `.githooks`）；
- 代码或文档变更提交前必须通过：
  - `bun run check:consistency`
  - `bun run format:check`
  - 涉及代码改动时：`bun run lint` 及受影响的单元测试/集成测试
- 不得提交本地密钥、运行数据或临时产物（如 `.env`、`vite.config.ts.timestamp-*`）。
