# Sinter 项目路线图

## Goal

构建面向 macOS 的状态驱动型 AI 学习工作台，以本地文件为知识来源，支持资料摄入、隔离探索、知识沉淀与测试诊断。

## Scope

- v0.1：核心学习闭环、文件系统契约、模型路由、内置浏览器与可观测性。
- v0.2：浏览器标签休眠、问题队列去重与聚类、快照可视化对比。
- 不引入 Python Sidecar 或浏览器插件加载机制。

## 技术栈

- 桌面应用：Electron（macOS 优先）
- 前端：React、TypeScript、Vite
- 主进程：Node.js、TypeScript
- 数据：本地文件夹、Markdown、YAML、JSON 和 JSONL
- 工具链：pnpm（`pnpm-lock.yaml` 入库）、Node 26 LTS（`.nvmrc`）、electron-vite、TypeScript 6（strict）、Tailwind CSS v4、Vitest + Testing Library、ESLint + typescript-eslint、GitHub Actions（macOS）
- 界面库：i18next / react-i18next、react-resizable-panels（三栏布局）、lucide-react、@fontsource（Inter、JetBrains Mono 本地打包）
- 计划使用：Dockview、React Flow、chokidar、pdfjs-dist、Readability

## 工程约定（M0 结论）

- **本地检查**：`pnpm check` 依次运行 lint、typecheck、test；`pnpm build` 构建产物到 `out/`。CI（`.github/workflows/ci.yml`）在 push 和 PR 上运行同样的步骤。
- **目录**：`src/main`（主进程）、`src/preload`（`contextBridge`，只暴露 `window.sinter`）、`src/shared`（三端共用的 IPC 契约 `ipc.ts`）、`src/renderer`（React）。测试按运行环境分为 `tests/node` 与 `tests/renderer`。
- **IPC**：所有通道集中在 `src/shared/ipc.ts`。主进程 handler 由 `createIpcHandlers` 构造，可以脱离 Electron 单测；渲染进程传来的参数一律先校验。
- **Design tokens**：`src/renderer/styles/tokens.css` 是颜色、阴影、动效、字体的唯一取值来源，从原型原样复制。`global.css` 的 `@theme` 把 tokens 映射为 Tailwind 工具类（`text-fg`、`bg-sidebar`、`border-line-subtle`、`bg-accent/20` 等）。测试会阻止渲染层出现裸色值。
- **主题**：深浅两色主题共用同一组 token 名。未手动选择时跟随 macOS 外观并实时响应；点击切换后保存为显式选择（`localStorage: sinter.theme`），同时通过 IPC 同步 `nativeTheme` 和窗口底色。窗口底色常量 `WINDOW_BACKGROUND` 由测试保证与 `--bg-app` 一致。
- **对比度**：正文、二级文字、强调文字和状态色在两种主题、所有表面上都 ≥ 4.5:1，由测试校验。三级文字 `--c-fg-3` 在浅色下达标；深色下约 3.2:1（原型既定），只用于时间戳、ID、快捷键提示等非正文信息。
- **双语**：默认英文，可切换中文并持久化（`localStorage: sinter.lang`），同时更新 `<html lang>`。文案在 `src/renderer/i18n/locales/{en,zh}.json`，测试保证两份 key 完全一致且没有空值。
- **布局**：左 / 右栏可拖拽、可折叠，宽度与折叠状态持久化。窗口宽度 < 1024px 时两侧栏自动折叠，顶栏出现展开按钮。`⌘1 / ⌘2 / ⌘3` 把焦点切到左 / 中 / 右栏。
- **依赖安装**：pnpm 11 默认拦截发布未满 1 天的版本，选版本时取已过等待期的版本，不加豁免。Electron 45 在首次运行时才下载二进制（无安装脚本）；本机走代理时需设置 `ELECTRON_GET_USE_PROXY=1`。
- **业务规则文档**：`docs/logic/*.md`，每条规则编号 `R-<域>-<序号>`，测试名以 `[R-xx-nn]` 开头；`tests/node/traceability.test.ts` 保证文档与测试的编号双向一致。
- **待评估**：react-resizable-panels v4 已内置可拖拽标签页工作区（Workspace / Tabset）。1C 引入 Dockview 前，先评估能否直接复用它，以免多一个依赖。

