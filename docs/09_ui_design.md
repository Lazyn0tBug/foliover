# foliover UI 设计方案（OKLCH 现代体系）

> **文档编号**：DOC-09-UI-DESIGN
> **状态**：待确认
> **原则**：OKLCH 颜色体系 · 现代 CSS 特性 · 现代计量单位 · 现代布局
> **范围**：`src/` 全部页面与组件

---

## 一、设计令牌（`src/index.css`）

### 1.1 OKLCH 语义色

不用 Tailwind 默认调色板类名（`bg-blue-600`/`text-slate-500`），改用 OKLCH 感知均匀色彩空间令牌。`color-mix(in oklch, ...)` 做着色/着色时视觉过渡自然，WCAG 对比度更可预测。

```css
:root {
  /* 品牌主色 */
  --color-primary: oklch(0.55 0.19 264);
  --color-primary-hover: oklch(0.5 0.19 264);
  --color-primary-subtle: color-mix(in oklch, var(--color-primary) 12%, white);

  /* 语义色 */
  --color-success: oklch(0.7 0.17 155);
  --color-success-subtle: color-mix(in oklch, var(--color-success) 12%, white);
  --color-warning: oklch(0.78 0.16 70);
  --color-warning-subtle: color-mix(in oklch, var(--color-warning) 14%, white);
  --color-danger: oklch(0.6 0.22 25);
  --color-danger-subtle: color-mix(in oklch, var(--color-danger) 10%, white);
  --color-info: oklch(0.6 0.14 240);
  --color-info-subtle: color-mix(in oklch, var(--color-info) 10%, white);

  /* 表面与文本 */
  --color-surface: oklch(0.98 0.01 240);
  --color-surface-alt: oklch(0.96 0.01 240);
  --color-border: oklch(0.88 0.02 240);
  --color-text: oklch(0.22 0.02 240);
  --color-text-secondary: oklch(0.45 0.02 240);
  --color-text-tertiary: oklch(0.6 0.02 240);

  /* 侧栏深色 */
  --color-sidebar: oklch(0.2 0.02 260);
  --color-sidebar-hover: oklch(0.26 0.02 260);
  --color-sidebar-active: oklch(0.3 0.03 260);
  --color-sidebar-text: oklch(0.8 0.02 260);
  --color-sidebar-text-active: oklch(0.92 0.02 260);
}
```

### 1.2 现代计量单位

| 用途 | 单位              | 示例                                                                     |
| :--- | :---------------- | :----------------------------------------------------------------------- |
| 间距 | `rem`             | `p-5` = `1.25rem` = 20px；新增 `p-6` = 24px                              |
| 字号 | `rem` + `clamp()` | 标题 `clamp(1.5rem, 1.2rem + 2.5vw, 1.875rem)`                           |
| 边框 | `px`（hairline）  | `border` = 1px（唯一保留 px 的场景）                                     |
| 圆角 | `rem`             | 卡片 `0.75rem`、按钮 `0.5rem`、徽章 `9999px`                             |
| 阴影 | 现代 box-shadow   | `0 1px 3px okl(0.2 0.02 260 / 0.08), 0 1px 2px okl(0.2 0.02 260 / 0.04)` |

### 1.3 现代 CSS 特性

- **`@layer`**：组件层在 Tailwind 基础层之上，可覆盖
- **`text-wrap: balance`**：标题与卡片内多行文本自动平衡
- **`container queries`**：卡片/面板内部响应式（`@container`），不依赖视口
- **`:has()`**：父级选择器（如 `:has(input:focus)`）
- **`clamp()`**：流体排版，桌面/移动无需断点
- **`color-mix(in oklch, ...)`**：着色/着色替代硬编码浅色
- **CSS nesting**：组件内样式就近书写

### 1.4 排版层级

