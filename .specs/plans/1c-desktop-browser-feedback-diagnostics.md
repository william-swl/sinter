# 1C：桌面交互、内置浏览器、体验打点与诊断包

> 状态：待确认（依赖 1B 完成；开工前按 1A/1B 的实际结论复核一遍）

## Goal

补齐 v0.1 的桌面交互层，完成 roadmap 的 v0.1 验收：

1. **多标签自由分屏**：对话、概念编辑器、INDEX、浏览器四类标签页可在中间区打开、拖动、分屏；布局按工作区持久化到 `workspace_state.json`。
2. **概念编辑与脑图**：Markdown 编辑器标签页；React Flow 概念脑图（由 `concepts/` 派生拓扑，只把坐标和折叠态存进 `graph.json`），支持拖拽改父级、增删节点、改掌握状态。所有手动操作与 AI 编译走同一条快照时间轴，`⌘⇧Z` 打开时间轴，可对比 Diff 并回退。
3. **日志视图**：右栏「日志」标签实时显示当天的事件。
4. **内置浏览器**：`WebContentsView` 共享登录态（`persist:workbench-browser`）；按项目隔离标签页与历史；下载入库开关；右键静默摄入；L1 只读感知（正文抽取、划词 `⌘J` 入队、在线 PDF 读取）。全局浮层打开时冻结原生视图，避免遮挡。
5. **体验打点与诊断包**：`⌘K` 命令面板；`⌘⇧F` 体验打点（自动锚定 trace、活跃状态、前后 10 秒事件、最新快照）；一键导出 Markdown 诊断包。
6. **端到端验收**：Playwright `_electron` 端到端测试（伪 Provider + 本地 HTTP 页面，不联网）覆盖 v0.1 验收流程，并接入 CI。

**完成标志**：roadmap §7.2 的 v0.1 验收标准完整走通——打开空文件夹 → 在浏览器里打开论文页，右键摄入或下载 PDF，自动生成骨架与切入问题 → 划词 / `/q` / 气泡入队 → 隔离会话探索，疑似核销并手动确认 → 概念自动变为 `mastered` → 手动修改一次并回退快照 → 全程打 3 个体验点，并导出结构化诊断包。

## 不在本计划内

- v0.2 内容：标签休眠、队列去重聚类、快照可视化 Diff 对比面板的增强版（1C 只做单文件文本 Diff）。
- 浏览器插件、L2 写操作（点击、填表、导航）。
- 打包签名与分发。

## 关键设计决定

| 主题 | 决定 | 理由 |
| :--- | :--- | :--- |
| 分屏引擎 | 第 1 步先做技术验证：react-resizable-panels v4 自带的 Workspace / Tabset 与 Dockview 对比（拖拽分屏、布局序列化、自定义标签、原生视图占位），选一个并把结论记入 roadmap | 已有依赖能满足就不新增，否则按 roadmap 用 Dockview |
| 脑图 | `@xyflow/react`（React Flow） | roadmap 既定 |
| 编辑器 | 先用原型同款的等宽 textarea；Frontmatter 用表单字段编辑 | 原型即如此，最简；不提前引入 CodeMirror |
| Diff | `diff` 库生成行级差异 | 成熟库 |
| 浏览器安全 | 浏览器视图：`sandbox`、无 Node、独立 preload，只开放划词入队和正文抽取两条窄通道；只允许 http/https；禁止新窗口（转成新标签） | 网页内容不可信 |
| 浮层遮挡 | 打开浮层时先 `capturePage()` 截图作为占位图，再隐藏原生视图；关闭浮层后恢复 | roadmap §1 约束 |
| 端到端测试 | `@playwright/test` 的 `_electron`；`SINTER_TEST_FIXTURES` 环境变量启用伪 Provider；本地 HTTP 服务提供网页和 PDF | 确定、可重复、不联网 |

## Scope（涉及文件）

```text
新增
├── docs/logic/graph.md                # R-GRAPH-*：拓扑派生、graph.json 仅存视图态、手动操作入快照
├── docs/logic/browser.md              # R-BRW-*：会话分区、按项目隔离、下载路由、L1 边界、浮层冻结
├── docs/logic/feedback.md             # R-FB-*：打点锚定规则、诊断包结构与分组
├── src/main/browser/orchestrator.ts   # WebContentsView 池、矩形同步、可见性、冻结 / 恢复
├── src/main/browser/session.ts        # 共享分区、will-download 路由、右键菜单
├── src/main/browser/l1.ts             # 正文抽取、在线 PDF 字节获取
├── src/preload/browser.ts             # 网页侧 preload：划词 + ⌘J
├── src/main/workspace/state.ts        # workspace_state.json：标签页、布局、下载开关
├── src/main/learning/graph.ts         # graph.json 读写、拖拽改父级 / 增删节点 / 改状态（经 writer 入快照）
├── src/main/observability/feedback.ts # human.feedback 事件组装
├── src/main/observability/diagnostic.ts # 诊断包 Markdown 生成（纯函数）
├── src/renderer/dock/*                # 分屏容器、标签页类型注册、浏览器占位标签（ResizeObserver 同步矩形）
├── src/renderer/editor/ConceptEditor.tsx
├── src/renderer/editor/IndexView.tsx
├── src/renderer/graph/GraphView.tsx
├── src/renderer/logs/LogsView.tsx
├── src/renderer/browser/BrowserTab.tsx  # 地址栏、标签条、下载入库开关、静默摄入
├── src/renderer/overlays/CommandPalette.tsx
├── src/renderer/overlays/FeedbackPin.tsx
├── src/renderer/overlays/HistoryModal.tsx
├── src/renderer/overlays/DiagnosticModal.tsx
├── tests/e2e/                         # Playwright _electron：v0.1 验收流程
└── tests/node/** tests/renderer/**

修改
├── .specs/prototype/...html           # 第 0 步补原型
├── src/main/index.ts / src/preload/index.ts / src/shared/ipc.ts
├── src/renderer/shell/*               # 顶栏按钮（分屏、快照、打点、命令面板）、状态栏快捷键提示
├── src/renderer/i18n/locales/{en,zh}.json
├── .github/workflows/ci.yml           # 增加 e2e 任务
└── package.json / pnpm-lock.yaml
```