## 1A 结论

- **模块位置**：`src/main/fs`（Frontmatter、概念树、INDEX 投影、内部写入表、唯一写盘入口 `Writer`、chokidar 监听）、`src/main/history`（快照）、`src/main/observability`（日志、脱敏、trace）、`src/main/providers`（CLI / HTTP 适配器、路由、login shell 环境）、`src/main/workspace`（配置、锁、骨架、`Workspace`、`WorkspaceManager`）、`src/main/services.ts`（IPC 背后的应用服务）。渲染层状态用 zustand（`src/renderer/store`）。
- **写盘与刷新**：所有写盘经 `Writer.commit`（快照 → 登记哈希 → 原子写 → 通知刷新）。监听器只负责外部编辑；内部写入由 `Writer` 主动触发刷新，不依赖监听器。`INDEX.md` 不进快照，但用户自己写的 `INDEX.md` 首次被覆盖前会进快照（R-FS-11）。
- **双语与结构化错误**：无效文件、Provider 异常、熔断原因由主进程以结构化对象（`FileProblem` / `HealthProblem` / `CircuitCause`）传给界面翻译；`INDEX.md` 与日志保留英文原文。
- **Provider**：`gateway` 与 `api_key` 共用一个 HTTP 适配器（`http.ts`）；CLI 与 API Key 都使用 login shell 完整环境（R-PROV-10）。CLI 输出格式按官方文档编写测试回放，真实 CLI 联调放到 1B 接入对话时做。API Key 的 `safeStorage` 持久化推迟到出现密钥输入界面时。
- **熔断**：失败计数包含前台与后台调用，但熔断只拦截后台任务；Token 预算只统计后台调用。
- **测试隔离**：环境变量 `SINTER_USER_DATA_DIR` 把 userData 指向临时目录，真实应用验证与后续 e2e 不会改动用户的最近工作区列表。
- **已知取舍**：1A 的左栏条目暂不可点击（打开标签页在 1C）；打开 / 新建失败用系统原生错误框提示，成功提示的 toast 在 1B 引入。

## 里程碑

- [x] 初始化工程骨架、依赖锁文件、本地检查与 CI。
- [x] 确认覆盖中英文及界面状态的 UI 原型和 design tokens（深浅两色主题）。
- [x] v0.1 阶段 1A：文件系统契约、快照、日志和模型路由。
- [ ] v0.1 阶段 1B：文档摄入、状态机、上下文与编译队列。
- [ ] v0.1 阶段 1C：桌面交互、内置浏览器、体验打点与诊断包。
- [ ] 按现有规格验证 v0.1 端到端学习闭环。
- [ ] v0.2：标签休眠、问题去重与聚类、快照可视化 Diff。

---

# 状态驱动型 AI 学习工作台 — v1.0 技术架构与工程规格文档

本规格锁定 **v0.1（核心闭环与可观测性基建）** 与 **v0.2（体验增强）** 的系统边界、数据契约、状态机与工程实现规范，优先面向 **macOS** 构建与人工测试。

---

## 1. 系统总览与 Electron 进程拓扑

系统采用 **Electron + React + TypeScript + 纯 Node.js/TS 单栈**，以“本地文件夹即数据库”和“IDE 式统一多标签自由分屏”为核心底座，不引入 Python Sidecar 与 Chrome 插件加载机制。