| 层级   | 字号                                      | 字重 | 用途               |
| :----- | :---------------------------------------- | :--- | :----------------- |
| H1     | `clamp(1.5rem, 1.2rem + 2.5vw, 1.875rem)` | 700  | 页面标题           |
| H2     | `1.125rem` (18px)                         | 600  | 区块/卡片标题      |
| H3     | `1rem` (16px)                             | 600  | 子区块             |
| 正文   | `0.875rem` (14px)                         | 400  | 表格、表单、列表   |
| 标签   | `0.8125rem` (13px)                        | 500  | 字段标签、辅助     |
| 微文字 | `0.75rem` (12px)                          | 400  | 时间戳、编号、徽章 |

---

## 二、实施步骤（每步独立可验证）

### 第 1 步：设计系统基础（`index.css` + `AppShell.tsx`）

**`index.css`**：

- 写入完整 OKLCH 令牌（见 §1.1）
- `body` 改用令牌：`background-color: var(--color-surface-alt)`、`color: var(--color-text)`
- `h1-h4` 加 `text-wrap: balance`
- 新增 `@layer components` 基础类（`.card`、`.btn-primary`、`.btn-secondary`、`.btn-danger`、`.badge`、`.table`、`.input`）
- 新增 `.tabular-nums` 已有保持

**`AppShell.tsx`**：

- 侧栏背景 `bg-slate-900` → `style={{ backgroundColor: 'var(--color-sidebar)' }}`
- 侧栏导航按角色分组（工作台 / 评审管理 / 系统管理），组间加分隔线
- active 态：左侧 3px 蓝色指示条 + `bg-slate-800`（用 `--color-sidebar-active`），图标着色
- 非 active hover：`--color-sidebar-hover`，图标 hover `text-slate-200`
- 顶栏加面包屑（当前页 > 子页），用 `›` 分隔
- 右侧操作区加 `border-l` 分隔
- 主内容区 `max-w-7xl` → `max-w-[80rem]`，`p-6` → `p-8`

### 第 2 步：卡片与表格系统

**卡片**（全站统一）：

- `rounded-xl shadow-sm border border-slate-200`（用令牌）
- 标题栏 `bg-slate-50/80 border-b border-slate-200 px-5 py-3`
- 内容区 `p-5`

**表格**：

- 表头 `bg-slate-50 text-slate-500 text-xs uppercase tracking-wider`
- 斑马纹 `even:bg-slate-50/50`
- 单元格 `py-3.5 px-4`
- 状态列用语义色徽章（`rounded-full px-2 py-0.5 text-[11px] font-medium`）

### 第 3 步：表单与输入系统

- 输入框/下拉/文本域：`rounded-lg border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition`
- 标签 `text-xs text-slate-600 mb-1.5 block`
- 按钮层级：主操作 `bg-blue-600 text-white`、次操作 `border-slate-200`、危险 `bg-red-600`、成功 `bg-emerald-600`

### 第 4 步：空状态与加载态

- 空状态：居中图标(`text-slate-300 w-8 h-8`) + 标题(`text-sm text-slate-500`) + 说明(`text-xs text-slate-400`) + 行动按钮
- 加载态：`animate-pulse` 骨架屏替代"正在加载…"文字

### 第 5 步：评分模型页专项

- 目录表（同第 2 步表格系统 + 模型分组分隔）
- 详情页（卡片化 + sticky 标题栏）
- 编辑台（标签页改 `rounded-t-xl`、Copilot 面板加边框分隔）

---

## 三、验证标准

每步完成后：

- `bun run lint`（tsc×2 + oxlint）全绿
- `bun test src/` 前端单测全绿
- `bun run check:consistency` 28 项门禁全绿
- `bun run test` 全量测试无回归

---

## 四、改动范围

| 步骤 | 文件                                                           |
| :--- | :------------------------------------------------------------- |
| 1    | `src/index.css`、`src/app/AppShell.tsx`                        |
| 2    | 全部含 `section`/`table` 的页面文件（约 15 个）                |
| 3    | 全部含 `input`/`select`/`textarea`/`button` 的文件（约 20 个） |
| 4    | 全部含空状态/加载态的文件（约 10 个）                          |
| 5    | `src/features/rubrics/` 目录下全部文件                         |

> Tailwind v4 的 `@import 'tailwindcss'` 已内置 OKLCH、`color-mix()`、`clamp()`、`@layer`，不需要额外依赖。

> AI生成