## 分步检查单

### 0. 补原型（完成后暂停，等待确认）
- [ ] 浏览器标签页的加载中、加载失败、非 http(s) 链接被拦截三种状态。
- [ ] 标签页拖动分屏时的落点提示（如所选引擎的默认样式不够用）。
- [ ] 诊断包导出成功（文件位置）与失败的反馈。
- [ ] 脑图上拖拽改父级时的目标高亮与非法操作（形成环）提示。
- [ ] 中英文、深浅主题各覆盖一遍。

### 1. 分屏引擎验证与接入
- [ ] 技术验证：用两个引擎各实现「四类标签 + 拖拽分屏 + 布局序列化 + 浏览器占位矩形上报」，对比后定案，记入 roadmap。
- [ ] 接入选定引擎；标签类型注册表；布局写入 `workspace_state.json`，切换工作区时恢复。
- [ ] 测试：布局序列化往返、按工作区隔离恢复。

### 2. 概念编辑器与 INDEX 视图
- [ ] 编辑器标签：Frontmatter 字段表单（标题、父级、状态、关联语料）+ 正文 textarea；保存经 `writer`（`actor: user`）入快照。
- [ ] 外部编辑器修改同一文件时提示并重新加载，不静默覆盖。
- [ ] INDEX 只读视图。
- [ ] 测试：保存入快照、外部修改冲突提示。

### 3. 脑图、快照时间轴与日志
- [ ] 节点与边由概念树派生；坐标、折叠态、视口存 `graph.json`。
- [ ] 拖拽改父级（拒绝形成环）、增删节点、改状态，每次操作一个快照。
- [ ] `⌘⇧Z` 时间轴弹窗：列出快照（AI 编译与手动操作同轨，标出 actor 与原因），选中后显示文本 Diff，可回退。
- [ ] 日志标签：订阅当天 JSONL 的新增事件，按事件类型筛选，点击 `trace_id` 过滤同一链路。
- [ ] 测试：派生拓扑、成环拒绝、操作入快照、回退后脑图与文件一致。

### 4. 内置浏览器
- [ ] `WebContentsView` 池绑定 `persist:workbench-browser`；占位标签的矩形经 IPC 同步；标签不可见时隐藏视图。
- [ ] 按项目持久化标签页 URL、标题和当前激活项；切换项目时挂起旧视图、挂载新视图。
- [ ] `will-download`：反查下载来源所属项目 → 开关开启时保存到该项目 `raw/` 并触发摄入、弹出 toast；关闭时弹出系统保存对话框。
- [ ] 右键菜单「静默摄入当前页 / 目标链接到 raw/」。
- [ ] L1：按需抽取正文 `{url, title, markdown_content, extracted_at}`；网页划词 `⌘J` 入队（`source_ref.type: browser`）；检测到内置 PDF 查看器时取源 URL 的字节交给摄入流水线。
- [ ] 会话可选「关联当前浏览器页」，把 L1 正文或选中片段附加到上下文。
- [ ] 浮层打开时冻结原生视图（截图占位），关闭后恢复。
- [ ] 安全：沙箱、无 Node、只允许 http/https、新窗口转成新标签、网页 preload 只暴露两条通道。
- [ ] 测试：下载路由（开关两种状态 × 多项目）、矩形同步计算、URL 白名单、L1 抽取（本地 HTML fixture）。

### 5. 命令面板、体验打点与诊断包
- [ ] `⌘K`：切换项目、立即编译、导出诊断包、打开配置文件、打开快照时间轴；支持键盘导航。
- [ ] `⌘⇧F`：一句话 + 预设标签，回车提交；自动记录 `anchor_trace_id`、`active_state`（布局、概念、会话、URL）、`window_event_refs`（前后 10 秒）、`latest_snapshot_id`。
- [ ] 导出诊断包：按打点分组，拼接用户原话、对应 trace 的完整调用链、上下文装配清单、缓存命中率、耗时分布、快照文件差异；默认保存到仓库外的用户选择路径。
- [ ] 测试：打点锚定（固定时钟与事件序列）、诊断包对固定日志输入的完整输出（快照测试）。

### 6. 端到端与 CI
- [ ] `tests/e2e/v01-acceptance.spec.ts`：按「完成标志」逐步驱动真实 Electron，伪 Provider 回放，网页和 PDF 来自本地 HTTP 服务。
- [ ] CI 增加 e2e 任务（macOS）；失败时上传截图与日志。
- [ ] 中英文 × 深浅主题 × 窄屏抽样截图检查。

### 7. 收尾
- [ ] `pnpm check`、`pnpm build`、e2e 全部通过；用真实 Provider 人工走一遍 v0.1 验收。
- [ ] 结论同步到 roadmap，勾选「v0.1 阶段 1C」与「按现有规格验证 v0.1 端到端学习闭环」；删除本计划文件。