```text
+-----------------------------------------------------------------------------+
| Electron Main Process (Node.js / TypeScript)                                |
|  ├── WorkspaceManager      多项目文件夹切换、状态隔离、项目级单实例锁         |
|  ├── FileSystemEngine      SSOT 校验、chokidar 监听、INDEX.md 投影、快照回退  |
|  ├── BrowserOrchestrator   WebContentsView 布局同步、共享 Session、下载拦截   |
|  ├── LearningOrchestrator  串行防抖编译队列、并发/熔断控制、状态反哺引擎      |
|  ├── DocumentIngestor      pdfjs-dist / Readability / 学术 PDF 转图多模态     |
|  ├── ProviderRouter        模式 C 统一模型路由 (CLI / 本地网关 / API Key)     |
|  └── ObservabilityLogger   trace_id 串联、脱敏 JSONL 落盘、诊断包导出         |
+------------------------------------+----------------------------------------+
                                     | Typed IPC (contextBridge)
          +--------------------------+--------------------------+
          v                                                     v
+---------------------------------------+   +---------------------------------+
| Renderer Process (React + TypeScript) |   | WebContentsView Pool (Chromium) |
|  ├── Dockview 统一多标签自由分屏引擎   |   |  ├── 共享登录态:                 |
|  │    ├── 对话 Tab (纯净隔离上下文)    |   |  │   persist:workbench-browser  |
|  │    ├── 概念 Markdown 编辑器 Tab     |   |  ├── 按项目隔离:                 |
|  │    └── 浏览器宿主占位容器 Tab       |   |  │   标签页集合 / 历史 / raw/    |
|  ├── 左侧栏: 项目切换 + raw/ + INDEX   |   |  └── L1 预加载注入脚本:          |
|  ├── 右侧栏: 嵌套问题队列 / React Flow |   |      正文抽取 / 划词监听 / 右键   |
|  └── 全局浮层: Cmd+K / Cmd+Shift+F    |   +---------------------------------+
+---------------------------------------+
```

### 关键底层工程约束

* **原生视图层级与分屏同步**：`WebContentsView` 为原生图层，层级高于 React DOM。前端统一分屏容器（推荐 `dockview`）通过 `ResizeObserver` 将浏览器占位 Tab 的矩形坐标 `{ x, y, width, height, visible }` 经 IPC 同步给 `BrowserOrchestrator`。当全局浮层（如 `Cmd+K` 命令面板或 `Cmd+Shift+F` 体验打点弹窗）打开时，主进程临时隐藏或截图冻结可见的 `WebContentsView`，避免原生视图遮挡交互浮层。
* **外部编辑器联动防环路**：`FileSystemEngine` 通过 `chokidar` 监听当前项目的 `concepts/*.md` 变更（支持用户在 Obsidian 或 Zed 中随时手动修改）。内部编译器写盘前将目标文件路径与内容哈希注册到内存集合 `internalWriteHashes`，监听器识别到自写入时直接放行，仅对外部编辑触发 `INDEX.md` 投影刷新与脑图状态同步。

---

## 2. 本地文件系统协议与 SSOT 契约

每个学习领域对应本地一个完全独立的文件夹，100% 人类可读且兼容 Obsidian 直接打开。

### 2.1 目录规范

```text
{workspace-root}/
├── .workbench/
│   ├── config.yaml                 # 模型路由、并发上限、熔断阈值、防抖窗口配置
│   ├── workspace_state.json        # 当前项目的浏览器标签组、分屏布局、下载入库开关状态
│   ├── queue.json                  # 侧边栏问题队列状态机
│   ├── graph.json                  # 纯视图层布局数据（仅存坐标与折叠态）
│   ├── raw_cache/                  # 原始语料解析缓存（纯文本、章节索引、摘要、PDF 渲染图）
│   ├── history/                    # 零依赖自建快照时间轴（AI 编译与手动编辑同轨）
│   │   ├── timeline.jsonl          # 快照索引（snapshot_id, actor, reason, affected_files）
│   │   └── {snapshot_id}/          # 变更前受影响文件的完整备份副本
│   └── logs/
│       └── YYYY-MM-DD.jsonl        # 按天轮转的全链路结构化日志与人工体验打点
├── raw/                            # 只读原始语料区（PDF、剪藏网页 MD、代码片段）
├── concepts/                       # 原子概念词条（唯一事实来源 SSOT）
│   └── {slug}.md
├── sessions/                       # 隔离探索会话记录（含最终父级摘要 Frontmatter）
│   └── sess_{id}.md
└── INDEX.md                        # 自动投影的全局领域大纲（同步供人类阅读与模型注入）
```

### 2.2 单一事实来源（SSOT）派生规则

| 文件路径 | 角色定位 | 读写与一致性约束 |
| :--- | :--- | :--- |
| `concepts/*.md` | **知识与状态唯一事实来源（SSOT）** | YAML Frontmatter 持有 `id`、`title`、`parent_id`、`status`、`related_raw`、`updated_at`；正文持有编译后核心机制与已核销 Q&A。外部编辑后自动生效。 |
| `.workbench/graph.json` | **纯视图状态文件** | 仅持久化 `{ node_id: { x, y, collapsed } }` 与画布视口位置；节点拓扑、标题与掌握状态启动及变更时全部实时从 `concepts/*.md` 派生，彻底消除双源漂移。 |
| `INDEX.md` | **自动投影视图** | 每次内部编译提交或检测到外部手动修改 `concepts/*.md` 时，由引擎按树状层级与状态标签自动重新渲染覆盖，保证作为全局上下文锚点始终最新。 |

### 2.3 核心 Schema 定义

**概念词条（`concepts/{slug}.md`）**
```yaml
---
id: "c_01"
title: "核心架构演进"
parent_id: "root"                 # root 或父级 concept id
status: "exploring"               # blind_spot | exploring | mastered | needs_review
related_raw:
  - "raw/paper_2025.pdf"
updated_at: "2026-12-12T08:15:00Z"
---
```

**问题队列项（`.workbench/queue.json`）**
```json
{
  "id": "q_104",
  "question": "长序列下的显存瓶颈具体出现在哪个张量操作？",
  "source": "selection",
  "source_ref": {
    "type": "session | browser",
    "id_or_url": "sess_c_01",
    "excerpt": "用户划词原文片段"
  },
  "parent_concept_id": "c_02",
  "parent_session_id": "sess_c_02",
  "parent_summary": "父会话关闭时生成的最终精炼摘要...",
  "parent_summary_finalized": true,
  "pinned": false,
  "archived": false,
  "status": "open",
  "suspected_evidence": {
    "session_id": "sess_q_101",
    "draft_answer": "后台快模型提取的覆盖解答摘要...",
    "confidence": 0.88,
    "detected_at": "2026-12-12T08:20:00Z"
  },
  "created_at": "2026-12-12T08:00:00Z"
}
```

**项目配置与熔断策略（`.workbench/config.yaml`）**
```yaml
providers:
  claude_cli:
    type: "cli"
    command: "claude"
  codex_cli:
    type: "cli"
    command: "codex"
  local_magpie:
    type: "gateway"
    protocol: "openai_compatible"
    base_url: "http://127.0.0.1:8080/v1"
  direct_api:
    type: "api_key"
    protocol: "anthropic"
    api_key_env: "ANTHROPIC_API_KEY"

routing:
  chat_primary:       { provider: "claude_cli",   model: "claude-opus-4-6" }
  queue_resolver:     { provider: "local_magpie", model: "gemini-2.5-flash" }
  wiki_compiler:      { provider: "local_magpie", model: "claude-sonnet-4-6" }
  session_summarizer: { provider: "local_magpie", model: "gemini-2.5-flash" }
  raw_router:         { provider: "local_magpie", model: "gemini-2.5-flash" }
  pdf_vision:         { provider: "local_magpie", model: "gemini-2.5-pro" }

execution:
  compile_debounce_ms: 20000      # 同一会话连续多轮追问的合并防抖窗口
  max_concurrency: 3              # 全局后台异步模型调用最大并发数
  max_retries: 2                  # 单任务最大重试次数
  circuit_breaker:
    consecutive_failures: 4       # 连续失败达阈值自动暂停后台任务并通知用户
    max_tokens_per_10min: 300000  # 10 分钟内后台静默 Token 预算熔断上限

observability:
  log_full_prompts: true
  retention_days: 7
  max_log_size_mb: 200
```

---

## 3. 核心状态机与异步编排流水线

### 3.1 问题捕获与生命周期

* **三种入队入口**：对话或内置浏览器中划词按 `Cmd+J` 静默入队；输入框以 `/q {问题}` 拦截直入队列；每轮 AI 回复底部附带 2–3 个轻量盲区气泡，仅用户勾选后才进入 `.workbench/queue.json`。
* **队列组织**：右侧栏按 `parent_concept_id` 嵌套分组，支持置顶（`pinned`）与暂不学归档（`archived`）。
* **状态流转**：`open` → `exploring` → `suspected_resolved` → `resolved`。
  * 每轮主对话结束，后台 `queue_resolver` 异步扫描所有 `open` / `exploring` 状态问题；命中时置为 `suspected_resolved` 并写入 `suspected_evidence`，点亮右侧栏待确认徽标。
  * 用户点击确认核销后，状态正式转为 `resolved`，其结论经编译队列沉淀至对应 `concepts/{slug}.md` 的已核销段落。

### 3.2 独立上下文组装与父级摘要回填

点击队列问题发起探索时，系统开启全新隔离会话，按以下顺序组装上下文：

1. **全局大纲**：当前最新投影的 `INDEX.md`。
2. **父级摘要**：绑定该问题来源父会话的**整段会话最终摘要**。
   * *边界兜底*：若父会话尚未关闭用户便立即点开子问题，引擎先对父会话当前已聊内容即时生成临时摘要注入新会话（不改变后续已启动子会话的 System Prefix，保护 Prompt Cache）；待父会话正式关闭或切换时，生成最终摘要并更新至所有仍处于 `open` 状态的派生子问题。
3. **自动路由语料**：`raw_router` 读取 `.workbench/raw_cache/` 中各语料的元数据与章节摘要，自动选取最相关的 1–2 个文档片段注入上下文，无需手动指定。
4. **L1 当前页上下文（按需附加）**：若用户在对话中显式开启“关联当前浏览器页”或从浏览器划词触发，附带当前活跃标签页的清洗正文或选中片段。

### 3.3 概念状态自动反哺与冲突仲裁

* **自动状态跃迁**：每次有队列问题被人工确认 `resolved` 后，状态引擎检查其 `parent_concept_id` 下挂载的全部未归档子问题。当所有挂载问题均已核销且至少存在 1 条有效结论时，自动将该概念 Frontmatter 的 `status` 从 `exploring` 跃迁为 `mastered`，同步刷新 `INDEX.md` 与前端脑图。
* **单项目串行防抖编译队列**：
  * 每轮对话产生的知识更新请求进入该项目专属的**单线程串行 FIFO 队列**，禁止并发写同一份 Markdown。
  * 同一会话在 `compile_debounce_ms`（默认 20 秒）内的连续多轮问答自动合并为单次编译批次；前端提供**“立即编译”**按钮允许用户随时跳过等待。
* **全文重写与同轨快照回退**：
  * 编译器执行前必须先从磁盘读取最新版本的 `concepts/*.md` 作为融合输入（保留用户在外部编辑器中的手写修改），随后将变更前的受影响 `.md` 文件与 `graph.json` 打包存入 `.workbench/history/{snapshot_id}/` 并追加 `timeline.jsonl`。
  * 用户在 React Flow 脑图中的手动操作（拖拽改 `parent_id`、手动增删节点、手动改掌握状态）写入同一条 `.workbench/history/` 时间轴，按 `Cmd+Shift+Z` 可统一回退至任意历史节点。

### 3.4 语料摄入与冷启动预编译（Kickoff）

拖入本地文件、浏览器自动下载或右键静默摄入进入 `raw/` 后，触发流水线：

1. **格式解析与分流**：
   * 网页 HTML：主进程通过 `@mozilla/readability` + `turndown` 提取干净正文存为 Markdown。
   * 代码片段：直接保留源码并按文件结构建立索引。
   * PDF 文档：先由 `pdfjs-dist` 提取文本层与排版密度评估；常规文本型 PDF 直接按章节切分写入 `.workbench/raw_cache/`；若检测到**多栏复杂排版、高密度公式或扫描件**（文本层缺失或乱序率超阈值），按页渲染为高分辨率图像，分批路由至 `pdf_vision` 多模态模型还原为结构化 Markdown 存入缓存。
2. **冷启动骨架提取**：解析完成后立即调用后台模型抽取该文献的核心概念骨架（合并写入 `concepts/*.md`，新概念初始状态设为 `blind_spot`），刷新 `INDEX.md`，并生成 3–5 个切入问题直接入队。

---

## 4. 内置 Chromium 浏览器架构（L1 感知与隔离模型）

### 4.1 身份与上下文解耦设计

* **共享登录态（v0.1 锁定）**：所有工作区内的 `WebContentsView` 统一绑定单一持久化分区 `session.fromPartition('persist:workbench-browser')`。常用学术平台、GitHub 与技术站点只需在工作台内登录一次，全项目通用。
* **按项目严格隔离**：
  * **标签页与历史归属**：每个项目在 `.workbench/workspace_state.json` 中独立持久化各自的标签页 URL 列表、标题与当前激活项；切换项目时挂起旧项目视图并挂载新项目标签组。
  * **下载目录拦截（`will-download`）**：在共享 Session 上监听 `will-download` 事件，根据触发下载的 `webContents` 反查其所属活跃项目，动态检查该项目的**下载入库小开关**状态：
    * **开关开启（默认）**：静默重定向保存至当前项目的 `raw/` 目录，下载完成后自动触发冷启动预编译（Kickoff）并弹出非打扰 Toast。
    * **开关关闭**：弹出原生系统保存对话框，不污染项目语料库。
  * **右键静默摄入**：在 `WebContentsView` 上下文菜单注入**“静默摄入当前页 / 目标链接至 raw/”**，直接后台抓取正文或下载 PDF 至 `raw/` 并触发 Kickoff，不打断浏览。

### 4.2 L1 只读感知边界

浏览器预加载脚本仅提供只读数据读取能力，不向模型暴露点击、填表或导航等 L2 写入工具：

* **页面正文抽取**：主进程按需执行注入的 Readability 轻量提取器，返回 `{ url, title, markdown_content, extracted_at }`。
* **划词静默入队**：预加载脚本监听网页内选中态与 `Cmd+J` 快捷键，将选中文本与当前 URL 经 IPC 直接投递至当前项目的 `queue.json`。
* **在线 PDF 读取**：检测到当前标签页为 Chromium 内置 PDF 预览器时，直接读取其源 URL 缓存字节流送入 `DocumentIngestor`，避免无法从 PDF Viewer DOM 中提取正文的问题。

---

## 5. 统一模型路由与本地登录态继承（模式 C）

主进程抽象统一的 `ModelProvider` 接口，屏蔽底层协议差异，确保 `chat_primary` 与各后台微任务可按需分别路由至不同 Provider 与模型。

```typescript
export interface ModelRequest {
  traceId: string;
  taskType: 'chat_primary' | 'queue_resolver' | 'wiki_compiler' | 'session_summarizer' | 'raw_router' | 'pdf_vision';
  model: string;
  systemPrompt: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string | ContentBlock[] }>;
  jsonSchema?: Record<string, unknown>;
  stream?: boolean;
  signal?: AbortSignal;
}

export interface ModelUsageMetrics {
  ttftMs: number;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

export interface ModelProvider {
  readonly id: string;
  readonly type: 'cli' | 'gateway' | 'api_key';
  healthCheck(): Promise<{ ok: boolean; detail?: string }>;
  invoke(req: ModelRequest, onChunk?: (delta: string) => void): Promise<{
    text: string;
    usage: ModelUsageMetrics;
    rawResponseMeta?: Record<string, unknown>;
  }>;
}
```

### 三类适配器实现策略

| 适配器类型 | 接入对象 | 实现要点（macOS 优先） |
| :--- | :--- | :--- |
| **1. CLI 子进程适配器** | 本机 `claude` / `codex` CLI | 启动时探测 login shell PATH（解决 macOS GUI 应用丢失 Homebrew/nvm 环境变量问题），通过 `spawn` 调用无头流式 JSON 接口，直接继承官方本地 OAuth 刷新机制，零逆向风险。 |
| **2. 本地网关直连适配器** | 本机 Magpie 等 OpenAI/Anthropic 兼容端点 | 直发本地 HTTP/SSE 请求，低延迟、免进程冷启动，直接复用本地网关已托管的 `antigravity` / `claude` / `codex` 登录态，并完整解析响应头与 `usage` 字段中的 Prompt Cache 命中/写入统计。 |
| **3. 标准 API Key 适配器** | 官方或第三方标准接口 | 从环境变量或 macOS Keychain 安全读取密钥，走标准 OpenAI / Anthropic SDK 协议。 |

---

## 6. 面向人工测试的可观测性与日志契约

可观测性作为 **v0.1 核心基础设施**，确保每一次主观体验反馈都能精确锚定底层上下文组装、模型耗时与文件变更。

### 6.1 全链路 JSONL 事件结构

日志文件按项目独立存放在 `.workbench/logs/YYYY-MM-DD.jsonl`，默认开启完整 Prompt 与模型原始回复落盘（按 7 天或 200 MB 自动轮转）。落盘前强制经过 `Sanitizer` 管道，递归抹除 `Authorization`、`Cookie`、`x-api-key`、OAuth Token 等敏感字段。

```json
{
  "ts": "2026-12-12T17:10:04.218Z",
  "trace_id": "tr_01JFX9A2K8M4",
  "event": "llm.call",
  "workspace": "bispecific-antibodies",
  "actor": "system",
  "payload": {
    "task_type": "queue_resolver",
    "provider": "local_magpie",
    "model": "gemini-2.5-flash",
    "ttft_ms": 412,
    "duration_ms": 1180,
    "usage": {
      "input_tokens": 3420,
      "output_tokens": 186,
      "cache_read_tokens": 2800,
      "cache_creation_tokens": 0
    },
    "full_prompt": "...",
    "raw_output": "..."
  }
}
```

**强制埋点事件类型**：
* `ui.action`：用户交互、活跃 Tab、目标概念/会话 ID。
* `context.assembled`：注入的 `INDEX.md` 长度、父级摘要来源、自动路由命中的 `raw/` 片段清单、总字符数估算。
* `llm.call`：路由详情、TTFT、总耗时、Token 与 Prompt Cache 统计、脱敏后的完整输入输出。
* `compiler.commit`：防抖合并的轮次列表、变更文件清单、对应的 `.workbench/history/{snapshot_id}`。
* `circuit.tripped` / `error.caught`：重试详情、熔断触发原因与错误堆栈。

### 6.2 人工“体验打点（Feedback Pin）”与诊断包导出

* **无打断打点（`Cmd+Shift+F`）**：测试中随时按下快捷键，弹出极简浮窗输入一句话感受，并可单键选择预设标签（`慢` / `编译错` / `漏核销` / `答非所问` / `交互卡` / `体验好`），回车关闭。
* **自动上下文锚定**：写入 `human.feedback` 事件，自动记录：
  * `anchor_trace_id`（最近一次活跃操作的 `trace_id`）；
  * `active_state`（当前激活的 Tab 布局、概念 ID、会话 ID、浏览器 URL）；
  * `window_event_refs`（前后 10 秒窗口内的关联事件索引）；
  * `latest_snapshot_id`（当前最新快照版本）。
* **一键导出 Markdown 诊断包**：在命令面板执行 `Export Test Diagnostic Report`，引擎按 `human.feedback` 条目分组，自动拼接用户原话、对应 `trace_id` 的完整调用链、上下文装配清单、缓存命中率、耗时分布与快照文件差异，生成单个 `.md` 诊断文件供下一轮开发直接定位根因。

---

## 7. 快捷键映射与分阶段实施路线

### 7.1 第一性原理快捷键表（macOS 优先）

| 快捷键 | 作用域 | 动作语义 |
| :--- | :--- | :--- |
| `Cmd + J` | 对话区 / 内置浏览器划词态 | 静默将当前选中文本加入问题队列，不弹窗打断阅读 |
| `/q {问题}` | 对话输入框 | 拦截输入直接写入问题队列，不发送给当前对话 |
| `Cmd + Enter` | 问题队列选中态 | 以干净独立上下文启动该问题的探索会话 |
| `Cmd + 1 / 2 / 3` | 全局 | 焦点切换：左侧语料大纲 / 中间主分屏区 / 右侧队列与脑图 |
| `Cmd + Shift + Z` | 全局 | 唤起快照时间轴或回退最近一次图谱/文档变更 |
| `Cmd + K` | 全局 | 唤起命令面板（切项目、立即编译、导出诊断包、打开配置） |
| `Cmd + Shift + F` | 全局 | 唤起人工测试“体验打点（Feedback Pin）”快捷输入框 |

### 7.2 分阶段里程碑与验收门槛

#### Phase 1 — v0.1 核心闭环与可观测性基建
1. **阶段 1A（内核与数据契约）**：搭建 Electron + Vite + React + TS 工程骨架；实现 `FileSystemEngine`（SSOT 校验、`chokidar` 防环路监听、`INDEX.md` 自动投影、`.workbench/history/` 快照与回退）、`ObservabilityLogger`（JSONL 脱敏轮转、`trace_id` 透传）及 `ProviderRouter`（CLI / 本地网关 / API Key 三适配器 + 并发与熔断器）。
2. **阶段 1B（状态机与文档摄入）**：实现 `DocumentIngestor`（`pdfjs-dist` + Readability + 复杂学术 PDF 转图多模态分流）与冷启动 Kickoff；跑通独立上下文组装、父会话最终摘要生成、后台疑似核销、概念状态自动反哺及串行防抖编译队列。
3. **阶段 1C（桌面交互与内置浏览器）**：集成 `dockview` 统一多标签分屏、React Flow 概念脑图（支持手动编辑并入快照时间轴）、嵌套问题队列与盲区勾选气泡；集成 `WebContentsView` 浏览器（`persist:workbench-browser` 共享登录态、按项目隔离标签与 `raw/` 下载、下载入库小开关、右键静默摄入、L1 正文与划词感知）；落地 `Cmd+Shift+F` 体验打点与 Markdown 诊断包一键导出。
* **v0.1 验收标准**：打开一个真实新领域空文件夹 → 浏览器打开论文页面右键摄入或下载 PDF 自动生成概念骨架与切入问题 → 划词/`/q`/气泡入队 → 独立会话探索并触发疑似核销与手动确认 → 概念自动跃迁 `mastered` → 手动修改并回退一次快照 → 全程打 3 个体验点并成功导出结构化 Markdown 诊断包。

#### Phase 2 — v0.2 体验增强（不涉及浏览器插件导入）
* **非活跃浏览器标签页自动休眠**：按 LRU 策略释放后台超时未访问标签的 `WebContentsView` 渲染进程，仅保留 URL、标题与滚动位置，唤醒时秒级恢复。
* **队列智能去重与聚类**：基于后台快模型对长期积压的问题队列执行语义聚类，提供一键合并同类重复问题的确认面板。
* **快照可视化 Diff 对比**：在历史时间轴界面中支持并排查看任意两次快照之间的 `concepts/*.md` 文本差异与脑图节点变更。